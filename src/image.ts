/**
 * Makes screenshots smaller with sips, which every Mac has.
 */

import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

const run = promisify(execFile);

/** The width or height of a base64 encoded PNG, whichever is larger. */
export function longestSide(png: string): number {
  const header = Buffer.from(png.slice(0, 32), 'base64');
  return Math.max(header.readUInt32BE(16), header.readUInt32BE(20));
}

/** Divides the size of a base64 encoded PNG by `ratio`. */
export async function shrinkPng(png: string, ratio: number): Promise<string> {
  const bytes = Buffer.from(png, 'base64');
  const width = Math.round(bytes.readUInt32BE(16) / ratio);
  const dir = await mkdtemp(join(tmpdir(), 'safari-devtools-'));
  try {
    const path = join(dir, 'page.png');
    await writeFile(path, bytes);
    await run('sips', ['--resampleWidth', String(width), path]);
    return await readFile(path, 'base64');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}
