import {describe, it} from 'node:test';
import assert from 'node:assert';
import {mergeConsole, parseMessage} from '../src/simulatorConsole.js';

const line = (eventMessage: string, time = '14:02:04.755423') =>
  JSON.stringify({timestamp: `2026-12-28 ${time}+0100`, eventMessage});
const at = (ms: number) => Date.parse('2026-12-28T13:02:04.000Z') + ms;

describe('parseMessage', () => {
  it('reads where, what and when', () => {
    const message = parseMessage(
      line(
        "WebContent[7] http://localhost:80/a.js:1:182: CONSOLE JS ERROR ReferenceError: Can't find variable: x",
      ),
    );
    assert.deepStrictEqual(message, {
      pid: 7,
      time: at(755.423),
      level: 'error',
      message: "ReferenceError: Can't find variable: x",
      source: 'http://localhost:80/a.js:1:182',
      onlyHere: false,
    });
  });

  it('knows which messages page scripts cannot capture', () => {
    const only = (text: string) => parseMessage(line(text))?.onlyHere;
    assert.strictEqual(only('WebContent[7] CONSOLE SECURITY ERROR No'), true);
    assert.strictEqual(
      only('WebContent[7] CONSOLE JS ERROR Fetch API cannot load http://a/'),
      true,
    );
    assert.strictEqual(
      only('WebContent[7] CONSOLE JS ERROR Unhandled Promise Rejection: E'),
      false,
    );
    assert.strictEqual(only('WebContent[7] http://a/:1:2: CONSOLE LOG'), false);
  });

  it('keeps line breaks and text that looks like a level', () => {
    const log = parseMessage(line('WebContent[7] CONSOLE LOG ERROR a\nb'));
    assert.strictEqual(log?.level, 'log');
    assert.strictEqual(log?.message, 'ERROR a\nb');
    const assertion = parseMessage(
      line('WebContent[7] CONSOLE ASSERT ERROR no'),
    );
    assert.strictEqual(assertion?.level, 'assert');
  });

  it('says when the system cut a message off', () => {
    const start = 'WebContent[7] ';
    const cut = `${start}CONSOLE LOG ${'x'.repeat(243)}`;
    assert.match(parseMessage(line(cut))?.message ?? '', /x… \[cut off\]$/);
  });

  it('ignores other lines', () => {
    assert.strictEqual(parseMessage('Filtering the log data using "x"'), null);
    assert.strictEqual(parseMessage(''), null);
    assert.strictEqual(parseMessage(line('Something CONSOLE LOG')), null);
  });
});

describe('mergeConsole', () => {
  const page = {origin: 'http://a', start: 100, since: 200, clearedAt: 0};
  const system = (
    time: number,
    message: string,
    more: {pid?: number; onlyHere?: boolean; source?: string} = {},
  ) => ({
    pid: 1,
    time,
    message,
    level: 'error' as const,
    source: 'http://a/x.js:1:1',
    onlyHere: false,
    ...more,
  });
  const merged = (
    messages: ReturnType<typeof system>[],
    more: Partial<typeof page> = {},
  ) =>
    mergeConsole(
      [{msgid: 0, level: 'log', message: 'captured', timestamp: 250}],
      messages.map((message, n) => ({...message, n})),
      {...page, ...more},
    );

  it('adds what came before the page was watched, once and in order', () => {
    const logs = merged([
      system(50, 'previous page'),
      system(150, 'early'),
      system(250, 'captured'),
      system(260, 'blocked', {onlyHere: true}),
    ]);
    assert.deepStrictEqual(
      logs.map(l => l.message),
      ['early', 'captured', 'blocked'],
    );
    assert.strictEqual(new Set(logs.map(l => l.msgid)).size, 3);
  });

  it('leaves out other tabs when it can tell them apart', () => {
    const logs = merged([
      system(150, 'other tab', {pid: 2, source: 'http://b/:1:1'}),
      system(160, 'early'),
      system(270, 'other tab blocked', {pid: 2, onlyHere: true}),
    ]);
    assert.deepStrictEqual(
      logs.map(l => l.message),
      ['early', 'captured'],
    );
  });

  it('forgets what was cleared', () => {
    const logs = merged([system(150, 'early')], {clearedAt: 240});
    assert.deepStrictEqual(
      logs.map(l => l.message),
      ['captured'],
    );
  });
});
