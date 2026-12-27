/**
 * Chooses the browser engine.
 */

import {spawnSync} from 'node:child_process';
import type {BrowserDriver, EngineName} from './BrowserDriver.js';
import {NativeDriver} from './native/NativeDriver.js';
import {SafariDriver} from './SafariDriver.js';

export type EngineOption = EngineName | 'auto';

export function parseEngine(value: string | undefined): EngineOption {
  if (value === undefined || value === 'auto') return 'auto';
  if (value === 'native' || value === 'webdriver') return value;
  throw new Error(`Unknown engine "${value}". Use auto, native or webdriver.`);
}

/** Whether the installed Safari ships Apple's MCP server (Safari 27+). */
export function supportsNativeEngine(): boolean {
  const result = spawnSync('safaridriver', ['--help'], {
    encoding: 'utf-8',
    timeout: 5000,
  });
  return `${result.stdout ?? ''}${result.stderr ?? ''}`.includes('--mcp');
}

export function createDriver(option: EngineOption = 'auto'): BrowserDriver {
  const engine =
    option === 'auto'
      ? supportsNativeEngine()
        ? 'native'
        : 'webdriver'
      : option;
  return engine === 'native' ? new NativeDriver() : new SafariDriver();
}
