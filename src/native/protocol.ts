/**
 * Shapes returned by Apple's Safari MCP server, and their conversion to ours.
 */

import {z} from 'zod';
import type {
  ConsoleLevel,
  ConsoleLogEntry,
  NetworkLogEntry,
  ResourceType,
} from '../types.js';

const previewSchema = z.object({
  description: z.string().optional(),
  subtype: z.string().optional(),
  overflow: z.boolean().optional(),
  properties: z
    .array(z.object({name: z.string(), value: z.string().optional()}))
    .optional(),
});

const argSchema = z.object({
  type: z.string().optional(),
  value: z.unknown().optional(),
  description: z.string().optional(),
  preview: previewSchema.optional(),
});

export const consoleSchema = z.array(
  z.object({
    level: z.string().default('log'),
    method: z.string().optional(),
    type: z.string().optional(),
    text: z.string().default(''),
    timestamp: z.number().default(0),
    args: z.array(argSchema).optional(),
    stackTrace: z
      .object({
        callFrames: z
          .array(
            z.object({
              functionName: z.string().default(''),
              url: z.string().default(''),
              lineNumber: z.number().default(0),
              columnNumber: z.number().default(0),
            }),
          )
          .default([]),
      })
      .optional(),
  }),
);
export type NativeConsoleEntry = z.infer<typeof consoleSchema>[number];

const requestSchema = z.object({
  request_id: z.string(),
  url: z.string(),
  method: z.string().default('GET'),
  status: z.number().default(0),
  mime_type: z.string().default(''),
  response_size_bytes: z.number().default(0),
  started_at_iso8601: z.string().default(''),
  initiator: z.object({type: z.string()}).optional(),
});
export const requestListSchema = z.object({requests: z.array(requestSchema)});
export type NativeRequest = z.infer<typeof requestSchema>;

export const requestDetailSchema = z.object({
  request: requestSchema.extend({
    request_headers: z.record(z.string(), z.string()).optional(),
    response_headers: z.record(z.string(), z.string()).optional(),
    request_body: z.string().optional(),
    response_body: z.string().optional(),
    response_body_size_bytes: z.number().optional(),
  }),
});

export const tabListSchema = z.array(
  z.object({
    handle: z.string(),
    url: z.string().default(''),
    title: z.string().optional(),
  }),
);
export const dialogsSchema = z.object({
  dialogs: z.array(z.object({message: z.string().default('')})),
});
export const interactionSchema = z.object({
  successful: z.number().default(0),
  requested: z.number().default(0),
  failureReason: z.string().optional(),
});

function formatArg(arg: z.infer<typeof argSchema>): string {
  if (arg.preview?.properties) {
    const isArray = arg.preview.subtype === 'array';
    const parts = arg.preview.properties.map(p =>
      isArray ? (p.value ?? '…') : `${p.name}: ${p.value ?? '…'}`,
    );
    if (arg.preview.overflow) parts.push('…');
    return isArray ? `[${parts.join(', ')}]` : `{${parts.join(', ')}}`;
  }
  if (arg.value !== undefined) {
    return typeof arg.value === 'string'
      ? arg.value
      : JSON.stringify(arg.value);
  }
  return arg.description ?? arg.type ?? '';
}

const LEVELS: Record<string, ConsoleLevel> = {
  debug: 'debug',
  warn: 'warn',
  warning: 'warn',
  error: 'error',
};
const METHODS: Record<string, ConsoleLevel> = {
  trace: 'trace',
  assert: 'assert',
  dir: 'dir',
  table: 'table',
  timing: 'timeEnd',
};

export function toConsoleEntry(
  entry: NativeConsoleEntry,
  msgid: number,
): ConsoleLogEntry {
  const args = (entry.args ?? []).map(formatArg);
  const frames = entry.stackTrace?.callFrames ?? [];
  // Safari reports console.log and console.info alike, as level "info".
  const level =
    METHODS[entry.method ?? ''] ??
    LEVELS[entry.level] ??
    (entry.level === 'info' ? 'log' : 'log');
  const top = frames[0];
  return {
    msgid,
    level,
    message: args.length > 1 ? args.join(' ') : entry.text || args.join(' '),
    timestamp: Math.round(entry.timestamp * 1000),
    source: top?.url
      ? `${top.url}:${top.lineNumber}:${top.columnNumber}`
      : undefined,
    args: args.length > 0 ? args : undefined,
    stackTrace:
      frames.length > 0
        ? frames
            .map(
              f =>
                `${f.functionName || '(anonymous)'}@${f.url}:${f.lineNumber}:${f.columnNumber}`,
            )
            .join('\n')
        : undefined,
  };
}

function resourceType(
  request: NativeRequest,
  initiator?: string,
): ResourceType {
  const mime = request.mime_type;
  if (initiator === 'xmlhttprequest') return 'xhr';
  if (initiator === 'fetch' || initiator === 'beacon') return 'fetch';
  if (/javascript/.test(mime)) return 'script';
  if (mime === 'text/css') return 'stylesheet';
  if (mime.startsWith('image/')) return 'image';
  if (/^(video|audio)\//.test(mime)) return 'media';
  if (/font/.test(mime)) return 'font';
  if (mime === 'text/html' && request.initiator?.type !== 'script') {
    return 'document';
  }
  if (request.initiator?.type === 'script') return 'fetch';
  return 'other';
}

/** Timing from the page's Performance API; Safari 27.2 reports 0 ms. */
export interface PageTiming {
  url: string;
  duration: number;
  initiator: string;
}

export function toNetworkEntry(
  request: NativeRequest,
  reqid: number,
  timing?: PageTiming,
): NetworkLogEntry {
  return {
    reqid,
    url: request.url,
    method: request.method,
    status: request.status,
    statusText: '',
    resourceType: resourceType(request, timing?.initiator),
    startTime: Date.parse(request.started_at_iso8601) || 0,
    duration: timing?.duration ?? 0,
    transferSize: request.response_size_bytes,
    encodedBodySize: request.response_size_bytes,
    decodedBodySize: request.response_size_bytes,
    historical: false,
    mimeType: request.mime_type,
  };
}

/** Strips the wrapping Apple's server puts around error messages. */
export function cleanError(message: string): string {
  return message
    .replace(/^Tool error:\s*/, '')
    .replace(/^Command failed:\s*/, '')
    .replace(/^\w+:\s*(?=\S)/, m => (/^[a-z]+[A-Z]/.test(m) ? '' : m))
    .replace(/^A JavaScript exception occured:\s*/, '');
}
