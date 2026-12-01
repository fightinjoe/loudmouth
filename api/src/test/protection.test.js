const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { createTranslate } = require('../index');
const { gatewayClaims, loadProtectionConfig, verifyIdentity } = require('../protection/identity');
const config = { mode: 'staging', projectId: 'demo-api-protection', appIds: ['1:123:web:abc'], origins: ['https://example.test'] };
const claims = overrides => Buffer.from(JSON.stringify({ sub: 'caller', iss: `https://securetoken.google.com/${config.projectId}`, aud: config.projectId, exp: Date.now() / 1000 + 3600, ...overrides })).toString('base64url');
// The router reads the body from the request stream; `body` is sent as JSON unless it is a string or Buffer.
function request({ body = { seed: 'ordering vegan food' }, ...overrides } = {}) {
  const bytes = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  return Object.assign(Readable.from([Buffer.from(bytes)]), { method: 'POST', path: '/phrasebook-title', headers: { 'content-type': 'application/json', 'x-apigateway-api-userinfo': claims(), 'x-firebase-appcheck': 'app-token' }, ...overrides });
}
function response() {
  return Object.assign(new EventEmitter(), { headers: {}, statusCode: 200, setHeader(k,v) { this.headers[k] = v; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; this.headersSent = true; this.writableEnded = true; return this; }, send(body) { return this.json(body); } });
}
function fixture(options = {}) {
  const events = [];
  const ledger = { async reserve({workPlan}) { events.push('reserve'); return { reservationId: 'reservation', ...workPlan, createdAt: Date.now() }; }, async settle(value) { events.push('settle'); ledger.settlement = value; } };
  const provider = async () => { events.push('provider'); return { text: '{"title":"Vegan Dinner"}', model: 'gemini-3.5-flash-lite', usage: { inputTokens: 10, outputTokens: 10 } }; };
  provider.maxOutputTokens = 256;
  const translate = createTranslate({ config, ledger, registry: { 'gemini-3.5-flash-lite': provider }, buildWorkPlan: () => ({ weight: 2, reserveMicros: 100000, maxAttempts: 1, deadlineMs: 2000, pricingVersion: 'test' }), verifyIdentity: (req,cfg) => verifyIdentity(req,cfg,{verifyAppCheck: async () => ({ appId: config.appIds[0] })}), log() {}, ...options });
  return { translate, events, ledger };
}
test('gateway claims reject missing, forged project, expired and oversized evidence', () => {
  for (const value of ['', '!', claims({ aud: 'another-project' }), claims({ iss: 'wrong' }), claims({ sub: '' }), claims({ exp: 1 }), 'a'.repeat(16385)]) assert.throws(() => gatewayClaims(value, config.projectId), { code: 'AUTH_REQUIRED' });
  assert.equal(gatewayClaims(claims(), config.projectId).sub, 'caller');
});
test('production cannot select development verification or emulator configuration', () => {
  const env = { PROTECTION_ENV: 'development', GCP_PROJECT_ID: config.projectId, FIREBASE_PROJECT_ID: config.projectId, APP_CHECK_APP_IDS: config.appIds[0], CORS_ALLOWED_ORIGINS: 'http://localhost:8080', K_SERVICE: 'service' };
  assert.throws(() => loadProtectionConfig(env), { code: 'ADMISSION_UNAVAILABLE' });
  assert.throws(() => loadProtectionConfig({ ...env, PROTECTION_ENV: 'production', FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' }), { code: 'ADMISSION_UNAVAILABLE' });
});
test('missing identity and wrong app evidence cannot reserve or call a provider', async () => {
  for (const wrongApp of [false,true]) {
    const { translate, events } = fixture({ verifyIdentity: (req,cfg) => verifyIdentity(req,cfg,{verifyAppCheck: async () => ({appId: '1:123:web:wrong'})}) });
    const req = request();
    if (!wrongApp) delete req.headers['x-apigateway-api-userinfo'];
    const res = response(); await translate(req,res);
    assert.equal(res.statusCode, wrongApp ? 403 : 401); assert.deepEqual(events, []);
  }
});
test('verification infrastructure failure is unavailable, not invalid evidence or fail-open', async () => {
  await assert.rejects(verifyIdentity(request(), config, {verifyAppCheck: async () => { throw Object.assign(new Error('private details'), {code:'app-check/internal-error'}); }}), {status:503,code:'ADMISSION_UNAVAILABLE'});
});
test('valid work reserves before provider execution and settles before the response is sent', async () => {
  const { translate, events, ledger } = fixture(); const res = recordingResponse(events); await translate(request(),res);
  assert.equal(res.statusCode,200); assert.deepEqual(events,['reserve','provider','settle','respond']);
  assert.equal(ledger.settlement.reservationId,'reservation');
  assert.equal(res.body.title,'Vegan Dinner');
});
// Cloud Run allocates CPU only while the request is open, so settlement must finish first.
function recordingResponse(events) {
  const res = response();
  const json = res.json;
  res.json = function (body) { events.push('respond'); return json.call(this, body); };
  return res;
}
test('a slow settlement delays the response until it is recorded', async () => {
  const { translate, events, ledger } = fixture();
  ledger.settle = async () => { await new Promise(resolve => setTimeout(resolve, 30)); events.push('settle'); };
  const res = recordingResponse(events); await translate(request(),res);
  assert.deepEqual(events,['reserve','provider','settle','respond']);
});
test('a failed settlement still sends the result and logs the reservation ID', async () => {
  const logs = [];
  const { translate, events, ledger } = fixture({ log: entry => logs.push(entry) });
  ledger.settle = async () => { events.push('settle'); throw new Error('ledger outage'); };
  const res = recordingResponse(events); await translate(request(),res);
  assert.equal(res.statusCode,200); assert.equal(res.body.title,'Vegan Dinner');
  assert.deepEqual(events,['reserve','provider','settle','respond']);
  assert.deepEqual(logs.find(entry => entry.outcome === 'settlement_failed'),
    { event: 'reservation_outcome', route: '/phrasebook-title', outcome: 'settlement_failed', status: 'uncertain', reservationId: 'reservation' });
});
test('a provider failure after admission also settles before its error response', async () => {
  const events = [];
  const provider = async () => { events.push('provider'); throw Object.assign(new Error('upstream'), { status: 503 }); };
  provider.maxOutputTokens = 256;
  const { translate, ledger } = fixture({ registry: { 'gemini-3.5-flash-lite': provider } });
  ledger.reserve = async ({ workPlan }) => { events.push('reserve'); return { reservationId: 'reservation', ...workPlan, createdAt: Date.now() }; };
  ledger.settle = async () => { events.push('settle'); };
  const res = recordingResponse(events); await translate(request(),res);
  assert.ok(res.statusCode >= 500);
  assert.deepEqual(events,['reserve','provider','settle','respond']);
});
test('on the real HTTP server the result is written only after settlement', async () => {
  // The API's own server (`server.js`) on a short-lived loopback port.
  const http = require('node:http');
  const { createServer } = require('../server');
  const { translate, events, ledger } = fixture();
  const server = createServer((req, res) => translate(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    let received = false;
    ledger.settle = async () => { events.push(`settle:${received ? 'after' : 'before'}`); };
    const body = JSON.stringify({ seed: 'ordering vegan food' });
    const result = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/phrasebook-title', method: 'POST',
        headers: { ...request().headers, 'content-length': Buffer.byteLength(body) } }, res => {
        const chunks = [];
        res.on('data', chunk => { received = true; chunks.push(chunk); });
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
      });
      req.on('error', reject);
      req.end(body);
    });
    assert.deepEqual(events, ['reserve', 'provider', 'settle:before']);
    assert.equal(result.status, 200);
    assert.match(result.text, /"title":"Vegan Dinner"/);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});
test('a rejected admission responds without settling', async () => {
  const { translate, events, ledger } = fixture();
  ledger.reserve = async () => { events.push('reserve'); throw Object.assign(new Error('paused'), { status: 503, code: 'GENERATION_PAUSED' }); };
  const res = recordingResponse(events); await translate(request(),res);
  assert.equal(res.statusCode,503); assert.equal(res.body.code,'GENERATION_PAUSED');
  assert.deepEqual(events,['reserve','respond']);
});
test('invalid parsed input consumes no allowance', async () => {
  const {translate,events}=fixture(); const res=response(); await translate(request({body:{}}),res);
  assert.equal(res.statusCode,400); assert.deepEqual(events,[]);
});
test('App Check key-fetch errors wrapped as invalid-argument remain service outages', async () => {
  await assert.rejects(verifyIdentity(request(), config, { verifyAppCheck: async () => {
    throw Object.assign(new Error('key fetch failed'), { code: 'app-check/invalid-argument', cause: { code: 'key-fetch-error' } });
  } }), { status: 503, code: 'ADMISSION_UNAVAILABLE' });
});
test('preflight is unauthenticated but does not authorize a subsequent POST', async () => {
  const {translate,events}=fixture(); const headers={origin:'https://example.test','content-type':'application/json'};
  const preflight=response(); await translate(request({method:'OPTIONS',headers}),preflight); assert.equal(preflight.statusCode,204);
  const post=response(); await translate(request({headers}),post); assert.equal(post.statusCode,401); assert.deepEqual(events,[]);
});
test('unapproved origins, oversized bytes, unsupported encodings and array bodies reject before work', async () => {
  const headers = request().headers;
  for (const [override,status] of [[{headers:{origin:'https://evil.test'}},403],[{body:JSON.stringify({seed:'a'.repeat(2048)})},413],[{headers:{...headers,'content-encoding':'gzip'}},415],[{body:[]},400]]) {
    const {translate,events}=fixture(); const res=response(); await translate(request(override),res); assert.equal(res.statusCode,status); assert.deepEqual(events,[]);
  }
});
test('quota retry guidance is preserved without exposing internal exception messages', async () => {
  const {translate,events}=fixture({ledger:{async reserve(){throw Object.assign(new Error('secret contents'),{status:429,code:'CALLER_QUOTA',retryAfterSeconds:60});}}});
  const res=response(); await translate(request(),res); assert.equal(res.statusCode,429); assert.equal(res.headers['Retry-After'],'60'); assert.equal(res.body.code,'CALLER_QUOTA'); assert.equal(JSON.stringify(res.body).includes('secret'),false); assert.deepEqual(events,[]);
});
