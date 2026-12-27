/**
 * DOM snapshot and wait tools.
 * Mirrors chrome-devtools-mcp tool names: take_snapshot, wait_for
 */

import {z} from 'zod';
import {writeFile} from 'fs/promises';
import {limitSnapshot, snapshotText, text} from './respond.js';
import {defineTool} from './types.js';

export const tools = [
  defineTool({
    name: 'take_snapshot',
    description:
      'Take a text snapshot of the currently selected page based on the DOM/a11y tree. The snapshot lists page elements along with a unique identifier (uid). Always use the latest snapshot. Prefer taking a snapshot over taking a screenshot.',
    slimDescription: 'Snapshot the page DOM/a11y tree with element UIDs.',
    schema: {
      verbose: z
        .boolean()
        .optional()
        .describe(
          'Whether to include every element with tag names and attributes. Much longer. Default is false.',
        ),
      filePath: z
        .string()
        .optional()
        .describe(
          'The absolute path, or a path relative to the current working directory, to save the snapshot to instead of attaching it to the response.',
        ),
    },
    handler: async (params, driver) => {
      const snapshot = await snapshotText(driver, params.verbose);
      if (params.filePath) {
        await writeFile(params.filePath, snapshot, 'utf-8');
        return text(`Snapshot saved to ${params.filePath}.`);
      }
      return text(limitSnapshot(snapshot));
    },
  }),

  defineTool({
    name: 'wait_for',
    readOnly: true,
    description:
      'Wait for a condition on the page: text content, a CSS selector, or a JS predicate. Returns a snapshot once the condition is met. At least one condition (text, selector, or predicate) must be provided.',
    slimDescription: 'Wait for text, selector, or JS condition.',
    schema: {
      text: z
        .array(z.string())
        .min(1)
        .optional()
        .describe(
          'List of texts. Resolves when any value appears in the page body.',
        ),
      selector: z
        .string()
        .optional()
        .describe(
          'CSS selector. Resolves when a matching element exists in the DOM.',
        ),
      visible: z
        .boolean()
        .optional()
        .describe(
          'When true and selector is set, waits for the element to be visible (not just present in DOM). Default is false.',
        ),
      predicate: z
        .string()
        .optional()
        .describe(
          'A JavaScript expression that must return a truthy value. Example: "document.querySelectorAll(\'.item\').length >= 5"',
        ),
      timeout: z
        .number()
        .optional()
        .describe('Timeout in milliseconds. Default is 30000.'),
    },
    handler: async (params, driver) => {
      if (!params.text?.length && !params.selector && !params.predicate) {
        throw new Error(
          'At least one condition must be provided: text, selector, or predicate.',
        );
      }
      const matched = await driver.waitFor(params);
      return text(`${matched}\n\n${limitSnapshot(await snapshotText(driver))}`);
    },
  }),
];
