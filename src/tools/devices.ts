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
      'Choose where the other tools run: Mac Safari, an iOS simulator, or a paired iPhone or iPad. Call without arguments to list them. Can also turn the device to landscape.',
    slimDescription: 'List devices, switch to one or turn it.',
    turn: ({device, orientation}) => {
      if (device !== undefined) return 'switch';
      return orientation === undefined ? 'any' : 'share';
    },
    schema: {
      device: z
        .string()
        .optional()
        .describe(
          'Device name or udid, or "mac" to go back. Simulators are started if needed.',
        ),
      orientation: z
        .enum(['portrait', 'landscape'])
        .optional()
        .describe('Turn the device, or the selected one if device is omitted.'),
    },
    handler: async ({device, orientation}, _driver, devices) => {
      const selected = device === undefined ? '' : await devices.select(device);
      if (orientation === undefined) {
        return text(selected || (await devices.describe()));
      }
      try {
        const turned = await devices.current.turn(orientation);
        return text(`${selected} ${turned}`.trim());
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${selected} ${message}`.trim(), {cause: error});
      }
    },
  }),
];
