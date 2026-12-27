/**
 * Input automation tools.
 * Mirrors chrome-devtools-mcp tool names: click, hover, fill, fill_form, type_text, drag, press_key, upload_file
 *
 * Every tool reports side effects (navigation, dialogs, new pages, console
 * errors) and can return a fresh snapshot, which saves the agent a call.
 */

import {z} from 'zod';
import {act, includeSnapshot} from './respond.js';
import {defineTool} from './types.js';

export const tools = [
  defineTool({
    name: 'click',
    description: 'Clicks on the provided element.',
    slimDescription: 'Click element.',
    schema: {
      uid: z
        .string()
        .describe(
          'The uid of an element on the page from the page content snapshot',
        ),
      dblClick: z
        .boolean()
        .optional()
        .describe('Set to true for double clicks. Default is false.'),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        params.dblClick
          ? 'Successfully double clicked on the element.'
          : 'Successfully clicked on the element.',
        params.includeSnapshot,
        () => driver.clickElement(params.uid, params.dblClick),
      ),
  }),

  defineTool({
    name: 'click_at',
    description: 'Clicks at the provided coordinates.',
    slimDescription: 'Click at coordinates.',
    schema: {
      x: z.number().describe('The x coordinate'),
      y: z.number().describe('The y coordinate'),
      dblClick: z
        .boolean()
        .optional()
        .describe('Set to true for double clicks. Default is false.'),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        params.dblClick
          ? 'Successfully double clicked at the coordinates.'
          : 'Successfully clicked at the coordinates.',
        params.includeSnapshot,
        () => driver.clickAtCoordinates(params.x, params.y, params.dblClick),
      ),
  }),

  defineTool({
    name: 'right_click',
    description: 'Right-click (context click) on the provided element.',
    slimDescription: 'Right-click element.',
    schema: {
      uid: z
        .string()
        .describe(
          'The uid of an element on the page from the page content snapshot',
        ),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        'Successfully right-clicked on the element.',
        params.includeSnapshot,
        () => driver.rightClick(params.uid),
      ),
  }),

  defineTool({
    name: 'select_option',
    description:
      'Select an option from a <select> dropdown by value or visible label.',
    slimDescription: 'Select dropdown option.',
    schema: {
      uid: z
        .string()
        .describe(
          'The uid of a <select> element from the page content snapshot',
        ),
      value: z.string().optional().describe('The option value to select.'),
      label: z
        .string()
        .optional()
        .describe('The visible text of the option to select.'),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        `Selected option "${params.label ?? params.value ?? ''}".`,
        params.includeSnapshot,
        () => driver.selectOption(params.uid, params.value, params.label),
      ),
  }),

  defineTool({
    name: 'hover',
    description: 'Hover over the provided element.',
    slimDescription: 'Hover over element.',
    schema: {
      uid: z
        .string()
        .describe(
          'The uid of an element on the page from the page content snapshot',
        ),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        'Successfully hovered over the element.',
        params.includeSnapshot,
        () => driver.hoverElement(params.uid),
      ),
  }),

  defineTool({
    name: 'fill',
    description:
      'Type text into an input, text area or select an option from a <select> element. Use "true" or "false" for checkboxes.',
    slimDescription: 'Fill input or select.',
    schema: {
      uid: z
        .string()
        .describe(
          'The uid of an element on the page from the page content snapshot',
        ),
      value: z.string().describe('The value to fill in'),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        'Successfully filled out the element.',
        params.includeSnapshot,
        () => driver.fillElement(params.uid, params.value),
      ),
  }),

  defineTool({
    name: 'fill_form',
    description:
      'Fill out multiple form elements at once. Prefer this over several fill calls.',
    slimDescription: 'Batch fill form fields.',
    schema: {
      elements: z
        .array(
          z.object({
            uid: z.string().describe('The uid of the element to fill out'),
            value: z.string().describe('Value for the element'),
          }),
        )
        .describe('Elements from snapshot to fill out.'),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        'Successfully filled out the form.',
        params.includeSnapshot,
        async () => {
          for (const el of params.elements) {
            try {
              await driver.fillElement(el.uid, el.value);
            } catch (error) {
              throw new Error(
                `Failed at uid ${el.uid}: ${error instanceof Error ? error.message : String(error)} Elements before it were filled.`,
                {cause: error},
              );
            }
          }
        },
      ),
  }),

  defineTool({
    name: 'type_text',
    description: 'Type text using keyboard into a previously focused input.',
    slimDescription: 'Type text via keyboard.',
    schema: {
      text: z.string().describe('The text to type'),
      submitKey: z
        .string()
        .optional()
        .describe(
          'Optional key to press after typing. E.g., "Enter", "Tab", "Escape"',
        ),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        `Typed text "${params.text}${params.submitKey ? ` + ${params.submitKey}` : ''}"`,
        params.includeSnapshot,
        () => driver.typeText(params.text, params.submitKey),
      ),
  }),

  defineTool({
    name: 'drag',
    description: 'Drag an element onto another element.',
    slimDescription: 'Drag and drop element.',
    schema: {
      from_uid: z.string().describe('The uid of the element to drag'),
      to_uid: z.string().describe('The uid of the element to drop into'),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        'Successfully dragged the element.',
        params.includeSnapshot,
        () => driver.dragElement(params.from_uid, params.to_uid),
      ),
  }),

  defineTool({
    name: 'press_key',
    description:
      'Press a key or key combination. Use this when other input methods like fill() cannot be used.',
    slimDescription: 'Press key or combo.',
    schema: {
      key: z
        .string()
        .describe(
          'A key or a combination (e.g., "Enter", "Control+A", "Meta+Shift+R"). Modifiers: Control, Shift, Alt, Meta',
        ),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        `Successfully pressed key: ${params.key}`,
        params.includeSnapshot,
        () => driver.pressKey(params.key),
      ),
  }),

  defineTool({
    name: 'upload_file',
    description: 'Upload a file through a provided file input element.',
    slimDescription: 'Upload file to input.',
    schema: {
      uid: z
        .string()
        .describe(
          'The uid of the file input element on the page from the page content snapshot',
        ),
      filePath: z.string().describe('The local path of the file to upload'),
      includeSnapshot,
    },
    handler: async (params, driver) =>
      act(
        driver,
        `File uploaded from ${params.filePath}.`,
        params.includeSnapshot,
        () => driver.uploadFile(params.uid, params.filePath),
      ),
  }),
];
