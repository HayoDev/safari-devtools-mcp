/**
 * Network monitoring tools.
 * Mirrors chrome-devtools-mcp tool names: list_network_requests, get_network_request
 */

import {z} from 'zod';
import {
  formatNetworkRequest,
  formatNetworkRequests,
} from '../formatters/NetworkFormatter.js';
import {paginate} from '../BrowserDriver.js';
import {defineTool} from './types.js';

const FILTERABLE_RESOURCE_TYPES = [
  'document',
  'stylesheet',
  'image',
  'media',
  'font',
  'script',
  'xhr',
  'fetch',
  'websocket',
  'other',
] as const;

export const tools = [
  defineTool({
    name: 'list_network_requests',
    readOnly: true,
    description:
      'List all network requests for the currently selected page since the last navigation. Includes historical requests made before monitoring started (with limited detail).',
    slimDescription: 'List network requests.',
    schema: {
      pageSize: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          'Maximum number of requests to return. When omitted, returns all requests.',
        ),
      pageIdx: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(
          'Page number to return (0-based). When omitted, returns the first page.',
        ),
      resourceTypes: z
        .array(z.enum(FILTERABLE_RESOURCE_TYPES))
        .optional()
        .describe(
          'Filter requests to only return requests of the specified resource types. When omitted or empty, returns all requests.',
        ),
    },
    handler: async (params, driver) => {
      const logs = await driver.getNetworkLogs();
      const {resourceTypes} = params;
      const matching = resourceTypes?.length
        ? logs.filter(l => resourceTypes.includes(l.resourceType))
        : logs;

      return {
        content: [
          {
            type: 'text' as const,
            text: formatNetworkRequests(
              paginate(matching, params),
              matching.length,
            ),
          },
        ],
      };
    },
  }),

  defineTool({
    name: 'get_network_request',
    readOnly: true,
    description:
      'Gets a network request by its reqid from the listed requests, with headers and body. Takes about 5 seconds on Safari 27.',
    slimDescription: 'Get network request by ID.',
    schema: {
      reqid: z
        .number()
        .describe('The reqid of the network request from the listed requests.'),
    },
    handler: async (params, driver) => {
      const log = await driver.getNetworkRequest(params.reqid);
      if (!log) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Network request with reqid=${params.reqid} not found.`,
            },
          ],
        };
      }

      return {
        content: [{type: 'text' as const, text: formatNetworkRequest(log)}],
      };
    },
  }),

  defineTool({
    name: 'clear_network',
    description: 'Clear all captured network requests.',
    slimDescription: 'Clear network logs.',
    schema: {},
    handler: async (_params, driver) => {
      await driver.clearNetworkLogs();
      return {
        content: [
          {
            type: 'text' as const,
            text: 'Network logs cleared.',
          },
        ],
      };
    },
  }),
];
