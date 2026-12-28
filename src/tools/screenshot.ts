/**
 * Screenshot tool.
 * Mirrors chrome-devtools-mcp tool name: take_screenshot
 *
 * Always PNG. Full-page capture needs the native engine (Safari 27+).
 *
 * Pages are sent at their CSS size. An iPhone has nine pixels for each CSS
 * pixel, which cost far more tokens and did not help agents find more bugs.
 */

import {z} from 'zod';
import {writeFile} from 'fs/promises';
import {longestSide, shrinkPng} from '../image.js';
import {defineTool} from './types.js';

/** Models refuse images with a longer side. */
const MAX_SIDE = 8000;

export const tools = [
  defineTool({
    name: 'take_screenshot',
    description:
      'Take a screenshot of the page or element. Elements keep their full resolution.',
    slimDescription: 'Screenshot page or element.',
    schema: {
      uid: z
        .string()
        .optional()
        .describe(
          'The uid of an element on the page from the page content snapshot. If omitted takes a page screenshot.',
        ),
      fullPage: z
        .boolean()
        .optional()
        .describe(
          'If set to true takes a screenshot of the full page instead of the currently visible viewport. Incompatible with uid. Requires Safari 27+.',
        ),
      filePath: z
        .string()
        .optional()
        .describe(
          'The absolute path, or a path relative to the current working directory, to save the screenshot to instead of attaching it to the response.',
        ),
    },
    handler: async (params, driver) => {
      let base64Data: string;
      let description: string;

      if (params.uid && params.fullPage) {
        throw new Error('Provide either uid or fullPage, not both.');
      }

      if (params.uid) {
        base64Data = await driver.takeElementScreenshot(params.uid);
        description = `Took a screenshot of element with uid "${params.uid}".`;
      } else {
        base64Data = await driver.takeScreenshot({fullPage: params.fullPage});
        description = params.fullPage
          ? 'Took a screenshot of the full current page.'
          : "Took a screenshot of the current page's viewport.";
      }

      if (params.filePath) {
        const buffer = Buffer.from(base64Data, 'base64');
        await writeFile(params.filePath, buffer);
        return {
          content: [
            {
              type: 'text' as const,
              text: `${description}\nSaved screenshot to ${params.filePath}.`,
            },
          ],
        };
      }

      let image = base64Data;
      if (!params.uid) {
        // An open dialog blocks scripts. The full size is fine then.
        const ratio = await driver.pixelRatio().catch(() => 1);
        if (ratio > 1) image = await shrinkPng(base64Data, ratio);
      }

      // Save images that are too large to send, with every pixel.
      if (image.length >= 2_000_000 || longestSide(image) > MAX_SIDE) {
        const {tmpdir} = await import('os');
        const {join} = await import('path');
        const tempPath = join(tmpdir(), `safari-screenshot-${Date.now()}.png`);
        const buffer = Buffer.from(base64Data, 'base64');
        await writeFile(tempPath, buffer);
        const sizeMB = (buffer.length / 1_048_576).toFixed(1);
        return {
          content: [
            {
              type: 'text' as const,
              text: [
                description,
                `\nScreenshot (${sizeMB} MB) is too large to show and was saved to: ${tempPath}`,
                'Tip: Use the filePath parameter to save directly to a preferred location, or use resize_page to reduce viewport size before capturing.',
              ].join('\n'),
            },
          ],
        };
      }

      return {
        content: [
          {type: 'text' as const, text: description},
          {
            type: 'image' as const,
            data: image,
            mimeType: 'image/png',
          },
        ],
      };
    },
  }),
];
