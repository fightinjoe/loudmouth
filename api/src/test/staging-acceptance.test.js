'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FakeFirestore } = require('./fake-firestore');
const { BODY_LIMITS } = require('../protection/body');
const { parseRouteInput, buildWorkPlan } = require('../protection/policy');
const { createLedger, evidenceAccepted, DEFAULT_CONTROL } = require('../protection/ledger');
const acceptance = require('../../scripts/staging-acceptance');

const PROJECT = 'demo-acceptance-staging';
const GATEWAY = 'https://translation-api-gateway-test.uc.gateway.dev';
const CLOUD_RUN = 'https://translation-api-test.a.run.app';
const ORIGIN = 'https://demo-acceptance-staging.web.app';
const APP_ID = '1:123456:web:approved';
const WRONG_APP_ID = '1:123456:web:wrongapp';
const ROUTE_WEIGHTS = { '/context': 10, '/phrasebook-title': 2, '/phrasebook': 10, '/phrase-breakdown': 5, '/phrasebook-image': 8 };

test('the fixed requests and the largest bodies are field-valid and fit their route limits', () => {
  for (const [route, body] of Object.entries(acceptance.REQUESTS)) {
    assert.equal(parseRouteInput(route, body).error, undefined, route);
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= BODY_LIMITS[route], route);
  }
  const bodies = acceptance.largestBodies();
  assert.equal(bodies.length, 16);
  for (const { route, label, body } of bodies) {
    assert.equal(parseRouteInput(route, body).error, undefined, `${route} ${label}`);
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= BODY_LIMITS[route], `${route} ${label}`);
  }
});

test('the plan counts every paid request of a run and of the window', () => {
  const run = acceptance.plan(acceptance.PHASES);
  // Routes 5, kill switch 1, two bursts of 4, quota 150, disconnect 1.
  assert.equal(run.totals.requests, 165);
  assert.equal(run.totals.providerCalls, 166);
  assert.ok(run.totals.expectedUsd > 0.04 && run.totals.expectedUsd < 0.045, String(run.totals.expectedUsd));
  const titleReserve = buildWorkPlan('/phrasebook-title', acceptance.REQUESTS['/phrasebook-title'], { pricing: { valid: true, pricingVersion: 'test' } }).reserveMicros / 1e6;
  assert.ok(run.totals.reserveUsd > 158 * titleReserve && run.totals.reserveUsd < 15, String(run.totals.reserveUsd));
  const window = acceptance.plan([...acceptance.PHASES, ...acceptance.WINDOW_PHASES], { hours: 7 });
  assert.equal(window.totals.requests, 165 + 7 + 3);
  assert.deepEqual(acceptance.plan(['preflight', 'rejections', 'bodies', 'hostile', 'late-commit', 'stale', 'logs']).totals.requests, 0);
});

test('percentiles use the nearest rank', () => {
  assert.deepEqual(acceptance.stats([5, 1, 4, 2, 3]), { count: 5, p50: 3, p95: 5, max: 5 });
  assert.deepEqual(acceptance.stats(Array.from({ length: 100 }, (_, i) => i + 1)), { count: 100, p50: 50, p95: 95, max: 100 });
  assert.deepEqual(acceptance.stats([]), { count: 0, p50: null, p95: null, max: null });
});

test('log analysis reports latency, slow decisions and admissions without a settlement', () => {
  const entry = jsonPayload => ({ jsonPayload });
  const analysis = acceptance.analyzeLogs([
    entry({ event: 'ledger_outcome', outcome: 'accepted', reservationId: 'a', durationMs: 120 }),
    entry({ event: 'ledger_outcome', outcome: 'accepted', reservationId: 'b', durationMs: 6000 }),
    entry({ event: 'ledger_outcome', outcome: 'rejected', code: 'GLOBAL_CAPACITY', durationMs: 80 }),
    entry({ event: 'ledger_outcome', outcome: 'rejected', code: 'ADMISSION_UNAVAILABLE', reservationId: 'c', durationMs: 4500 }),
    entry({ event: 'admission_outcome', outcome: 'accepted', durationMs: 200 }),
    entry({ event: 'reservation_outcome', outcome: 'settled', reservationId: 'a' }),
    entry({ event: 'reservation_outcome', outcome: 'abandoned', admission: 'prevented', reservationId: 'c' }),
    { textPayload: 'not structured' },
  ]);
  assert.deepEqual(analysis.decision, { count: 4, p50: 120, p95: 6000, max: 6000 });
  assert.equal(analysis.slowDecisions, 1);
  assert.deepEqual(analysis.unsettled, ['b']);
  assert.deepEqual(analysis.outcomes, { settled: 1 });
  assert.equal(analysis.admissionUnavailable, 1);
});

test('a burst passes only with bounded admission and fast, safe refusals', () => {
  const ok = { status: 200, ms: 1500 };
  const refusal = { status: 429, code: 'CALLER_CONCURRENCY', retryAfter: '30', ms: 300 };
  const failures = results => acceptance.evaluateBurst(results, { slots: 4 }).filter(([, passed]) => !passed).map(([name]) => name);
  assert.deepEqual(failures([...Array(4).fill(ok), ...Array(16).fill(refusal)]), []);
  assert.match(failures([...Array(5).fill(ok), ...Array(15).fill(refusal)])[0], /at most 4/);
  assert.match(failures([ok, ...Array(19).fill({ ...refusal, ms: 6000 })])[0], /within 5 s/);
  assert.match(failures([ok, ...Array(19).fill({ status: 500, code: 'INTERNAL', ms: 100 })])[0], /at most 4/);
  assert.match(failures([ok, ...Array(19).fill({ ...refusal, retryAfter: null })])[0], /safe 429 or 503/);
  assert.match(failures([ok, { status: 0, error: 'closed', ms: 10 }, ...Array(18).fill(refusal)])[0], /got an answer/);
});

test('the window spans 00:00 UTC with time for the first run and the checks after it', () => {
  const start = Date.parse('2026-12-02T20:00:00Z');
  const schedule = acceptance.windowSchedule(start, 7);
  assert.equal(new Date(schedule.midnight).toISOString(), '2026-12-03T00:00:00.000Z');
  const at = phase => schedule.tasks.filter(task => task.phases.includes(phase)).map(task => new Date(task.at).toISOString());
  assert.deepEqual(at('quota'), ['2026-12-02T20:00:00.000Z']);
  assert.deepEqual(at('midnight'), ['2026-12-02T23:57:00.000Z']);
  assert.deepEqual(at('expired'), ['2026-12-02T21:15:00.000Z']);
  assert.deepEqual(at('refresh'), ['2026-12-02T21:00:00.000Z', '2026-12-02T22:00:00.000Z', '2026-12-02T23:00:00.000Z', '2026-12-03T01:00:00.000Z', '2026-12-03T02:00:00.000Z']);
  assert.deepEqual(at('logs'), ['2026-12-03T03:00:00.000Z']);
  assert.throws(() => acceptance.windowSchedule(Date.parse('2026-12-02T23:30:00Z'), 7), /45 minutes before/);
  assert.throws(() => acceptance.windowSchedule(Date.parse('2026-12-02T16:00:00Z'), 8), /30 minutes after/);
  assert.throws(() => acceptance.windowSchedule(start, 5), /6 to 8 hours/);
});

test('the results file never receives a token', () => {
  const written = [];
  const recorder = acceptance.createRecorder({ file: 'results.json', meta: { deployedCommit: 'abc' }, out: () => {}, write: (file, text) => written.push(text) });
  recorder.secret('eyJhbGciOiJSUzI1NiJ9.secret-token');
  const phase = recorder.phase('routes');
  recorder.check(phase, 'A route works', true, 'HTTP 200');
  recorder.save();
  assert.equal(written.length, 1);
  recorder.check(phase, 'A leaking check', false, 'token eyJhbGciOiJSUzI1NiJ9.secret-token');
  assert.throws(() => recorder.save(), /credential/);
  assert.equal(written.length, 1);
});

test('arguments select known phases and commands only', () => {
  assert.deepEqual(acceptance.parseArguments(['run', '--phase', 'routes,logs', '--yes']).phases, ['routes', 'logs']);
  assert.equal(acceptance.parseArguments(['window']).hours, 7);
  assert.equal(acceptance.parseArguments(['run']).phases, acceptance.PHASES);
  assert.throws(() => acceptance.parseArguments(['run', '--phase', 'routes,everything']), /Unknown phase/);
  assert.throws(() => acceptance.parseArguments(['deploy']), /Usage/);
  assert.throws(() => acceptance.parseArguments(['run', '--hours', '7']), /Unsupported/);
  assert.throws(() => acceptance.parseArguments(['confirm-alert']), /--notes/);
  assert.deepEqual(Object.keys(acceptance.PHASE_DESCRIPTIONS), [...acceptance.PHASES, ...acceptance.WINDOW_PHASES]);
});

test('the drill evidence passes the ledger evidence rule', () => {
  assert.equal(evidenceAccepted(acceptance.DRILL_EVIDENCE), true);
});

test('the script refuses any environment but staging before it sends anything', async () => {
  await assert.rejects(acceptance.main(['run', '--yes'], { PROTECTION_ENV: 'production', GCP_PROJECT_ID: 'daw-loudmouth-production' }, () => {}), /never runs against production/);
});

test('the wrong-project settings come from another project only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-'));
  const file = path.join(dir, '.env.production');
  fs.writeFileSync(file, 'GCP_PROJECT_ID=daw-loudmouth-production\nVITE_FIREBASE_API_KEY="prod-key"\nWEB_URL=https://daw-loudmouth-production.web.app\n');
  assert.deepEqual(acceptance.foreignFirebase(file, 'daw-loudmouth-staging'), { apiKey: 'prod-key', webUrl: 'https://daw-loudmouth-production.web.app', projectId: 'daw-loudmouth-production' });
  assert.equal(acceptance.foreignFirebase(file, 'daw-loudmouth-production'), null);
  assert.equal(acceptance.foreignFirebase(path.join(dir, 'missing'), 'daw-loudmouth-staging'), null);
});

// A ledger on the in-memory Firestore, enabled, for the late-commit drill.
async function enabledLedger() {
  const db = new FakeFirestore();
  const pricing = () => ({ valid: true, pricingVersion: 'test', expiresAt: Date.now() + 86400000 });
  const ledger = createLedger({ db, projectId: PROJECT, pricing, logger: () => {} });
  await ledger.init();
  await ledger.resume();
  const workPlan = { weight: 2, reserveMicros: 50000, maxAttempts: 1, deadlineMs: 30000, pricingVersion: 'test', backendLimits: {} };
  return { db, pricing, workPlan };
}

test('the late-commit drill sees the abandon marker refuse a delayed commit and holds nothing', async () => {
  const { db, pricing, workPlan } = await enabledLedger();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const result = await acceptance.lateCommitDrill({ db, projectId: PROJECT, pricing, workPlan, sleep, delayMs: 120, timeouts: { transactionTimeoutMs: 40, abandonTimeoutMs: 1000 } }, 'prevented');
  assert.equal(result.admission, 'ADMISSION_UNAVAILABLE');
  assert.equal(result.abandon, 'prevented');
  assert.equal(result.lateCommit, 'refused');
  assert.equal(result.reservationStatus, 'abandoned');
  assert.deepEqual([result.closed, result.held, result.callerWeight], [true, false, 0]);
});

test('the late-commit race closes the reservation whichever transaction lands first', async () => {
  for (const delay of [5, 30]) {
    const { db, pricing, workPlan } = await enabledLedger();
    db.hooks.beforeCommit = () => new Promise(resolve => setTimeout(resolve, delay));
    const result = await acceptance.lateCommitDrill({ db, projectId: PROJECT, pricing, workPlan, sleep: async () => {} }, 'race');
    await db.idle();
    assert.equal(result.admission, 'ADMISSION_UNAVAILABLE');
    assert.deepEqual([result.closed, result.held, result.callerWeight], [true, false, 0], JSON.stringify(result));
  }
});

// A simulated protected staging: the JWT gateway, the router's body, origin and App Check rules,
// and admission with the pilot limits. Options break one rule each.
function stagingSimulation({ forwardUserinfo = false, admitWrongApp = false } = {}) {
  const state = { paused: false, dailyMicros: 0, global: 0, callers: new Map(), signups: 0 };
  const header = (init, name) => Object.entries(init.headers || {}).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  const json = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(url);
    if (target.host === 'identitytoolkit.googleapis.com') {
      state.signups += 1;
      const project = target.searchParams.get('key') === 'staging-key' ? 'staging' : 'foreign';
      return json(200, { idToken: `id-${project}-${state.signups}`, refreshToken: `refresh-${project}-${state.signups}`, localId: `uid-${state.signups}`, expiresIn: '3600' });
    }
    if (target.host === 'securetoken.googleapis.com') return json(200, { id_token: `id-staging-r${++state.signups}`, refresh_token: 'refresh-r', expires_in: '3600' });
    if (target.host === 'content-firebaseappcheck.googleapis.com') {
      const approved = target.pathname.includes(APP_ID);
      return json(200, { token: `${approved ? 'app-approved' : 'app-wrong'}-${++state.signups}-xxxxxxxx`, ttl: '3600s' });
    }
    if (url.startsWith(CLOUD_RUN)) return new Response(null, { status: 403 });
    const route = target.pathname;
    const origin = header(init, 'Origin');
    if (init.method === 'OPTIONS') {
      return origin === ORIGIN ? new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': origin } }) : json(403, { code: 'ORIGIN_FORBIDDEN' });
    }
    const caller = /^Bearer (id-staging-\S+)$/.exec(header(init, 'Authorization') || '')?.[1];
    if (!caller) return json(401, { message: 'Jwt is missing' });
    if (origin && origin !== ORIGIN) return json(403, { code: 'ORIGIN_FORBIDDEN' });
    const cors = origin ? { 'Access-Control-Allow-Origin': origin } : {};
    const fail = (status, code, extra = {}) => json(status, { error: 'refused', code }, { ...cors, ...extra });
    if (header(init, 'Content-Encoding')) return fail(415, 'UNSUPPORTED_MEDIA_TYPE');
    if (!/^application\/json(\s*;\s*charset=utf-?8)?$/i.test(header(init, 'Content-Type') || '')) return fail(415, 'UNSUPPORTED_MEDIA_TYPE');
    const bytes = Buffer.from(await new Response(init.body).arrayBuffer());
    if (bytes.length > BODY_LIMITS[route]) return fail(413, 'PAYLOAD_TOO_LARGE');
    let body;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return fail(400, 'INVALID_REQUEST'); }
    if (forwardUserinfo && header(init, 'X-Apigateway-Api-Userinfo')) return fail(401, 'AUTH_REQUIRED');
    const app = header(init, 'X-Firebase-AppCheck') || '';
    if (!(app.startsWith('app-approved-') || (admitWrongApp && app.startsWith('app-wrong-')))) return fail(403, 'APP_VERIFICATION_FAILED');
    if (parseRouteInput(route, body).error) return fail(400, 'INVALID_REQUEST');
    if (state.paused) return fail(503, 'GENERATION_PAUSED', { 'Retry-After': '30' });
    const record = state.callers.get(caller) || { weight: 0, active: 0 };
    state.callers.set(caller, record);
    if (record.weight + ROUTE_WEIGHTS[route] > DEFAULT_CONTROL.callerDailyWeight) {
      const day = new Date(); day.setUTCHours(24, 0, 0, 0);
      return fail(429, 'CALLER_QUOTA', { 'Retry-After': String(Math.ceil((day - Date.now()) / 1000)) });
    }
    if (record.active >= DEFAULT_CONTROL.callerConcurrency) return fail(429, 'CALLER_CONCURRENCY', { 'Retry-After': '30' });
    if (state.global >= DEFAULT_CONTROL.globalConcurrency) return fail(503, 'GLOBAL_CAPACITY', { 'Retry-After': '30' });
    record.weight += ROUTE_WEIGHTS[route];
    record.active += 1;
    state.global += 1;
    await new Promise(resolve => setTimeout(resolve, 5));
    record.active -= 1;
    state.global -= 1;
    state.dailyMicros += 100;
    return json(200, { usage: { costUsd: 0.0001 } }, cors);
  };
  const admin = async ([command]) => {
    if (command === 'pause' || command === 'resume') {
      state.paused = command === 'pause';
      return { ok: true, result: { enabled: !state.paused, ...DEFAULT_CONTROL, activeReservationIds: undefined } };
    }
    if (command === 'status') {
      return { ok: true, result: { enabled: !state.paused, dailyReservedMicros: 0, dailySettledMicros: state.dailyMicros, monthlyReservedMicros: 0,
        monthlySettledMicros: state.dailyMicros, activeReservations: 0, uncertainReservations: 0, staleReservations: 0, reservations: [] } };
    }
    return { ok: false, result: null, code: 'UNSUPPORTED' };
  };
  return { fetch: fetchImpl, admin, state };
}

function simulatedContext(simulation, foreignEnvFile = null) {
  const lines = [];
  const recorder = acceptance.createRecorder({ file: 'results.json', meta: { deployedCommit: 'abc', startedAt: new Date().toISOString() }, out: line => lines.push(line), write: () => {} });
  const env = { GCP_PROJECT_ID: PROJECT, VITE_FIREBASE_API_KEY: 'staging-key', WEB_URL: ORIGIN };
  const options = { ...acceptance.parseArguments(['run']), foreignEnvFile, disconnectMs: 20, logDelayMs: 0 };
  const ctx = acceptance.createContext({ env, options, live: { gatewayUrl: GATEWAY, cloudRunUrl: CLOUD_RUN }, appId: APP_ID, wrongAppId: WRONG_APP_ID, origin: ORIGIN, recorder, out: () => {} });
  Object.assign(ctx, { fetch: simulation.fetch, admin: simulation.admin, sleep: async () => {}, debugToken: async account => `debug-${account}-token` });
  return { ctx, recorder, lines };
}
const checks = recorder => recorder.state.phases.flatMap(phase => phase.checks.map(check => ({ phase: phase.name, ...check })));

test('against a protected staging every phase that needs no ledger or logs passes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-'));
  const foreign = path.join(dir, '.env.production');
  fs.writeFileSync(foreign, 'GCP_PROJECT_ID=demo-acceptance-production\nVITE_FIREBASE_API_KEY=prod-key\nWEB_URL=https://demo-acceptance-production.web.app\n');
  const simulation = stagingSimulation();
  const { ctx, recorder } = simulatedContext(simulation, foreign);
  for (const phase of ['preflight', 'rejections', 'bodies', 'hostile', 'routes', 'kill-switch', 'burst', 'quota']) await acceptance.runPhase(ctx, phase);
  const all = checks(recorder);
  assert.deepEqual(all.filter(check => check.ok !== true).map(check => `${check.phase}: ${check.name} (${check.detail})`), []);
  assert.ok(all.length > 60, String(all.length));
  assert.ok(all.some(check => /from demo-acceptance-production is refused/.test(check.name)));
  // Paid work: 5 routes, 1 after resume, up to 4 per burst, then the 150 quota requests.
  assert.ok(recorder.state.paid.length >= 158 && recorder.state.paid.length <= 164, String(recorder.state.paid.length));
  assert.equal(recorder.state.paid.filter(entry => entry.phase === 'quota').length, 150);
  assert.deepEqual(recorder.state.paid.filter(entry => ['rejections', 'bodies', 'hostile'].includes(entry.phase)), []);
  assert.equal(JSON.stringify(recorder.state).includes('id-staging-'), false);
});

test('a gateway that forwards the client user-info header fails its check', async () => {
  const { ctx, recorder } = simulatedContext(stagingSimulation({ forwardUserinfo: true }));
  await acceptance.runPhase(ctx, 'rejections');
  const failed = checks(recorder).filter(check => check.ok === false).map(check => check.name);
  assert.deepEqual(failed, ['A forged gateway user-info header sent through the gateway does not reach the API']);
});

test('an API that admits another app of the project fails, and the paid work it allowed is caught', async () => {
  const { ctx, recorder } = simulatedContext(stagingSimulation({ admitWrongApp: true }));
  await acceptance.runPhase(ctx, 'rejections');
  const failed = checks(recorder).filter(check => check.ok === false).map(check => check.name);
  assert.deepEqual(failed, ['POST with an App Check token of an unapproved app in this project is refused', 'The refused requests reserved and spent nothing']);
  assert.ok(checks(recorder).some(check => check.ok === null && /another project/.test(check.name)));
});

test('a race the reserve wins is settled at once, so the drill never leaves a slot held', async () => {
  const { db, pricing, workPlan } = await enabledLedger();
  const result = await acceptance.lateCommitDrill({ db, projectId: PROJECT, pricing, workPlan, sleep: async () => {} }, 'race');
  assert.equal(result.admission, 'admitted');
  assert.equal(result.held, false);
  assert.equal(result.closed, false);
});

// Operator commands on an in-memory ledger whose clock the test moves.
function operatorLedger() {
  const db = new FakeFirestore();
  const clock = { now: Date.parse('2026-12-02T20:00:00Z') };
  const pricing = () => ({ valid: true, pricingVersion: 'test', expiresAt: clock.now + 86400000 });
  const ledger = createLedger({ db, projectId: PROJECT, pricing, clock: () => clock.now, logger: () => {} });
  const { parseArguments } = require('../../scripts/protection-admin');
  const admin = async args => {
    const { command, options } = parseArguments(args);
    try {
      let result;
      if (command === 'status') result = await ledger.status({ details: true });
      else if (command === 'reconcile') result = await ledger.reconcile({ reservationId: options['--reservation'], terminalEvidence: options['--terminal-evidence'], knownCostMicros: options['--known-cost-micros'] === undefined ? undefined : Number(options['--known-cost-micros']) });
      else if (command === 'clear-overshoot') result = await ledger.clearOvershoot({ evidence: options['--evidence'] });
      else result = await ledger[command]();
      return { ok: true, result };
    } catch (error) {
      return { ok: false, result: null, code: error.code };
    }
  };
  return { db, clock, pricing, ledger, admin };
}

test('the stale drill is refused within the lease, reported stale after it and closed at zero cost', async () => {
  const operator = operatorLedger();
  await operator.ledger.init();
  await operator.ledger.resume();
  const { ctx, recorder } = simulatedContext(stagingSimulation());
  Object.assign(ctx, { db: () => operator.db, admin: operator.admin, pricing: operator.pricing, now: () => operator.clock.now, sleep: async ms => { operator.clock.now += ms; } });
  await acceptance.runPhase(ctx, 'stale');
  const all = checks(recorder);
  assert.deepEqual(all.filter(check => check.ok !== true).map(check => `${check.name} (${check.detail})`), []);
  assert.equal(all.length, 7);
  const status = await operator.ledger.status({ details: true });
  assert.deepEqual([status.activeReservations, status.staleReservations, status.uncertainReservations, status.dailySettledMicros], [0, 0, 0, 0]);
  assert.ok(recorder.state.notes.some(note => /Stale uncertain capacity/.test(note)));
});

test('the logs phase records latency and fails on an admission without a settlement', async () => {
  const { ctx, recorder } = simulatedContext(stagingSimulation());
  const entry = jsonPayload => ({ jsonPayload });
  ctx.readLogs = async ({ project, since }) => {
    assert.equal(project, PROJECT);
    assert.ok(since);
    return [entry({ event: 'ledger_outcome', outcome: 'accepted', reservationId: 'a', durationMs: 90 }), entry({ event: 'ledger_outcome', outcome: 'accepted', reservationId: 'b', durationMs: 110 }),
      entry({ event: 'reservation_outcome', outcome: 'settled', reservationId: 'a' })];
  };
  await acceptance.runPhase(ctx, 'logs');
  assert.deepEqual(checks(recorder).filter(check => !check.ok).map(check => check.name), ['Every admitted reservation was settled']);
  assert.deepEqual(recorder.state.latency.decision, { count: 2, p50: 90, p95: 110, max: 110 });
  assert.match(acceptance.summarize(recorder.state).note, /p50 90 ms, p95 110 ms/);
});

test('the disconnect phase aborts the request during work', async () => {
  const simulation = stagingSimulation();
  const { ctx, recorder } = simulatedContext(simulation);
  ctx.fetch = (url, init) => (url.startsWith(GATEWAY) && url.endsWith('/context')
    ? new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
    : simulation.fetch(url, init));
  await acceptance.runPhase(ctx, 'disconnect');
  assert.deepEqual(checks(recorder).map(check => check.ok), [true]);
  assert.deepEqual(recorder.state.paid.map(entry => [entry.phase, entry.status]), [['disconnect', 0]]);
});
