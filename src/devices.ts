/**
 * Finds iPhones, iPads and simulators, and holds the browser session that
 * tools act on. Mac Safari is selected until `select_device` says otherwise.
 */

import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {z} from 'zod';
import {DialogOpenError, sleep} from './BrowserDriver.js';

const run = promisify(execFile);

export interface Device {
  name: string;
  /** Missing when Xcode is not installed and only a name was given. */
  udid?: string;
  kind: 'simulator' | 'physical';
  /** Such as "iOS 26.5". Empty when unknown. */
  os: string;
  /** Running or starting. */
  booted: boolean;
}

export interface DeviceList {
  devices: Device[];
  /** False when Xcode's tools are missing or one of them failed. */
  complete: boolean;
}

const simulatorsSchema = z.object({
  devices: z.record(
    z.string(),
    z.array(
      z.object({
        name: z.string(),
        udid: z.string(),
        state: z.string(),
        isAvailable: z.boolean().default(true),
      }),
    ),
  ),
});

/** Reads the output of `simctl list devices available -j`. */
export function parseSimulators(json: string): Device[] {
  const found: Device[] = [];
  const {devices} = simulatorsSchema.parse(JSON.parse(json));
  for (const [runtime, entries] of Object.entries(devices)) {
    const version = /\.(iOS|iPadOS)-([\d-]+)$/.exec(runtime);
    if (!version) continue;
    for (const entry of entries) {
      if (!entry.isAvailable) continue;
      found.push({
        name: entry.name,
        udid: entry.udid,
        kind: 'simulator',
        os: `${version[1]} ${version[2].replaceAll('-', '.')}`,
        booted: entry.state === 'Booted' || entry.state === 'Booting',
      });
    }
  }
  return found;
}

const physicalSchema = z.object({
  result: z.object({devices: z.array(z.unknown())}),
});

const physicalDeviceSchema = z.object({
  hardwareProperties: z.object({
    udid: z.string(),
    deviceType: z.string(),
    reality: z.string(),
  }),
  deviceProperties: z.object({
    name: z.string(),
    osVersionNumber: z.string().default(''),
  }),
  connectionProperties: z.object({pairingState: z.string()}),
});

/** Reads the file written by `devicectl list devices --json-output`. */
export function parsePhysical(json: string): Device[] {
  const found: Device[] = [];
  for (const raw of physicalSchema.parse(JSON.parse(json)).result.devices) {
    // One device Xcode knows little about must not hide the others.
    const entry = physicalDeviceSchema.safeParse(raw);
    if (!entry.success) continue;
    const {udid, deviceType, reality} = entry.data.hardwareProperties;
    const {name, osVersionNumber} = entry.data.deviceProperties;
    const isPad = deviceType === 'iPad';
    if (!isPad && deviceType !== 'iPhone') continue;
    if (reality !== 'physical') continue;
    if (entry.data.connectionProperties.pairingState !== 'paired') continue;
    found.push({
      name,
      udid,
      kind: 'physical',
      os: `${isPad ? 'iPadOS' : 'iOS'} ${osVersionNumber}`.trim(),
      booted: true,
    });
  }
  return found;
}

/** Lists the devices Xcode's tools know about. */
export async function listDevices(): Promise<DeviceList> {
  const simulators = run(
    'xcrun',
    ['simctl', 'list', 'devices', 'available', '-j'],
    {timeout: 20000, maxBuffer: 16 * 1024 * 1024},
  ).then(r => parseSimulators(r.stdout));

  const dir = await mkdtemp(join(tmpdir(), 'safari-devices-'));
  const file = join(dir, 'devices.json');
  const physical = run(
    'xcrun',
    ['devicectl', 'list', 'devices', '--json-output', file],
    {timeout: 20000},
  ).then(async () => parsePhysical(await readFile(file, 'utf-8')));

  const results = await Promise.allSettled([physical, simulators]);
  await rm(dir, {recursive: true, force: true});
  const lists = results.flatMap(r =>
    r.status === 'fulfilled' ? [r.value] : [],
  );
  return {
    devices: lists.flat(),
    complete: results.every(r => r.status === 'fulfilled'),
  };
}

function describeDevice(device: Device, all: Device[]): string {
  const details = [
    device.kind,
    device.os,
    device.kind === 'simulator' && device.booted ? 'booted' : '',
    // Udids are long, so show them only where the name is not enough.
    all.filter(d => d.name === device.name).length > 1 ? device.udid : '',
  ].filter(Boolean);
  return `${device.name} (${details.join(', ')})`;
}

class NoDeviceError extends Error {}

/** Finds a device by udid, name or part of its name. */
export function matchDevice(devices: Device[], query: string): Device {
  const wanted = query.trim().toLowerCase();
  const list = (some: Device[]) =>
    some.map(d => `\n  ${describeDevice(d, devices)}`).join('');
  const attempts = [
    devices.filter(d => d.udid?.toLowerCase() === wanted),
    devices.filter(d => d.name.toLowerCase() === wanted),
    devices.filter(d => wanted && d.name.toLowerCase().includes(wanted)),
  ];
  const matches = attempts.find(m => m.length > 0);
  if (!matches) {
    throw new NoDeviceError(`No device "${query}". Available:${list(devices)}`);
  }
  if (matches.length > 1) {
    throw new Error(
      `"${query}" matches several devices. Use the full name or udid:${list(matches)}`,
    );
  }
  return matches[0];
}

/** The part of a browser session that switching devices needs. */
export interface DeviceSession {
  getCurrentUrl(): Promise<string>;
  close(): Promise<void>;
}

export interface DeviceTools<T> {
  create: (device: Device) => T;
  list?: () => Promise<DeviceList>;
  boot?: (udid: string) => Promise<void>;
  shutdown?: (udid: string) => Promise<void>;
}

async function bootSimulator(udid: string): Promise<void> {
  // Boots the simulator if needed and waits until it is ready.
  await run('xcrun', ['simctl', 'bootstatus', udid, '-b'], {timeout: 180000});
}

async function shutdownSimulator(udid: string): Promise<void> {
  await run('xcrun', ['simctl', 'shutdown', udid], {timeout: 30000});
}

const INCOMPLETE =
  'Some devices could not be listed, which needs Xcode. You can still pass the exact name of a paired iPhone or iPad.';

export class Devices<T extends DeviceSession> {
  private active: {device: Device; session: T} | null = null;
  private onMac = true;
  private booted = new Set<string>();
  /** Calls that must not overlap, in order. */
  private queue: Promise<unknown> = Promise.resolve();
  private queued = 0;
  /** Calls on the Mac, which may overlap. */
  private running = new Set<Promise<unknown>>();
  private readonly tools: Required<DeviceTools<T>>;

  constructor(
    private readonly mac: T,
    tools: DeviceTools<T>,
  ) {
    this.tools = {
      list: listDevices,
      boot: bootSimulator,
      shutdown: shutdownSimulator,
      ...tools,
    };
  }

  /** The session tools act on. */
  get current(): T {
    return this.onMac || !this.active ? this.mac : this.active.session;
  }

  /**
   * Runs a tool on the selected session. On iOS, and while the device is being
   * changed, calls run one at a time and in order. A tap needs the page to
   * itself, and no call may land on the wrong device.
   */
  run<R>(tool: (session: T) => Promise<R>, exclusive = false): Promise<R> {
    if (!exclusive && this.queued === 0 && this.current === this.mac) {
      const call = tool(this.mac);
      const done = call.then(
        () => undefined,
        () => undefined,
      );
      this.running.add(done);
      void done.then(() => this.running.delete(done));
      return call;
    }
    this.queued++;
    const call = this.queue.then(async () => {
      await Promise.all(this.running);
      return tool(this.current);
    });
    this.queue = call.then(
      () => this.queued--,
      () => this.queued--,
    );
    return call;
  }

  async describe(): Promise<string> {
    const selected = this.onMac ? null : this.active?.device;
    const {devices, complete} = await this.tools.list();
    const active = this.active?.device;
    const shown =
      active && !devices.some(d => isSame(d, active))
        ? [active, ...devices]
        : devices;
    const lines = [`${selected ? ' ' : '*'} Mac Safari`];
    for (const device of shown) {
      const mark = selected && isSame(device, selected) ? '*' : ' ';
      lines.push(`${mark} ${describeDevice(device, shown)}`);
    }
    if (!complete) lines.push(INCOMPLETE);
    return `Devices (* = selected):\n${lines.join('\n')}`;
  }

  /**
   * Switches to a device, or back to "mac". Returns what is selected. Call it
   * through `run()` with `exclusive`.
   */
  async select(query: string): Promise<string> {
    if (/^mac( safari)?$/i.test(query.trim())) {
      this.onMac = true;
      return 'Mac Safari is selected.';
    }
    const device = await this.find(query);
    if (!this.active || !isSame(this.active.device, device)) {
      // Safari drives one iOS device at a time.
      await this.closeActive();
    }
    let dialog = '';
    try {
      if (!this.active && device.kind === 'simulator' && device.udid) {
        if (!device.booted) this.booted.add(device.udid);
        await this.tools.boot(device.udid);
      }
      this.active ??= {device, session: this.tools.create(device)};
      // Starts the session, so that problems show up here.
      await this.active.session.getCurrentUrl();
    } catch (error) {
      if (error instanceof DialogOpenError) {
        dialog = ` ${error.message}`;
      } else {
        await this.closeActive();
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${message} Mac Safari is selected.`, {cause: error});
      }
    }
    this.onMac = false;
    return `${describeDevice({...device, booted: false}, [])} is selected.${dialog}`;
  }

  private async find(query: string): Promise<Device> {
    const {devices, complete} = await this.tools.list();
    try {
      return matchDevice(devices, query);
    } catch (error) {
      if (complete || !(error instanceof NoDeviceError)) throw error;
      // It may be one that could not be listed. Safari looks for the name.
      return {name: query.trim(), kind: 'physical', os: '', booted: true};
    }
  }

  private async closeActive(): Promise<void> {
    const {active} = this;
    this.active = null;
    this.onMac = true;
    await active?.session.close();
  }

  async close(): Promise<void> {
    // Clients may kill this process a few seconds after asking it to stop, so
    // a session that is slow to end must not keep simulators running.
    const sessions = Promise.allSettled([this.closeActive(), this.mac.close()]);
    await Promise.race([sessions, sleep(1500)]);
    await Promise.allSettled([...this.booted].map(this.tools.shutdown));
    this.booted.clear();
    await Promise.race([sessions, sleep(1000)]);
  }
}

function isSame(a: Device, b: Device): boolean {
  return a.udid && b.udid ? a.udid === b.udid : a.name === b.name;
}
