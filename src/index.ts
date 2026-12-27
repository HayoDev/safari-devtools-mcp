/**
 * Safari DevTools MCP Server.
 *
 * Provides browser debugging and automation tools for AI coding agents
 * via the Model Context Protocol, targeting Safari on macOS.
 */

import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {BrowserDriver} from './BrowserDriver.js';
import {Devices} from './devices.js';
import {createDriver, type EngineOption} from './engine.js';
import {IosDriver} from './IosDriver.js';
import {registerPrompts} from './prompts.js';
import {VERSION} from './version.js';
import type {ToolDef} from './tools/types.js';

// Tool modules — each exports a `tools` array
import {tools as consoleTools} from './tools/console.js';
import {tools as networkTools} from './tools/network.js';
import {tools as scriptTools} from './tools/script.js';
import {tools as screenshotTools} from './tools/screenshot.js';
import {tools as snapshotTools} from './tools/snapshot.js';
import {tools as pagesTools} from './tools/pages.js';
import {tools as pageContentTools} from './tools/page-content.js';
import {tools as scrollTools} from './tools/scroll.js';
import {tools as cssTools} from './tools/css.js';
import {tools as cookieTools} from './tools/cookies.js';
import {tools as storageTools} from './tools/storage.js';
import {tools as inputTools} from './tools/input.js';
import {tools as emulationTools, deviceTools} from './tools/emulation.js';
import {tools as realDeviceTools} from './tools/devices.js';
import {tools as iosValidationTools} from './tools/ios-validation.js';
import {tools as webkitCompatTools} from './tools/webkit-compat.js';

const allTools: ToolDef[] = [
  ...consoleTools,
  ...networkTools,
  ...scriptTools,
  ...screenshotTools,
  ...snapshotTools,
  ...pagesTools,
  ...pageContentTools,
  ...scrollTools,
  ...cssTools,
  ...cookieTools,
  ...storageTools,
  ...inputTools,
  ...emulationTools,
  ...deviceTools,
  ...realDeviceTools,
  ...iosValidationTools,
  ...webkitCompatTools,
];

export interface ServerOptions {
  /** Run in slim mode for reduced token usage. */
  slim?: boolean;
  /** Browser engine. Defaults to "auto". */
  engine?: EngineOption;
  /** Use this driver instead of creating one. */
  driver?: BrowserDriver;
}

const INSTRUCTIONS = `Controls and inspects a real Safari window. Tools mirror chrome-devtools-mcp.
- Read pages with take_snapshot; use take_screenshot only when appearance matters.
- Element uids stay valid until the element is removed or the page navigates.
- Pass includeSnapshot: true to input tools when you need the result, instead of calling take_snapshot afterwards. Without it they still report navigation, dialogs, new pages and new console errors.
- Use fill_form for several fields, and wait_for instead of polling.
- Use select_device to check the page in real iOS Safari, on a simulator or a physical iPhone or iPad.`;

export function createSafariMcpServer(options: ServerOptions = {}): {
  server: McpServer;
  /** The Mac session. */
  driver: BrowserDriver;
  /** All sessions. Close these when the server stops. */
  devices: Devices<BrowserDriver>;
} {
  const {slim = false} = options;

  const server = new McpServer(
    {
      name: 'safari-devtools-mcp',
      version: VERSION,
    },
    {
      capabilities: {
        tools: {},
        prompts: {},
      },
      instructions: INSTRUCTIONS,
    },
  );

  const driver = options.driver ?? createDriver(options.engine);
  const devices = new Devices<BrowserDriver>(driver, {
    create: device => new IosDriver(device),
  });

  // Register guided debugging prompts (skills)
  registerPrompts(server);

  for (const tool of allTools) {
    const description =
      slim && tool.slimDescription ? tool.slimDescription : tool.description;

    const annotations = {readOnlyHint: tool.readOnly ?? false};
    server.tool(
      tool.name,
      description,
      tool.schema,
      annotations,
      async params => {
        try {
          return await devices.run(
            session => tool.handler(params, session, devices),
            tool.turn?.(params),
          );
        } catch (error) {
          return {
            content: [
              {
                type: 'text' as const,
                text: `Error: ${error instanceof Error ? error.message || error.name : String(error)}`,
              },
            ],
            isError: true,
          };
        }
      },
    );
  }

  return {server, driver, devices};
}
