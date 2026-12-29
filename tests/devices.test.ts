import {describe, it} from 'node:test';
import assert from 'node:assert';
import {DialogOpenError, sleep} from '../src/BrowserDriver.js';
import {
  Devices,
  matchDevice,
  parsePhysical,
  parseSimulators,
  type Device,
  type DeviceSession,
} from '../src/devices.js';

const sim = (name: string, extra: Partial<Device> = {}): Device => ({
  name,
  udid: `${name}-udid`,
  kind: 'simulator',
  os: 'iOS 26.5',
  booted: false,
  ...extra,
});

describe('device lists', () => {
  it('reads simulators', () => {
    const json = JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [
          {name: 'iPhone 17', udid: 'A', state: 'Booted', isAvailable: true},
          {name: 'iPad', udid: 'D', state: 'Booting'},
          {name: 'Old', udid: 'B', state: 'Shutdown', isAvailable: false},
        ],
        'com.apple.CoreSimulator.SimRuntime.watchOS-26-5': [
          {name: 'Watch', udid: 'C', state: 'Shutdown', isAvailable: true},
        ],
      },
    });
    const [phone, starting, ...rest] = parseSimulators(json);
    assert.strictEqual(rest.length, 0);
    // Someone else started it, so it must not count as ours.
    assert.strictEqual(starting.booted, true);
    assert.deepStrictEqual(
      [phone],
      [
        {
          name: 'iPhone 17',
          udid: 'A',
          kind: 'simulator',
          os: 'iOS 26.5',
          booted: true,
        },
      ],
    );
  });

  it('reads paired physical iPhones and iPads only', () => {
    const device = (
      name: string,
      deviceType: string,
      reality = 'physical',
      pairingState = 'paired',
    ) => ({
      hardwareProperties: {udid: `${name}-id`, deviceType, reality},
      deviceProperties: {name, osVersionNumber: '27.2.1'},
      connectionProperties: {pairingState},
    });
    const json = JSON.stringify({
      result: {
        devices: [
          device('Phone', 'iPhone'),
          device('Pad', 'iPad'),
          device('Watch', 'appleWatch'),
          device('Sim', 'iPhone', 'simulated'),
          device('Stranger', 'iPhone', 'physical', 'unpaired'),
          {hardwareProperties: {}, deviceProperties: {}},
        ],
      },
    });
    assert.deepStrictEqual(
      parsePhysical(json).map(d => [d.name, d.udid, d.kind, d.os]),
      [
        ['Phone', 'Phone-id', 'physical', 'iOS 27.2.1'],
        ['Pad', 'Pad-id', 'physical', 'iPadOS 27.2.1'],
      ],
    );
  });
});

it('says which physical devices have no cable', async () => {
  const device = (name: string, transportType?: string) => ({
    hardwareProperties: {
      udid: `${name}-id`,
      deviceType: 'iPhone',
      reality: 'physical',
    },
    deviceProperties: {name, osVersionNumber: '27.2.1'},
    connectionProperties: {pairingState: 'paired', transportType},
  });
  const json = JSON.stringify({
    result: {
      devices: [
        device('Plugged', 'wired'),
        device('Nearby', 'localNetwork'),
        device('Away'),
      ],
    },
  });
  const {devices} = setup({devices: parsePhysical(json)});
  const list = await devices.describe();
  assert.match(list, /Plugged \(physical, iOS 27\.2\.1\)/);
  assert.match(list, /Nearby \(physical, iOS 27\.2\.1, needs a USB cable\)/);
  assert.match(list, /Away \(physical, iOS 27\.2\.1, needs a USB cable\)/);
});

describe('matchDevice', () => {
  const all = [sim('iPhone 17'), sim('iPhone 17 Pro'), sim('iPad mini')];

  it('prefers an exact name, then accepts part of one', () => {
    assert.strictEqual(matchDevice(all, 'iphone 17').name, 'iPhone 17');
    assert.strictEqual(matchDevice(all, 'mini').name, 'iPad mini');
    assert.strictEqual(
      matchDevice(all, 'IPAD MINI-UDID').name,
      'iPad mini',
      'udid',
    );
  });

  it('lists the matches when several fit, and everything when none do', () => {
    assert.throws(
      () => matchDevice(all, 'iphone'),
      /matches several devices[\s\S]*iPhone 17 [\s\S]*iPhone 17 Pro/,
    );
    assert.throws(
      () => matchDevice(all, 'Pixel'),
      /No device "Pixel"[\s\S]*iPad mini/,
    );
  });

  it('shows udids for devices that share a name', () => {
    const twins = [sim('iPhone 17', {udid: 'A1'}), sim('iPhone 17')];
    assert.throws(
      () => matchDevice(twins, 'iPhone 17'),
      /A1[\s\S]*iPhone 17-udid/,
    );
  });
});

function setup(
  options: {
    devices?: Device[];
    complete?: boolean;
    fail?: string;
    error?: () => Error;
    slowClose?: boolean;
  } = {},
) {
  const log: string[] = [];
  const session = (name: string): DeviceSession => ({
    getCurrentUrl: async () => {
      if (options.fail === name) {
        throw options.error?.() ?? new Error(`${name} is locked`);
      }
      return name;
    },
    close: async () => {
      log.push(`close ${name}`);
      if (options.slowClose) await new Promise(() => undefined);
    },
  });
  const mac = session('mac');
  const devices = new Devices<DeviceSession>(mac, {
    list: async () => ({
      devices: options.devices ?? [
        sim('iPhone 17', {booted: log.includes('boot iPhone 17-udid')}),
        sim('iPad mini', {booted: true}),
      ],
      complete: options.complete ?? true,
    }),
    boot: async udid => {
      log.push(`boot ${udid}`);
    },
    shutdown: async udid => {
      log.push(`shutdown ${udid}`);
    },
    switchWait: 50,
    callWait: 20,
    create: d => {
      log.push(`create ${d.name} ${d.udid ?? 'no udid'}`);
      return session(d.name);
    },
  });
  return {devices, log, mac, options};
}

describe('Devices', () => {
  it('starts on the Mac and marks the selected device', async () => {
    const {devices, mac} = setup();
    assert.strictEqual(devices.current, mac);
    const list = await devices.describe();
    assert.match(list, /\* Mac Safari/);
    assert.match(list, / {2}iPhone 17 \(simulator, iOS 26\.5\)/);
    assert.match(list, /iPad mini \(simulator, iOS 26\.5, booted\)/);
  });

  it('boots a simulator, keeps the Mac open and goes back to it', async () => {
    const {devices, log, mac} = setup();
    await devices.select('iPhone 17');
    assert.notStrictEqual(devices.current, mac);
    assert.match(await devices.describe(), /\* iPhone 17/);
    await devices.select('Mac');
    assert.strictEqual(devices.current, mac);
    await devices.select('iphone 17');
    assert.deepStrictEqual(log, [
      'boot iPhone 17-udid',
      'create iPhone 17 iPhone 17-udid',
    ]);
  });

  it('closes the previous device, but shuts down only what it booted', async () => {
    const {devices, log} = setup();
    await devices.select('iPhone 17');
    await devices.select('iPad mini');
    assert.ok(log.includes('close iPhone 17'));
    await devices.close();
    assert.ok(log.includes('close iPad mini'));
    assert.ok(log.includes('close mac'));
    assert.deepStrictEqual(
      log.filter(l => l.startsWith('shutdown')),
      ['shutdown iPhone 17-udid'],
    );
  });

  it('falls back to the Mac when a device cannot be used', async () => {
    const {devices, log, mac} = setup({fail: 'iPad mini'});
    await assert.rejects(
      devices.select('iPad mini'),
      /iPad mini is locked[\s\S]*Mac Safari is selected/,
    );
    assert.strictEqual(devices.current, mac);
    assert.ok(log.includes('close iPad mini'));
  });

  it('keeps the selected device when a name does not match', async () => {
    const {devices, mac} = setup();
    await devices.select('iPhone 17');
    const before = devices.current;
    await assert.rejects(devices.select('Pixel'), /No device/);
    assert.strictEqual(devices.current, before);
    assert.notStrictEqual(devices.current, mac);
  });

  it('passes the name on when Xcode is missing', async () => {
    const {devices, log} = setup({devices: [], complete: false});
    assert.match(await devices.describe(), /needs Xcode/);
    await devices.select('My iPhone');
    assert.deepStrictEqual(log, ['create My iPhone no udid']);
  });

  it('passes unknown names on when part of the list is missing', async () => {
    const {devices, log} = setup({complete: false});
    await assert.rejects(devices.select('i'), /matches several/);
    await devices.select('My iPhone');
    assert.deepStrictEqual(log, ['create My iPhone no udid']);
  });

  it('keeps a session that is showing a dialog', async () => {
    const {devices, log, options} = setup();
    await devices.select('iPad mini');
    await devices.select('mac');
    options.fail = 'iPad mini';
    options.error = () => new DialogOpenError('Sure?');
    assert.match(
      await devices.select('iPad mini'),
      /iPad mini .* is selected\. A dialog is open: "Sure\?"/,
    );
    assert.ok(!log.includes('close iPad mini'));
    assert.strictEqual(await devices.current.getCurrentUrl().catch(() => 1), 1);
  });

  it('makes calls wait for a selection sent before them', async () => {
    const {devices} = setup();
    const where = () => devices.run(s => s.getCurrentUrl());
    const [, phone, , mac] = await Promise.all([
      devices.run(() => devices.select('iPhone 17'), 'switch'),
      where(),
      devices.run(() => devices.select('mac'), 'switch'),
      where(),
    ]);
    assert.deepStrictEqual([phone, mac], ['iPhone 17', 'mac']);
  });

  it('runs calls one at a time on iOS, but together on the Mac', async () => {
    const {devices} = setup();
    let active = 0;
    let most = 0;
    const call = () =>
      devices.run(async () => {
        most = Math.max(most, ++active);
        await sleep(5);
        active--;
      });
    await Promise.all([call(), call(), call()]);
    assert.strictEqual(most, 3);
    await devices.run(() => devices.select('iPhone 17'), 'switch');
    most = 0;
    await Promise.all([call(), call(), call()]);
    assert.strictEqual(most, 1);
    await assert.rejects(devices.run(() => Promise.reject(new Error('no'))));
    await call();
  });

  it('shuts simulators down even when a session hangs', async () => {
    const {devices, log} = setup({slowClose: true});
    await devices.select('iPhone 17');
    const started = Date.now();
    await devices.close();
    assert.ok(log.includes('shutdown iPhone 17-udid'));
    assert.ok(Date.now() - started < 3500);
  });

  it('gets away from a call that never returns', async () => {
    const {devices, log, mac} = setup();
    await devices.select('iPhone 17');
    void devices.run(() => new Promise(() => undefined));
    await assert.rejects(
      devices.run(s => s.getCurrentUrl()),
      /earlier call is still running/,
    );
    // Listing does not wait at all.
    await devices.run(() => devices.describe(), 'any');
    await devices.run(() => devices.select('mac'), 'switch');
    assert.strictEqual(devices.current, mac);
    assert.strictEqual(await devices.run(s => s.getCurrentUrl()), 'mac');
    // The stuck session is replaced, not reused.
    await devices.run(() => devices.select('iPhone 17'), 'switch');
    assert.ok(log.includes('close iPhone 17'));
    assert.strictEqual(await devices.run(s => s.getCurrentUrl()), 'iPhone 17');
  });

  it('is not held up by a Mac call that never returns', async () => {
    const {devices} = setup();
    void devices.run(() => new Promise(() => undefined));
    assert.strictEqual(await devices.run(s => s.getCurrentUrl()), 'mac');
    await devices.run(() => devices.select('iPhone 17'), 'switch');
    assert.strictEqual(await devices.run(s => s.getCurrentUrl()), 'iPhone 17');
  });

  it('does not start a device while stopping', async () => {
    const {devices, log} = setup();
    const selecting = devices.select('iPhone 17');
    await devices.close();
    await assert.rejects(selecting, /server is stopping/);
    assert.ok(!log.some(l => l.startsWith('create')));
    const boots = log.filter(l => l.startsWith('boot')).length;
    const stops = log.filter(l => l.startsWith('shutdown')).length;
    assert.ok(stops >= boots);
  });
});
