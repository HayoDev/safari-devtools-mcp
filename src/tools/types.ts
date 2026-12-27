/**
 * Shared tool types.
 */

import type {z, ZodRawShape, ZodObject} from 'zod';
import type {BrowserDriver} from '../BrowserDriver.js';
import type {Devices} from '../devices.js';

export interface ToolResult {
  [key: string]: unknown;
  content: (
    | {type: 'text'; text: string}
    | {type: 'image'; data: string; mimeType: string}
  )[];
  isError?: boolean;
}

export interface ToolDef<S extends ZodRawShape = ZodRawShape> {
  name: string;
  description: string;
  /** Shorter description used when the server runs in `--slim` mode. */
  slimDescription?: string;
  /** The tool only reads, so clients may run it without asking. */
  readOnly?: boolean;
  /**
   * How the call queues on iOS. `switch` changes the device, `any` does not
   * touch the session. By default calls run one at a time.
   */
  turn?: (params: z.infer<ZodObject<S>>) => 'share' | 'switch' | 'any';
  schema: S;
  handler: (
    params: z.infer<ZodObject<S>>,
    driver: BrowserDriver,
    devices: Devices<BrowserDriver>,
  ) => Promise<ToolResult>;
}

export function defineTool<S extends ZodRawShape>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}
