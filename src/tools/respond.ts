/**
 * Shared response helpers.
 */

import {z} from 'zod';
import type {BrowserDriver} from '../BrowserDriver.js';
import {formatSnapshot} from '../formatters/SnapshotFormatter.js';
import type {ToolResult} from './types.js';

/** Largest snapshot returned inline, in characters. */
const MAX_SNAPSHOT = 50_000;

export const includeSnapshot = z
  .boolean()
  .optional()
  .describe('Also return a fresh snapshot. Default is false.');

export function text(value: string): ToolResult {
  return {content: [{type: 'text' as const, text: value}]};
}

export async function snapshotText(
  driver: BrowserDriver,
  verbose = false,
): Promise<string> {
  return formatSnapshot(await driver.takeSnapshot(verbose), verbose);
}

/** Cuts a long snapshot at a line break and says how to get the rest. */
export function limitSnapshot(snapshot: string): string {
  if (snapshot.length <= MAX_SNAPSHOT) return snapshot;
  const cut = snapshot.lastIndexOf('\n', MAX_SNAPSHOT);
  const shown = snapshot.slice(0, cut > 0 ? cut : MAX_SNAPSHOT);
  const total = snapshot.split('\n').length;
  return `${shown}\n[truncated: showing ${shown.split('\n').length} of ${total} lines. Call take_snapshot with filePath to save all of it.]`;
}

/** Performs an input action and reports what it changed. */
export async function act(
  driver: BrowserDriver,
  message: string,
  withSnapshot: boolean | undefined,
  action: () => Promise<void>,
): Promise<ToolResult> {
  const notes = await driver.withEffects(action);
  const parts = [message, ...notes];
  if (withSnapshot && !notes.some(n => n.startsWith('A dialog opened'))) {
    parts.push('', limitSnapshot(await snapshotText(driver)));
  }
  return text(parts.join('\n'));
}
