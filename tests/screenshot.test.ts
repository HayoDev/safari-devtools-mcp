import {after, before, describe, it} from 'node:test';
import assert from 'node:assert';
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {CallToolResultSchema} from '@modelcontextprotocol/sdk/types.js';
import {DialogOpenError} from '../src/BrowserDriver.js';
import {createSafariMcpServer} from '../src/index.js';
import {SafariDriver} from '../src/SafariDriver.js';

const run = promisify(execFile);

/** A smallest possible PNG, which sips can enlarge to a screenshot. */
const DOT =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function size(png: Buffer): string {
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
}

/** Stands in for Safari: an iPhone screen with three pixels per CSS pixel. */
class FakeSafari extends SafariDriver {
  shot = '';
  ratio: number | Error = 3;

  override async execute<T>(): Promise<T> {
    if (this.ratio instanceof Error) throw this.ratio;
    return JSON.parse(String(this.ratio));
  }

  override async takeScreenshot(): Promise<string> {
    return this.shot;
  }

  override async takeElementScreenshot(): Promise<string> {
    return this.shot;
  }
}

describe('take_screenshot', {skip: process.platform !== 'darwin'}, () => {
  const safari = new FakeSafari();
  const client = new Client({name: 'test', version: '1'});
  let dir = '';

  async function shoot(args: Record<string, unknown> = {}): Promise<string> {
    const result = await client.callTool(
      {name: 'take_screenshot', arguments: args},
      CallToolResultSchema,
    );
    const {content} = CallToolResultSchema.parse(result);
    for (const part of content) {
      if (part.type === 'image') return size(Buffer.from(part.data, 'base64'));
    }
    return 'no image';
  }

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'screenshot-test-'));
    const path = join(dir, 'screen.png');
    await writeFile(path, Buffer.from(DOT, 'base64'));
    await run('sips', ['--resampleHeightWidth', '2622', '1206', path]);
    safari.shot = await readFile(path, 'base64');

    const {server} = createSafariMcpServer({driver: safari});
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
  });

  after(async () => {
    await client.close();
    await rm(dir, {recursive: true, force: true});
  });

  it('sends the page at its CSS size', async () => {
    safari.ratio = 3;
    assert.strictEqual(await shoot(), '402x874');
  });

  it('leaves screens with one pixel per CSS pixel alone', async () => {
    safari.ratio = 1;
    assert.strictEqual(await shoot(), '1206x2622');
  });

  it('saves pages that are too tall to look at', async () => {
    const phone = safari.shot;
    const path = join(dir, 'tall.png');
    await writeFile(path, Buffer.from(DOT, 'base64'));
    await run('sips', ['--resampleHeightWidth', '18000', '400', path]);
    safari.ratio = 2;
    safari.shot = await readFile(path, 'base64');
    try {
      assert.strictEqual(await shoot({fullPage: true}), 'no image');
    } finally {
      safari.shot = phone;
    }
  });

  it('keeps every pixel of an element', async () => {
    safari.ratio = 3;
    assert.strictEqual(await shoot({uid: 'e1'}), '1206x2622');
  });

  it('keeps every pixel in a saved file', async () => {
    safari.ratio = 3;
    const filePath = join(dir, 'saved.png');
    assert.strictEqual(await shoot({filePath}), 'no image');
    assert.strictEqual(size(await readFile(filePath)), '1206x2622');
  });

  it('still sends the page when a dialog blocks scripts', async () => {
    safari.ratio = new DialogOpenError('Sure?');
    assert.strictEqual(await shoot(), '1206x2622');
  });
});
