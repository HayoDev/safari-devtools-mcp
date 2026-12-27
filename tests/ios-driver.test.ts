import {describe, it} from 'node:test';
import assert from 'node:assert';
import type {Device} from '../src/devices.js';
import {IosDriver, iosSessionHelp, localUrlHelp} from '../src/IosDriver.js';
import {parseKey} from '../src/keys.js';

const phone: Device = {
  name: 'My iPhone',
  udid: 'U1',
  kind: 'physical',
  os: 'iOS 27.2',
  booted: true,
};

describe('iOS help', () => {
  it('suggests an address a physical device can reach', () => {
    const help = localUrlHelp('localhost:3000/a?b=1', '192.168.1.5');
    assert.match(help ?? '', /http:\/\/192\.168\.1\.5:3000\/a\?b=1/);
    assert.ok(localUrlHelp('http://127.0.0.1:8080'));
    assert.ok(localUrlHelp('http://[::1]:8080'));
    assert.strictEqual(localUrlHelp('https://example.com/localhost'), null);
    assert.strictEqual(localUrlHelp('https://localhost.example.com'), null);
    assert.strictEqual(localUrlHelp('about:blank'), null);
  });

  it('explains refused sessions', () => {
    const paired = new Error(
      'The Safari instance is already paired with another WebDriver session.',
    );
    assert.match(
      iosSessionHelp(paired, {...phone, kind: 'simulator'}),
      /simctl terminate U1 com\.apple\.mobilesafari/,
    );
    assert.match(iosSessionHelp(paired, phone), /close Safari on the device/);
    assert.match(
      iosSessionHelp(new Error('nope'), phone),
      /USB cable.*Remote Automation.*nope/,
    );
  });
});

it('does not reopen a closed session', async () => {
  const driver = new IosDriver(phone);
  await driver.close();
  await assert.rejects(driver.getCurrentUrl(), /session was closed/);
});

describe('parseKey', () => {
  it('reads keys and combinations', () => {
    assert.deepStrictEqual(parseKey('enter'), {key: 'Enter', modifiers: []});
    assert.deepStrictEqual(parseKey('Cmd+Shift+r'), {
      key: 'r',
      modifiers: ['meta', 'shift'],
    });
    assert.deepStrictEqual(parseKey('+'), {key: '+', modifiers: []});
    assert.throws(() => parseKey('Hyper+A'), /Unknown modifier "Hyper"/);
    assert.throws(() => parseKey('Nope'), /Unsupported key "Nope"/);
  });
});
