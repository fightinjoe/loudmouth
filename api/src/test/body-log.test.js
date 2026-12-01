'use strict';

// A rejected request body must not reach the logs, and nothing but our own code may write to them.
// A canary in each rejected body is checked against everything the server prints.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createTranslate } = require('../index');
const { createServer } = require('../server');

const CANARY = 'CANARY-b91e';
const config = { mode: 'staging', projectId: 'demo-body-log', appIds: ['1:123:web:abc'], origins: ['https://example.test'] };

function send(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/phrasebook-title', method: 'POST',
      headers: { origin: 'https://example.test', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers } }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('rejected request bodies never appear in the logs', async t => {
  const lines = [];
  for (const method of ['log', 'warn', 'error']) t.mock.method(console, method, (...args) => lines.push(args.map(String).join(' ')));
  for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', chunk => { lines.push(String(chunk)); return true; });
  const calls = [];
  const translate = createTranslate({ config,
    ledger: { async reserve() { calls.push('reserve'); throw new Error('unexpected'); }, async settle() { calls.push('settle'); } },
    verifyIdentity: async () => { calls.push('identity'); return { uid: 'caller', platform: 'web' }; } });
  const server = createServer((req, res) => translate(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const statuses = [];
  try {
    statuses.push(await send(port, `{"seed": "${CANARY}`)); // malformed JSON
    statuses.push(await send(port, `"${CANARY}"`)); // a JSON string, not an object
    statuses.push(await send(port, JSON.stringify({ seed: CANARY.repeat(2000) }))); // over the route limit
    statuses.push(await send(port, JSON.stringify({ seed: CANARY }), { 'content-type': 'application/json; charset=latin1' }));
    statuses.push(await send(port, JSON.stringify({ seed: CANARY }), { 'content-encoding': 'gzip' }));
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    for (const method of ['log', 'warn', 'error']) console[method].mock.restore();
    for (const stream of [process.stdout, process.stderr]) stream.write.mock.restore();
  }
  assert.deepEqual(statuses, [400, 400, 413, 415, 415]);
  assert.deepEqual(calls, [], 'a rejected body causes no ledger or provider work');
  for (const line of lines) assert.ok(!line.includes(CANARY), `a log line carries the request body: ${line.slice(0, 120)}`);
});
