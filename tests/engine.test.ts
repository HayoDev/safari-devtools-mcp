import {describe, it} from 'node:test';
import assert from 'node:assert';
import {normalizeUrl, PageIds, paginate} from '../src/BrowserDriver.js';
import {createDriver, parseEngine} from '../src/engine.js';
import {sessionHelp} from '../src/SafariDriver.js';
import {limitSnapshot} from '../src/tools/respond.js';

describe('engine selection', () => {
  it('parses the option', () => {
    assert.strictEqual(parseEngine(undefined), 'auto');
    assert.strictEqual(parseEngine('native'), 'native');
    assert.throws(() => parseEngine('chrome'), /Unknown engine "chrome"/);
  });

  it('creates the requested driver', () => {
    assert.strictEqual(createDriver('native').engine, 'native');
    assert.strictEqual(createDriver('webdriver').engine, 'webdriver');
  });

  it('explains a refused session', () => {
    const message = sessionHelp(
      new Error(
        'Could not create a session: The session timed out while connecting to a Safari instance.',
      ),
    );
    assert.match(message, /quit Safari completely/);
  });
});

describe('driver helpers', () => {
  it('adds a scheme only when needed', () => {
    assert.strictEqual(normalizeUrl('localhost:3000'), 'http://localhost:3000');
    assert.strictEqual(normalizeUrl('example.com/a'), 'https://example.com/a');
    assert.strictEqual(normalizeUrl('http://a.b'), 'http://a.b');
    assert.strictEqual(normalizeUrl('about:blank'), 'about:blank');
  });

  it('keeps page ids stable when other pages close', () => {
    const ids = new PageIds();
    assert.strictEqual(ids.idFor('a'), 0);
    assert.strictEqual(ids.idFor('b'), 1);
    assert.strictEqual(ids.handleFor(1, ['b']), 'b');
    assert.throws(() => ids.handleFor(0, ['b']), /No page with ID 0/);
  });

  it('paginates', () => {
    assert.deepStrictEqual(paginate([1, 2, 3], {pageSize: 2, pageIdx: 1}), [3]);
    assert.deepStrictEqual(paginate([1, 2, 3], {}), [1, 2, 3]);
  });

  it('truncates long snapshots at a line and says so', () => {
    const lines = Array.from({length: 4000}, (_, i) => `[e${i}] link "Item"`);
    const limited = limitSnapshot(lines.join('\n'));
    assert.ok(limited.length < 51_000);
    assert.match(limited, /\[truncated: showing \d+ of 4000 lines/);
    assert.strictEqual(limitSnapshot('short'), 'short');
  });
});
