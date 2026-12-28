/**
 * Console messages of an iOS simulator, read from its system log.
 *
 * The scripts we add to a page run after it has loaded, so they miss what it
 * logged until then. Safari can also write messages to the system log. Those
 * are shorter, so they only fill the gaps. See
 * docs/design/2026-12-27-ios-devices.md.
 */

import {execFile, spawn, type ChildProcess} from 'node:child_process';
import {promisify} from 'node:util';
import {z} from 'zod';
import type {ConsoleLevel, ConsoleLogEntry} from './types.js';

const run = promisify(execFile);

const SAFARI = 'com.apple.mobilesafari';
const SETTING = 'WebKitDebugLogsPageMessagesToSystemConsoleEnabled';

/** Safari cuts messages off at this many bytes. */
const MAX_BYTES = 255;

const MAX_MESSAGES = 2000;

export interface SystemMessage {
  /** The process of the page. */
  pid: number;
  /** In ms since 1970, with fractions. */
  time: number;
  level: ConsoleLevel;
  message: string;
  source?: string;
  /** Scripts in the page cannot capture this one, such as a blocked request. */
  onlyHere: boolean;
}

export interface PageTimes {
  origin: string;
  /** When the page began to arrive. */
  start: number;
  /** When the page's own capture began. */
  since: number;
  /** When messages were last cleared. */
  clearedAt: number;
}

const lineSchema = z.object({
  timestamp: z.string(),
  eventMessage: z.string(),
});

const LEVELS: Record<string, ConsoleLevel> = {
  LOG: 'log',
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error',
  TRACE: 'trace',
};

/** Reads one line of `log stream --style ndjson`. */
export function parseMessage(line: string): SystemMessage | null {
  if (!line.startsWith('{')) return null;
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return null;
  }
  const entry = lineSchema.safeParse(json);
  if (!entry.success) return null;
  const found = /^WebContent\[(\d+)\] (.*)$/s.exec(entry.data.eventMessage);
  if (!found) return null;
  const [, pid, text] = found;
  const parts =
    /^(?:(\S+?:\d+:\d+): )?CONSOLE ((?:[A-Z]+ )*?)(LOG|DEBUG|INFO|WARN|ERROR|TRACE)(?: (.*))?$/s.exec(
      text,
    );
  if (!parts) return null;
  const [, source, prefix, level, rest = ''] = parts;
  const kind = prefix.trim();
  const cut = Buffer.byteLength(text) >= MAX_BYTES;
  return {
    pid: Number(pid),
    time: parseTime(entry.data.timestamp),
    level: kind === 'ASSERT' ? 'assert' : LEVELS[level],
    message: cut ? `${rest}… [cut off]` : rest,
    ...(source ? {source} : {}),
    onlyHere:
      kind === 'JS'
        ? !source && !rest.startsWith('Unhandled Promise Rejection')
        : kind !== '' && kind !== 'ASSERT',
  };
}

/** Such as "2026-12-28 14:02:04.755423+0100". */
function parseTime(timestamp: string): number {
  const parts = /^(\S+) ([\d:]+)\.(\d{3})(\d*)([+-]\d\d)(\d\d)$/.exec(
    timestamp,
  );
  if (!parts) return NaN;
  const [, day, time, ms, rest, hours, minutes] = parts;
  const whole = Date.parse(`${day}T${time}.${ms}${hours}:${minutes}`);
  return whole + Number(`0.${rest || '0'}`);
}

/** Adds what the page's own capture missed. */
export function mergeConsole(
  captured: ConsoleLogEntry[],
  system: (SystemMessage & {n: number})[],
  page: PageTimes,
): ConsoleLogEntry[] {
  const from = Math.max(page.start, page.clearedAt);
  const recent = system.filter(m => m.time >= from);
  // Other tabs write to the same log.
  const owner = recent.find(
    m => m.time < page.since && m.source?.startsWith(`${page.origin}/`),
  )?.pid;
  const missed = recent.filter(
    m =>
      (m.time < page.since || m.onlyHere) &&
      (owner === undefined || m.pid === owner),
  );
  // Odd and even, so that ids are unique and stay the same between calls.
  return [
    ...missed.map(({n, level, message, time, source}) => ({
      msgid: n * 2 + 1,
      level,
      message,
      timestamp: time,
      source,
    })),
    ...captured.map(entry => ({...entry, msgid: entry.msgid * 2})),
  ].sort((a, b) => a.timestamp - b.timestamp);
}

export class SimulatorConsole {
  readonly messages: (SystemMessage & {n: number})[] = [];
  private stream: ChildProcess | null = null;
  private count = 0;
  private turnedOn = false;

  constructor(private readonly udid: string) {}

  /** Never fails: without the log, only early messages are missing. */
  async start(): Promise<void> {
    if (this.stream) return;
    await Promise.all([this.turnOn(), this.listen()]);
  }

  private async turnOn(): Promise<void> {
    const before = await this.defaults('read', SETTING).catch(() => '');
    if (before.trim() === '1') return;
    this.turnedOn = true;
    await this.defaults('write', SETTING, '-bool', 'true').catch(() => '');
  }

  private async defaults(
    action: string,
    setting: string,
    ...rest: string[]
  ): Promise<string> {
    const {stdout} = await run(
      'xcrun',
      [
        'simctl',
        'spawn',
        this.udid,
        'defaults',
        action,
        SAFARI,
        setting,
        ...rest,
      ],
      {timeout: 5000},
    );
    return stdout;
  }

  /** Resolves when messages are coming in. */
  private listen(): Promise<void> {
    const stream = spawn(
      'xcrun',
      [
        'simctl',
        'spawn',
        this.udid,
        'log',
        'stream',
        '--style',
        'ndjson',
        '--predicate',
        'subsystem == "com.apple.WebKit" AND eventMessage CONTAINS "CONSOLE "',
      ],
      {stdio: ['ignore', 'pipe', 'ignore']},
    );
    this.stream = stream;
    let rest = '';
    return new Promise(resolve => {
      const timer = setTimeout(resolve, 3000);
      const ready = () => {
        clearTimeout(timer);
        resolve();
      };
      stream.once('error', ready);
      stream.once('exit', ready);
      stream.stdout.setEncoding('utf8');
      stream.stdout.on('data', (chunk: string) => {
        ready();
        const lines = (rest + chunk).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) this.add(line);
      });
    });
  }

  private add(line: string): void {
    const message = parseMessage(line);
    if (!message) return;
    this.messages.push({...message, n: this.count++});
    if (this.messages.length > MAX_MESSAGES) this.messages.shift();
  }

  async stop(): Promise<void> {
    this.stream?.kill();
    this.stream = null;
    if (!this.turnedOn) return;
    this.turnedOn = false;
    await this.defaults('delete', SETTING).catch(() => '');
  }
}
