const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { createTranslate } = require('../index');
const { createServer, start } = require('../server');
const { BODY_LIMITS, readJsonBody } = require('../protection/body');
const { parseRouteInput } = require('../protection/policy');

const config = { mode: 'staging', projectId: 'demo-body-limit', appIds: ['1:123:web:abc'], origins: ['https://example.test'] };
const origin = 'https://example.test';

// Records every step past the body checks: identity, ledger and provider.
function fixture() {
  const events = [];
  const provider = async () => { events.push('provider'); return { text: '{"title":"Vegan Dinner"}', model: 'gemini-3.5-flash-lite', usage: { inputTokens: 10, outputTokens: 10 } }; };
  provider.maxOutputTokens = 256;
  const ledger = { async reserve({ workPlan }) { events.push('reserve'); return { reservationId: 'reservation', ...workPlan, createdAt: Date.now() }; }, async settle() { events.push('settle'); } };
  const translate = createTranslate({ config, ledger, registry: { 'gemini-3.5-flash-lite': provider },
    buildWorkPlan: () => ({ weight: 2, reserveMicros: 100000, maxAttempts: 1, deadlineMs: 2000, pricingVersion: 'test' }),
    verifyIdentity: async () => { events.push('identity'); return { uid: 'caller', platform: 'web' }; }, log() {} });
  return { translate, events };
}
function request(path, bytes, headers = {}, stream = Readable.from([Buffer.from(bytes)])) {
  return Object.assign(stream, { method: 'POST', path, headers: { origin, 'content-type': 'application/json', ...headers } });
}
function response() {
  return Object.assign(new EventEmitter(), { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; this.headersSent = true; this.writableEnded = true; return this; }, send(body) { return this.json(body); } });
}
async function call(req) {
  const { translate, events } = fixture();
  const res = response();
  await translate(req, res);
  return { res, events };
}

// The largest body each bounded route's field checks accept, written with one character repeated.
function largestValid(path, char) {
  const text = n => char.repeat(n);
  const answers = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [text(199) + i, text(500)]));
  return {
    '/phrasebook-title': { seed: text(200) },
    '/context': { seed: text(200), language: 'ja', ability: 'conversational' },
    '/topics': { seed: text(200), language: 'ja', ability: 'conversational', answers, draftTopics: Array.from({ length: 6 }, () => ({ label: text(120), checked: true })) },
    '/phrasebook': { seed: text(200), language: 'ja', ability: 'conversational', answers, checklist: Array.from({ length: 6 }, () => text(120)) },
    '/phrasebook-image': { stamps: Array.from({ length: 8 }, (_, i) => ({ subject: text(120), size: 'medium', ...(i < 2 ? { accent: text(60) } : {}) })) },
  }[path];
}

test('every bounded route accepts its largest field-valid body, even with every character escaped', () => {
  for (const path of ['/phrasebook-title', '/context', '/topics', '/phrasebook', '/phrasebook-image']) {
    for (const char of ['語', '\u0001']) {
      const body = largestValid(path, char);
      assert.equal(parseRouteInput(path, body).error, undefined, `${path} fixture is field-valid`);
      assert.ok(Buffer.byteLength(JSON.stringify(body)) <= BODY_LIMITS[path], `${path} with ${JSON.stringify(char)} fits`);
    }
  }
});

test('a body at the route limit reaches identity, and one byte more is 413 before identity, ledger or provider', async () => {
  for (const [path, limit] of Object.entries(BODY_LIMITS)) {
    const fill = size => JSON.stringify({ pad: 'a'.repeat(size - 10) });
    assert.equal(fill(limit).length, limit);
    const atLimit = await call(request(path, fill(limit)));
    assert.equal(atLimit.events[0], 'identity', path);
    const over = await call(request(path, fill(limit + 1)));
    assert.equal(over.res.statusCode, 413, path);
    assert.deepEqual(over.res.body, { error: 'Request body is too large.', code: 'PAYLOAD_TOO_LARGE' });
    assert.deepEqual(over.events, [], path);
  }
});

test('malformed, empty, primitive and invalid UTF-8 bodies get the controlled 400 with CORS', async () => {
  for (const bytes of ['{"seed":', '', '"text"', '[]', Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d])]) {
    const { res, events } = await call(request('/phrasebook-title', bytes));
    assert.equal(res.statusCode, 400, String(bytes));
    assert.equal(res.body.code, 'INVALID_REQUEST');
    assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
    assert.deepEqual(events, []);
  }
});

test('encoding, type, charset and declared-length rejections read no body byte', async () => {
  for (const [headers, status] of [
    [{ 'content-encoding': 'gzip' }, 415], [{ 'content-encoding': 'br' }, 415],
    [{ 'content-type': 'text/plain' }, 415], [{ 'content-type': 'application/json; charset=latin1' }, 415],
    [{ 'content-length': String(BODY_LIMITS['/phrasebook'] + 1) }, 413], [{ 'content-length': '2000000000' }, 413],
  ]) {
    let read = false;
    const stream = new Readable({ read() { read = true; this.push(null); } });
    const { res, events } = await call(request('/phrasebook', '', headers, stream));
    assert.equal(res.statusCode, status, JSON.stringify(headers));
    assert.equal(read, false, JSON.stringify(headers));
    assert.deepEqual(events, []);
  }
  const quoted = await call(request('/phrasebook-title', '{"seed":"x"}', { 'content-type': 'application/json; charset="UTF-8"' }));
  assert.equal(quoted.events[0], 'identity');
});

test('reading stops at the route limit when no length is declared', async () => {
  let pulled = 0;
  const stream = new Readable({ highWaterMark: 1024, read() { pulled += 1; this.push(Buffer.alloc(1024, 0x20)); } });
  const { res, events } = await call(request('/context', '', {}, stream));
  assert.equal(res.statusCode, 413);
  assert.ok(pulled <= BODY_LIMITS['/context'] / 1024 + 2, `pulled ${pulled} KiB`);
  assert.deepEqual(events, []);
});

test('a body that fails while it arrives causes no work', async () => {
  const stream = new Readable({ read() { this.destroy(new Error('connection reset')); } });
  const { res, events } = await call(request('/phrasebook-title', '', {}, stream));
  assert.equal(res.statusCode, 400);
  assert.deepEqual(events, []);
});

test('a stalled body times out with 408 REQUEST_TIMEOUT', async () => {
  const stream = new Readable({ read() {} });
  const req = request('/phrasebook-title', '', {}, stream);
  await assert.rejects(
    readJsonBody(req, BODY_LIMITS['/phrasebook-title'], 25),
    error => error.status === 408 && error.code === 'REQUEST_TIMEOUT',
  );
});

// Real sockets on the loopback interface, through the production entry point.
async function withServer(run) {
  const { translate, events } = fixture();
  const server = createServer(translate);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(server.address().port, events);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
function send(port, { method = 'POST', path = '/phrasebook-title', headers = {}, body, hold = false }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { origin, 'content-type': 'application/json', ...headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => { resolve({ status: res.statusCode, headers: res.headers, text }); req.destroy(); });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    else req.flushHeaders();
    if (!hold) req.end();
  });
}

test('over a socket the entry point serves the router contract', async () => {
  await withServer(async (port, events) => {
    const ok = await send(port, { body: JSON.stringify({ seed: 'ordering vegan food' }) });
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.text).title, 'Vegan Dinner');
    assert.equal(ok.headers['access-control-allow-origin'], origin);
    assert.deepEqual(events, ['identity', 'reserve', 'provider', 'settle']);
    const preflight = await send(port, { method: 'OPTIONS' });
    assert.deepEqual([preflight.status, preflight.text], [204, '']);
    const unknown = await send(port, { path: '/unknown?x=1', body: '{}' });
    assert.deepEqual([unknown.status, JSON.parse(unknown.text).code], [404, 'NOT_FOUND']);
  });
});

test('the deployed start path listens on the given port and answers through the router', async () => {
  const { translate } = fixture();
  const server = start(translate, 0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const reply = await send(server.address().port, { body: '{' });
    assert.deepEqual([reply.status, JSON.parse(reply.text).code], [400, 'INVALID_REQUEST']);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('one-argument wrappers of json and send, as in the development capture, keep the JSON type', async () => {
  const { translate } = fixture();
  const seen = [];
  const server = createServer((req, res) => {
    for (const method of ['json', 'send']) {
      const original = res[method];
      res[method] = function (body) { seen.push(method); return original.call(this, body); };
    }
    return translate(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const reply = await send(server.address().port, { body: '{' });
    assert.match(reply.headers['content-type'], /^application\/json/);
    assert.deepEqual(seen, ['json']);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('over a socket malformed JSON and compressed bodies get JSON errors, not framework HTML', async () => {
  await withServer(async (port, events) => {
    const malformed = await send(port, { body: '{"seed":' });
    assert.equal(malformed.status, 400);
    assert.match(malformed.headers['content-type'], /^application\/json/);
    assert.equal(JSON.parse(malformed.text).code, 'INVALID_REQUEST');
    assert.equal(malformed.headers['access-control-allow-origin'], origin);
    const bomb = zlib.gzipSync(JSON.stringify({ seed: 'a'.repeat(10 * 1024 * 1024) }));
    const gzip = await send(port, { headers: { 'content-encoding': 'gzip' }, body: bomb });
    assert.deepEqual([gzip.status, JSON.parse(gzip.text).code], [415, 'UNSUPPORTED_MEDIA_TYPE']);
    assert.deepEqual(events, []);
  });
});

test('over a socket an oversize body is refused before the client finishes sending it', async () => {
  await withServer(async (port, events) => {
    // Declared length: answered at once, with no body byte sent.
    const declared = await send(port, { headers: { 'content-length': String(10 * 1024 * 1024) }, hold: true });
    assert.equal(declared.status, 413);
    assert.equal(declared.headers.connection, 'close');
    // Chunked: answered after the limit, although the client never ends the body.
    const chunked = await send(port, { headers: { 'transfer-encoding': 'chunked' }, body: 'x'.repeat(BODY_LIMITS['/phrasebook-title'] + 1), hold: true });
    assert.deepEqual([chunked.status, JSON.parse(chunked.text).code], [413, 'PAYLOAD_TOO_LARGE']);
    assert.equal(chunked.headers.connection, 'close');
    assert.deepEqual(events, []);
  });
});
