#!/usr/bin/env node

/**
 * Safari DevTools MCP Server — CLI entry point.
 *
 * Starts the MCP server with stdio transport for use with
 * Claude Desktop, Claude Code, or any MCP client.
 *
 * Usage:
 *   safari-devtools-mcp [--slim] [--engine auto|native|webdriver]
 *
 * Options:
 *   --slim  Run in slim mode with shorter tool descriptions and
 *           condensed responses for reduced token usage.
 *   --engine  native uses Safari 27's own automation server, webdriver uses
 *             Selenium. auto (default) picks native when available.
 */

import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {createSafariMcpServer} from '../index.js';
import {parseEngine} from '../engine.js';
import type {ServerOptions} from '../index.js';

function parseArgs(argv: string[]): ServerOptions {
  const at = argv.findIndex(a => a === '--engine' || a.startsWith('--engine='));
  const engine = argv[at]?.includes('=')
    ? argv[at].split('=')[1]
    : argv[at + 1];
  return {
    slim: argv.includes('--slim'),
    engine: parseEngine(at < 0 ? undefined : (engine ?? '')),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const {server, driver, devices} = createSafariMcpServer(options);
  const transport = new StdioServerTransport();

  // Graceful shutdown
  let closing = false;
  const cleanup = async () => {
    if (closing) return;
    closing = true;
    console.error('Shutting down Safari DevTools MCP Server...');
    await devices.close();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.stdin.on('end', cleanup);

  // Handle uncaught errors
  process.on('uncaughtException', error => {
    console.error('Uncaught exception:', error);
  });

  process.on('unhandledRejection', reason => {
    console.error('Unhandled rejection:', reason);
  });

  await server.connect(transport);
  console.error('Safari DevTools MCP Server running on stdio');
  if (options.slim) {
    console.error('  Mode: slim (reduced token usage)');
  }
  console.error(`  Engine: ${driver.engine}`);
  console.error(
    '  Setup: Safari > Settings > Developer > "Allow remote automation and external agents"',
  );
}

main().catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});
