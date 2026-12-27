/**
 * Page/tab management tools.
 * Mirrors chrome-devtools-mcp tool names: list_pages, select_page, close_page, new_page, navigate_page, resize_page
 */

import {z} from 'zod';
import type {BrowserDriver} from '../BrowserDriver.js';
import {
  act,
  includeSnapshot,
  limitSnapshot,
  snapshotText,
  text,
} from './respond.js';
import {defineTool} from './types.js';

async function pageList(driver: BrowserDriver): Promise<string> {
  const lines = (await driver.listPages()).map(p => {
    const label = p.title ? `${p.title} (${p.url})` : p.url;
    return `  pageId=${p.pageId} ${p.isSelected ? '*' : ' '} ${label}`;
  });
  return `Open pages (* = selected):\n${lines.join('\n')}`;
}

export const tools = [
  defineTool({
    name: 'list_pages',
    readOnly: true,
    description: 'Get a list of pages (tabs) open in the automation window.',
    slimDescription: 'List open pages.',
    schema: {},
    handler: async (_params, driver) => text(await pageList(driver)),
  }),

  defineTool({
    name: 'select_page',
    description: 'Select a page as context for future tool calls.',
    slimDescription: 'Select a page.',
    schema: {
      pageId: z
        .number()
        .describe(
          'The ID of the page to select. Call list_pages to get available pages.',
        ),
    },
    handler: async (params, driver) => {
      await driver.selectPage(params.pageId);
      return text(
        `Selected page ${params.pageId}.\n\n${await pageList(driver)}`,
      );
    },
  }),

  defineTool({
    name: 'close_page',
    description:
      'Closes a page by its ID. The last open page cannot be closed.',
    slimDescription: 'Close a page.',
    schema: {
      pageId: z
        .number()
        .describe(
          'The ID of the page to close. Call list_pages to list pages.',
        ),
    },
    handler: async (params, driver) => {
      await driver.closePage(params.pageId);
      return text(`Closed page ${params.pageId}.\n\n${await pageList(driver)}`);
    },
  }),

  defineTool({
    name: 'new_page',
    description: 'Open a new tab and load a URL.',
    slimDescription: 'Open new tab with URL.',
    schema: {
      url: z.string().describe('URL to load in a new page.'),
    },
    handler: async (params, driver) => {
      await driver.newPage(params.url);
      return text(await pageList(driver));
    },
  }),

  defineTool({
    name: 'navigate_page',
    description: 'Go to a URL, or back, forward, or reload.',
    slimDescription: 'Navigate to URL or back/forward/reload.',
    schema: {
      type: z
        .enum(['url', 'back', 'forward', 'reload'])
        .optional()
        .describe(
          'Navigate the page by URL, back or forward in history, or reload.',
        ),
      url: z.string().optional().describe('Target URL (only type=url)'),
      includeSnapshot,
    },
    handler: async (params, driver) => {
      const {url} = params;
      const type = params.type ?? 'url';
      switch (type) {
        case 'url':
          if (!url) throw new Error('Either URL or a type is required.');
          await driver.navigate(url);
          break;
        case 'back':
          await driver.goBack();
          break;
        case 'forward':
          await driver.goForward();
          break;
        case 'reload':
          await driver.reload();
          break;
      }
      const page = await driver.runScript<{url: string; title: string}>(
        '({url: location.href, title: document.title})',
      );
      const parts = [
        `${type === 'reload' ? 'Reloaded' : 'Navigated to'} ${page.url}${page.title ? ` ("${page.title}")` : ''}.`,
      ];
      const logs = await driver.getConsoleLogs();
      const errors = logs.filter(l => l.level === 'error').length;
      if (errors > 0) {
        parts.push(
          `${errors} console error${errors > 1 ? 's' : ''}. Use list_console_messages with types=["error"].`,
        );
      }
      if (params.includeSnapshot) {
        parts.push('', limitSnapshot(await snapshotText(driver)));
      }
      return text(parts.join('\n'));
    },
  }),

  defineTool({
    name: 'resize_page',
    description:
      "Resizes the selected page's window so that the page has specified dimensions.",
    slimDescription: 'Resize page viewport.',
    schema: {
      width: z.number().describe('Page width'),
      height: z.number().describe('Page height'),
    },
    handler: async (params, driver) => {
      const {width, height} = await driver.resizePage(
        params.width,
        params.height,
      );
      const exact = width === params.width && height === params.height;
      return text(
        `Resized page to ${width}x${height}.${exact ? '' : ` Safari could not give it the requested ${params.width}x${params.height}.`}`,
      );
    },
  }),

  defineTool({
    name: 'handle_dialog',
    description:
      'If a browser dialog was opened, use this command to handle it.',
    slimDescription: 'Accept or dismiss a dialog.',
    schema: {
      action: z
        .enum(['accept', 'dismiss'])
        .describe('Whether to dismiss or accept the dialog'),
      promptText: z
        .string()
        .optional()
        .describe('Optional prompt text to enter into the dialog.'),
      includeSnapshot,
    },
    handler: async (params, driver) => {
      await driver.handleDialog(params.action === 'accept', params.promptText);
      // Handling the dialog may let the page navigate or open another one.
      return act(
        driver,
        `Successfully ${params.action === 'accept' ? 'accepted' : 'dismissed'} the dialog.`,
        params.includeSnapshot,
        async () => undefined,
      );
    },
  }),
];
