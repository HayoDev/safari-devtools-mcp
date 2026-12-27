import {describe, it} from 'node:test';
import assert from 'node:assert';
import {
  cleanError,
  consoleSchema,
  requestListSchema,
  toConsoleEntry,
  toNetworkEntry,
} from '../../src/native/protocol.js';

// Payloads recorded from Safari 27.2.
const CONSOLE = [
  {
    level: 'info',
    method: 'log',
    type: 'console',
    text: 'multi',
    timestamp: 1798359259.813029,
    args: [
      {value: 'multi', type: 'string'},
      {
        type: 'object',
        description: 'Object',
        preview: {
          type: 'object',
          properties: [{value: '1', type: 'number', name: 'a'}],
        },
      },
      {
        type: 'object',
        preview: {
          subtype: 'array',
          properties: [
            {value: '1', name: '0'},
            {value: '2', name: '1'},
          ],
        },
      },
    ],
    stackTrace: {
      callFrames: [
        {
          functionName: 'global code',
          url: 'http://localhost/a.js',
          lineNumber: 5,
          columnNumber: 12,
        },
      ],
    },
  },
  {
    level: 'error',
    method: 'log',
    type: 'javascript',
    text: 'TypeError: uncaught!',
    timestamp: 1798359259.8,
  },
];

const REQUEST = {
  request_id: '0.37',
  url: 'http://localhost/data.json',
  method: 'POST',
  status: 501,
  mime_type: 'application/json',
  response_size_bytes: 482,
  started_at_iso8601: '2026-12-27T08:14:19.815Z',
  duration_ms: 0,
  initiator: {type: 'script'},
};

describe('native protocol', () => {
  it('formats every console argument', () => {
    const [first, second] = consoleSchema.parse(CONSOLE);
    const log = toConsoleEntry(first, 3);
    assert.strictEqual(log.msgid, 3);
    assert.strictEqual(log.level, 'log');
    assert.strictEqual(log.message, 'multi {a: 1} [1, 2]');
    assert.strictEqual(log.source, 'http://localhost/a.js:5:12');
    assert.strictEqual(log.timestamp, 1798359259813);

    const error = toConsoleEntry(second, 4);
    assert.strictEqual(error.level, 'error');
    assert.strictEqual(error.message, 'TypeError: uncaught!');
  });

  it('fills in timing and type from the page', () => {
    const [request] = requestListSchema.parse({requests: [REQUEST]}).requests;
    const entry = toNetworkEntry(request, 0, {
      url: REQUEST.url,
      duration: 12,
      initiator: 'xmlhttprequest',
    });
    assert.strictEqual(entry.duration, 12);
    assert.strictEqual(entry.resourceType, 'xhr');
    assert.strictEqual(entry.status, 501);
    assert.strictEqual(toNetworkEntry(request, 0).resourceType, 'fetch');
  });

  it('strips Safari wrapping from errors', () => {
    assert.strictEqual(
      cleanError(
        'Tool error: Command failed: evaluateJavaScriptFunction: A JavaScript exception occured: boom',
      ),
      'boom',
    );
    assert.strictEqual(
      cleanError('Tool error: Something: else'),
      'Something: else',
    );
  });
});
