/**
 * Switches between Mac Safari and Safari on iPhones, iPads and simulators.
 */

import {z} from 'zod';
import {text} from './respond.js';
import {defineTool} from './types.js';

export const tools = [
  defineTool({
    name: 'select_device',
    description:
      'Choose where the other tools run: Mac Safari, an iOS simulator, or a paired iPhone or iPad. Call without device to list them.',
    slimDescription: 'List devices or switch to one.',
    turn: params => (params.device === undefined ? 'any' : 'switch'),
    schema: {
      device: z
        .string()
        .optional()
        .describe(
          'Device name or udid, or "mac" to go back. Simulators are started if needed.',
        ),
    },
    handler: async (params, _driver, devices) =>
      text(
        params.device === undefined
          ? await devices.describe()
          : await devices.select(params.device),
      ),
  }),
];
