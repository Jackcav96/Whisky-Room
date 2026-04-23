const test = require('node:test');
const assert = require('node:assert/strict');

const {
  classifyOnlineMatchError,
  extractLookupResponseText,
  sanitizeOnlineMatchHeaders,
} = require('../.test-dist/onlineMatch.js');

test('extractLookupResponseText prefers top-level output_text', () => {
  const text = extractLookupResponseText({
    output_text: '{"bottleName":"Lot 40"}',
    output: [],
  });

  assert.equal(text, '{"bottleName":"Lot 40"}');
});

test('extractLookupResponseText falls back to message content text', () => {
  const text = extractLookupResponseText({
    output: [
      {
        type: 'message',
        content: [{ type: 'output_text', text: '{"bottleName":"Lot 40 Rye"}' }],
      },
    ],
  });

  assert.equal(text, '{"bottleName":"Lot 40 Rye"}');
});

test('sanitizeOnlineMatchHeaders redacts authorization values', () => {
  const headers = sanitizeOnlineMatchHeaders({
    'Content-Type': 'application/json',
    Authorization: 'Bearer sk-test-secret',
  });

  assert.equal(headers['Content-Type'], 'application/json');
  assert.match(headers.Authorization, /^Bearer \[redacted:/);
});

test('classifyOnlineMatchError maps status and network cases to user-facing messages', () => {
  assert.equal(
    classifyOnlineMatchError(new Error('Lookup failed: 401'), { status: 401 }).userMessage,
    'API key missing or invalid'
  );
  assert.equal(
    classifyOnlineMatchError(new Error('Lookup failed: 429'), { status: 429 }).userMessage,
    'Rate limit exceeded'
  );
  assert.equal(
    classifyOnlineMatchError(new Error('Network request failed')).userMessage,
    'Network error'
  );
  assert.equal(
    classifyOnlineMatchError(new Error('Unexpected JSON payload')).userMessage,
    'Invalid response format'
  );
});
