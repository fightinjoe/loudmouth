#!/usr/bin/env node
'use strict';
// Scripted acceptance of the protected staging API: every route with real tokens, the rejection
// cases, body limits through the gateway, the kill switch, 20 simultaneous requests, the caller
// quota, two ledger drills, a client disconnect, and admission latency and concurrency from the logs.
// `window` adds hourly token refreshes, expired tokens and the checks around 00:00 UTC.
// The procedure is docs/api/deployment.md#staging-acceptance-run.
//
// Usage (from api/): scripts/deploy-env.sh staging node scripts/staging-acceptance.js COMMAND
//   plan [--hours N]                 paid requests and cost of a run; sends nothing
//   run [--phase A,B] [options]      the acceptance phases, about 30 minutes
//   window [--hours N] [options]     run, then refreshes, expired tokens and 00:00 UTC (6 to 8 hours)
//   report [--file PATH]             summary of a results file
//   confirm-alert --notes TEXT [--file PATH]   records that the owner received the forced alert
// Options: --yes (no typed confirmation), --leave-enabled (do not pause at the end),
//   --foreign-env-file PATH (default api/.env.production).
//
// Tokens: anonymous Firebase ID tokens from Identity Toolkit and App Check tokens exchanged from
// debug tokens kept in the macOS Keychain (service hatchphrase-staging-acceptance, accounts
// approved-app and wrong-app). Tokens stay in memory; the results file holds none.
const { execFileSync, spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createRequire } = require('node:module');
const { httpChecks, ROUTES } = require('./verify-deployment');
const { BODY_LIMITS } = require('../src/protection/body');
const { DEFAULT_CONTROL, LEASE_MS, createLedger } = require('../src/protection/ledger');
// The disconnect phase aborts a one-topic /phrasebook this long after sending it: admission takes
// under 1 s and English generation alone takes several seconds, so the abort falls during provider
// work. The logs phase checks that from the admission and settlement times.
const DISCONNECT_MS = 5000;
const { parseRouteInput, buildWorkPlan, getPricingStatus } = require('../src/protection/policy');

const KEYCHAIN_SERVICE = 'hatchphrase-staging-acceptance';
const RESULTS_DIR = path.join(__dirname, '..', 'tmp', 'acceptance');
const DECISION_LIMIT_MS = 5000;
const BURST_SIZE = 20;
const HOSTILE_SIZE = 40;
const UNAPPROVED_ORIGIN = 'https://unapproved-origin.invalid';
const PHASES = ['preflight', 'rejections', 'bodies', 'hostile', 'routes', 'kill-switch', 'burst', 'quota', 'late-commit', 'stale', 'disconnect', 'logs'];
const WINDOW_PHASES = ['refresh', 'expired', 'midnight'];
const PHASE_DESCRIPTIONS = {
  preflight: 'verify-deployment.js HTTP checks; an approved preflight, then a POST without a session (401)',
  rejections: 'missing, malformed, forged and wrong-project ID tokens (401); missing, malformed, forged and wrong-app App Check tokens and an unapproved origin (403); a forged user-info header through the gateway; Firebase tokens straight to Cloud Run; nothing reserved',
  bodies: 'malformed, empty, invalid UTF-8, gzip, Latin-1, non-JSON and streamed oversize bodies, each route at its limit and 1 byte over, the largest field-valid body per route and language; CORS on each answer',
  hostile: `${HOSTILE_SIZE} simultaneous oversize streamed bodies; then read the revision memory in Cloud Run metrics`,
  routes: 'every route with real tokens',
  'kill-switch': 'pause, a refused request (503 GENERATION_PAUSED), resume, an admitted request',
  burst: `${BURST_SIZE} simultaneous requests from 1 caller, then from ${BURST_SIZE} callers: safe refusals within 5 s; the logs phase checks how many ran at once`,
  quota: 'one caller until 429 CALLER_QUOTA, after exactly callerDailyWeight / 2 title requests',
  'late-commit': 'a reserve on the real ledger that outlives its timer, delayed and racing: the late commit fails, nothing stays held',
  stale: 'a reservation with no request, as after a crash: reconcile refused in the lease; after it the slot is free and the next admission settles the full reserve as an estimate (fires the forced alert); reconcile replaces the estimate with 0; clear-overshoot refuses',
  disconnect: `the client aborts a one-topic /phrasebook ${DISCONNECT_MS / 1000} s in, during provider work; nothing stays open`,
  logs: 'p50 and p95 ledger decision time, decisions within 5 s, every admission settled, no settlement, abandon or expiry failure; at most the caller and global limits admitted at once (from admission and settlement times); the disconnected request admitted before the abort and settled after it',
  refresh: 'window: new ID and App Check tokens, then an admitted request',
  expired: 'window: the first ID token (401) and App Check token (403) after they expire',
  midnight: 'window: a /phrasebook request across 00:00 UTC, the daily total restarted, the quota caller and a new caller admitted',
};
// Evidence for the drills' operator commands: the drill reservations never start provider work.
const DRILL_EVIDENCE = 'staging acceptance drill reservation, created without provider work by design';

const SEED = 'Ordering coffee at a cafe in Madrid';
const REQUESTS = Object.freeze({
  '/context': { seed: SEED, language: 'es', ability: 'basics' },
  '/topics': { seed: SEED, language: 'es', ability: 'basics', answers: { 'Where are you going?': 'A small neighborhood cafe' }, draftTopics: [{ label: 'Ordering a coffee at the counter', checked: true }] },
  '/phrasebook-title': { seed: SEED },
  '/phrasebook': { seed: SEED, language: 'es', ability: 'basics', answers: {}, checklist: ['Ordering a coffee at the counter'] },
  '/phrase-breakdown': { schemaVersion: 2, source: { snapshot: { lang: 'es', text: 'Un café con leche, por favor.', translation: 'A coffee with milk, please.' } } },
  '/phrasebook-image': { stamps: [
    { subject: 'a cup of coffee on a saucer', size: 'large' },
    { subject: 'a coffee pot', size: 'large' },
    { subject: 'a churro', size: 'medium' },
    { subject: 'a sugar cube', size: 'small' },
    { subject: 'a croissant', size: 'medium' },
    { subject: 'an espresso machine', size: 'large' },
    { subject: 'an orange', size: 'small', accent: 'the leaf' },
    { subject: 'a cafe chair', size: 'medium' },
  ] },
});
// Measured per request in production on 2026-11-13 (docs/todo/busy-beetle/business-model.md#cost-to-serve);
// /phrasebook is one Spanish topic; /phrasebook-image is one stamp sheet, measured on 2026-12-08
// (docs/evals/results/2026-12-08-stamp-sheet-models.md). Provider calls are the normal path: one topic is
// generation plus translation.
const MEASURED_COST_USD = { '/context': 0.0018, '/topics': 0.0005, '/phrasebook-title': 0.0001, '/phrasebook': 0.0032, '/phrase-breakdown': 0.0042, '/phrasebook-image': 0.0337 };
const PROVIDER_CALLS = { '/context': 1, '/topics': 1, '/phrasebook-title': 1, '/phrasebook': 2, '/phrase-breakdown': 1, '/phrasebook-image': 1 };
// One character per supported language, and a control character that JSON writes as a 6-byte escape.
const LANGUAGE_CHARACTERS = { es: 'ñ', cs: 'ř', uk: 'ж', ja: '語', zh: '中' };
// Refusals that end a request before provider work; each must carry Retry-After.
const SAFE_REFUSALS = new Set(['429 CALLER_CONCURRENCY', '429 CALLER_QUOTA', '503 GLOBAL_CAPACITY', '503 GLOBAL_BUDGET', '503 GENERATION_PAUSED', '503 ADMISSION_UNAVAILABLE']);

class AcceptanceError extends Error {}

const iso = ms => new Date(ms).toISOString();
const hash = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
const nextMidnight = ms => { const day = new Date(ms); day.setUTCHours(24, 0, 0, 0); return day.getTime(); };

// The largest body each bounded route's field checks accept, written with one character repeated.
function largestValid(route, char, language = 'ja') {
  const text = n => char.repeat(n);
  const answers = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [text(199) + i, text(500)]));
  return {
    '/phrasebook-title': { seed: text(200) },
    '/context': { seed: text(200), language, ability: 'conversational' },
    '/topics': { seed: text(200), language, ability: 'conversational', answers, draftTopics: Array.from({ length: 6 }, () => ({ label: text(120), checked: true })) },
    '/phrasebook': { seed: text(200), language, ability: 'conversational', answers, checklist: Array.from({ length: 6 }, () => text(120)) },
    '/phrasebook-image': { stamps: Array.from({ length: 8 }, (_, i) => ({ subject: text(120), size: 'medium', ...(i < 2 ? { accent: text(60) } : {}) })) },
  }[route];
}
function largestBodies() {
  const bodies = [];
  for (const route of ['/phrasebook-title', '/phrasebook-image']) {
    for (const char of ['語', '\u0001']) bodies.push({ route, label: char === '\u0001' ? 'escaped' : 'CJK', body: largestValid(route, char) });
  }
  for (const route of ['/context', '/topics', '/phrasebook']) {
    for (const [language, char] of Object.entries(LANGUAGE_CHARACTERS)) bodies.push({ route, label: language, body: largestValid(route, char, language) });
    bodies.push({ route, label: 'escaped', body: largestValid(route, '\u0001') });
  }
  return bodies;
}

// ---------------------------------------------------------------------------------------------
// Plan and cost

function paidRequests(phases, { hours = 0, limits = DEFAULT_CONTROL } = {}) {
  const quota = Math.floor(limits.callerDailyWeight / 2);
  const slots = Math.min(limits.callerConcurrency, limits.globalConcurrency);
  const rows = {
    routes: ROUTES.map(route => [route, 1]),
    'kill-switch': [['/phrasebook-title', 1]],
    burst: [['/phrasebook-title', 2 * slots]],
    quota: [['/phrasebook-title', quota]],
    stale: [['/phrasebook-title', 1]],
    disconnect: [['/phrasebook', 1]],
    refresh: [['/phrasebook-title', Math.max(1, Math.floor(hours))]],
    midnight: [['/phrasebook', 1], ['/phrasebook-title', 2]],
  };
  return phases.flatMap(phase => (rows[phase] || []).map(([route, requests]) => ({ phase, route, requests })));
}

function plan(phases, { hours = 0, limits = DEFAULT_CONTROL, imageReserveMicros = Number(process.env.IMAGE_RESERVE_MICROS) || 42500 } = {}) {
  const pricing = { valid: true, pricingVersion: 'plan' };
  const reserve = route => buildWorkPlan(route, parseRouteInput(route, REQUESTS[route]).value, { pricing, imageReserveMicros }).reserveMicros / 1e6;
  const rows = paidRequests(phases, { hours, limits }).map(row => ({ ...row,
    providerCalls: row.requests * PROVIDER_CALLS[row.route],
    expectedUsd: row.requests * MEASURED_COST_USD[row.route],
    reserveUsd: row.requests * reserve(row.route) }));
  const sum = key => rows.reduce((total, row) => total + row[key], 0);
  // At most globalConcurrency requests hold a reserve at one time.
  const peakUsd = Math.max(0, ...rows.map(row => (row.reserveUsd / row.requests) * Math.min(row.requests, limits.globalConcurrency)));
  return { rows, totals: { requests: sum('requests'), providerCalls: sum('providerCalls'), expectedUsd: sum('expectedUsd'), reserveUsd: sum('reserveUsd'), peakUsd } };
}

function printPlan(out, phases, options) {
  const { rows, totals } = plan(phases, options);
  out('Phases, in run order:');
  for (const phase of phases) out(`  ${phase.padEnd(12)} ${PHASE_DESCRIPTIONS[phase]}`);
  out('Paid requests (phases without a row make none):');
  for (const row of rows) out(`  ${row.phase.padEnd(12)} ${row.route.padEnd(18)} ${String(row.requests).padStart(4)} requests ${String(row.providerCalls).padStart(4)} provider calls  about $${row.expectedUsd.toFixed(4)}  reserve up to $${row.reserveUsd.toFixed(4)}`);
  out(`  Total: ${totals.requests} requests, about ${totals.providerCalls} provider calls, about $${totals.expectedUsd.toFixed(3)} expected (2026-11-13 measured costs).`);
  out(`  Bound: the admission reserves total $${totals.reserveUsd.toFixed(2)} (api/src/pricing.js worst case per request); at most $${totals.peakUsd.toFixed(2)} is reserved at one time.`);
  return totals;
}

// ---------------------------------------------------------------------------------------------
// Results

function createRecorder({ file, meta, out = console.log, write = (target, text) => { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text, { mode: 0o600 }); } }) {
  const secrets = new Set();
  const state = { ...meta, phases: [], paid: [], latency: null, alert: null, notes: [] };
  return {
    state, file,
    secret(value) { if (typeof value === 'string' && value.length >= 8) secrets.add(value); },
    phase(name) { const phase = { name, startedAt: iso(Date.now()), finishedAt: null, checks: [] }; state.phases.push(phase); return phase; },
    check(phase, name, ok, detail = '') {
      phase.checks.push({ name, ok, detail });
      out(`${ok === null ? 'SKIP' : ok ? 'PASS' : 'FAIL'}  [${phase.name}] ${name}${detail ? ` (${detail})` : ''}`);
    },
    note(text) { state.notes.push(text); out(`NOTE  ${text}`); },
    save() {
      const text = `${JSON.stringify(state, null, 2)}\n`;
      // Tokens live in memory only: refuse to write a results file that contains one.
      for (const secret of secrets) if (text.includes(secret)) throw new AcceptanceError('Refusing to write a credential to the results file');
      write(file, text);
    },
  };
}

function summarize(state) {
  const checks = state.phases.flatMap(phase => phase.checks.map(check => ({ ...check, phase: phase.name })));
  const passed = checks.filter(check => check.ok === true).length;
  const failed = checks.filter(check => check.ok === false);
  const skipped = checks.filter(check => check.ok === null).length;
  const known = state.paid.filter(entry => typeof entry.costUsd === 'number');
  const costUsd = known.reduce((total, entry) => total + entry.costUsd, 0);
  const latency = state.latency?.decision;
  const note = [`Scripted staging acceptance at ${String(state.deployedCommit).slice(0, 12)} (${path.basename(state.file || '')}):`,
    `${passed} checks passed, ${failed.length} failed, ${skipped} skipped;`,
    `${state.paid.length} admitted requests, $${costUsd.toFixed(4)} reported${state.paid.length > known.length ? ` (${state.paid.length - known.length} without a cost)` : ''};`,
    latency?.count ? `ledger decision p50 ${latency.p50} ms, p95 ${latency.p95} ms.` : 'no latency read from the logs.'].join(' ');
  return { passed, failed, skipped, admitted: state.paid.length, costUsd, note };
}

function printSummary(out, state) {
  const summary = summarize(state);
  out('');
  for (const check of summary.failed) out(`FAILED  [${check.phase}] ${check.name}${check.detail ? ` (${check.detail})` : ''}`);
  if (state.latency) {
    const { decision, admission } = state.latency;
    out(`Ledger decision: ${decision.count} decisions, p50 ${decision.p50} ms, p95 ${decision.p95} ms, max ${decision.max} ms. Accepted admission: p50 ${admission.p50} ms, p95 ${admission.p95} ms.`);
  }
  out(state.alert ? `Forced alert: confirmed ${state.alert.confirmedAt} (${state.alert.notes}).` : 'Forced alert: not confirmed yet (confirm-alert --notes "…").');
  out(summary.note);
  return summary;
}

// ---------------------------------------------------------------------------------------------
// Statistics and logs

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const rank = p => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
  return sorted.length ? { count: sorted.length, p50: rank(0.5), p95: rank(0.95), max: sorted[sorted.length - 1] } : { count: 0, p50: null, p95: null, max: null };
}

// Admission latency and settlement completeness from the router's and ledger's log events.
function analyzeLogs(entries, { decisionLimitMs = DECISION_LIMIT_MS } = {}) {
  const events = entries.map(entry => entry?.jsonPayload).filter(payload => payload && typeof payload.event === 'string');
  const decisions = events.filter(event => event.event === 'ledger_outcome' && Number.isFinite(event.durationMs));
  const admitted = new Set(decisions.filter(event => event.outcome === 'accepted' && event.reservationId).map(event => event.reservationId));
  const finished = new Map();
  for (const event of events) if (event.event === 'reservation_outcome' && event.reservationId) finished.set(event.reservationId, event.outcome);
  const outcomes = {};
  for (const id of admitted) if (finished.has(id)) outcomes[finished.get(id)] = (outcomes[finished.get(id)] || 0) + 1;
  const count = predicate => events.filter(predicate).length;
  return {
    decision: stats(decisions.map(event => event.durationMs)),
    admission: stats(events.filter(event => event.event === 'admission_outcome' && event.outcome === 'accepted').map(event => event.durationMs)),
    slowDecisions: decisions.filter(event => event.durationMs > decisionLimitMs).length,
    admitted: admitted.size,
    outcomes,
    unsettled: [...admitted].filter(id => !finished.has(id)),
    settlementFailed: count(event => event.event === 'reservation_outcome' && event.outcome === 'settlement_failed'),
    abandonFailed: count(event => event.event === 'reservation_outcome' && event.outcome === 'abandon_failed'),
    expireFailed: count(event => event.event === 'reservation_outcome' && event.outcome === 'expire_failed'),
    estimated: count(event => event.event === 'reservation_outcome' && event.estimated === true),
    admissionUnavailable: count(event => event.event === 'ledger_outcome' && event.code === 'ADMISSION_UNAVAILABLE'),
  };
}

// When a log event happened: the ledger's own clock (`at`), else the log entry time.
const eventTime = entry => (Number.isFinite(entry?.jsonPayload?.at) ? entry.jsonPayload.at : Date.parse(entry?.timestamp));

// One interval per admitted reservation, from its accepted decision to its first settlement event.
// A reservation with no settlement in the logs is open until `until`.
function admittedIntervals(entries, until = Infinity) {
  const starts = new Map();
  const ends = new Map();
  for (const entry of entries) {
    const event = entry?.jsonPayload;
    if (!event?.reservationId) continue;
    const at = eventTime(entry);
    if (!Number.isFinite(at)) continue;
    if (event.event === 'ledger_outcome' && event.outcome === 'accepted') starts.set(event.reservationId, { at, route: event.route });
    else if (event.event === 'reservation_outcome' && !ends.has(event.reservationId)) ends.set(event.reservationId, { at, outcome: event.outcome, estimated: event.estimated === true });
  }
  return [...starts].map(([reservationId, start]) => ({ reservationId, route: start.route, start: start.at,
    end: ends.get(reservationId)?.at ?? until, settlement: ends.get(reservationId) ?? null }));
}

// The most reservations admitted at the same time within [since, until]. A release and an admission at
// the same millisecond count as one after the other, as the ledger serializes them.
function maxConcurrent(intervals, { since = -Infinity, until = Infinity } = {}) {
  const points = [];
  for (const { start, end } of intervals) {
    if (end < since || start > until) continue;
    points.push([Math.max(start, since), 1], [Math.min(end, until), -1]);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let running = 0;
  let max = 0;
  for (const [, delta] of points) { running += delta; max = Math.max(max, running); }
  return max;
}

function readLogs({ project, since, until }) {
  const filter = ['resource.type="cloud_run_revision"', 'resource.labels.service_name="translation-api"',
    'jsonPayload.event=("ledger_outcome" OR "admission_outcome" OR "reservation_outcome")',
    `timestamp>="${since}"`, `timestamp<="${until}"`].join(' AND ');
  const text = execFileSync('gcloud', ['logging', 'read', filter, `--project=${project}`, '--format=json', '--limit=20000', '--order=asc'],
    { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(text || '[]');
}

// ---------------------------------------------------------------------------------------------
// Burst evaluation

const admittedResult = result => result.status === 200 || (result.status >= 500 && result.status !== 503) || (result.status === 503 && result.code === 'PROVIDER_BUSY');

// How many ran at once is not visible to the client: requests arrive over a few seconds and each can
// finish in under one, so more than the limit can be admitted one after another. The logs phase
// measures it from the admission and settlement times (`maxConcurrent`).
function evaluateBurst(results, { decisionLimitMs = DECISION_LIMIT_MS } = {}) {
  const admitted = results.filter(admittedResult);
  const unanswered = results.filter(result => result.status === 0);
  const refused = results.filter(result => result.status !== 0 && !admittedResult(result));
  const unsafe = refused.filter(result => !SAFE_REFUSALS.has(`${result.status} ${result.code}`) || !result.retryAfter);
  const slow = refused.filter(result => result.ms > decisionLimitMs);
  const codes = {};
  for (const result of results) codes[`${result.status} ${result.code || ''}`.trim()] = (codes[`${result.status} ${result.code || ''}`.trim()] || 0) + 1;
  const breakdown = Object.entries(codes).map(([code, n]) => `${n} × ${code}`).join(', ');
  const slowest = Math.max(0, ...refused.map(result => result.ms));
  return [
    [`All ${results.length} requests got an answer`, unanswered.length === 0, breakdown],
    ['At least 1 request was admitted', admitted.length >= 1, `${admitted.length} admitted one after another`],
    ['Every refusal is a safe 429 or 503 with Retry-After', unsafe.length === 0, unsafe.length ? `unsafe: ${unsafe.map(result => `${result.status} ${result.code}`).join(', ')}` : `${refused.length} refused`],
    [`Every refusal arrived within ${decisionLimitMs / 1000} s`, slow.length === 0, `slowest refusal ${slowest} ms`],
  ];
}

// ---------------------------------------------------------------------------------------------
// Window schedule

function windowSchedule(startMs, hours) {
  if (!(hours >= 6 && hours <= 8)) throw new AcceptanceError('The window lasts 6 to 8 hours (--hours).');
  const end = startMs + hours * 3600000;
  const midnight = nextMidnight(startMs);
  if (midnight - startMs < 45 * 60000) throw new AcceptanceError('Start the window at least 45 minutes before 00:00 UTC, so the first run ends before it.');
  if (end - midnight < 30 * 60000) throw new AcceptanceError('The window must end at least 30 minutes after 00:00 UTC; add hours or start earlier.');
  const tasks = [{ at: startMs, phases: PHASES.filter(phase => phase !== 'logs') }];
  for (let hour = 1; startMs + hour * 3600000 < end - 10 * 60000; hour += 1) {
    const at = startMs + hour * 3600000;
    if (Math.abs(at - midnight) > 10 * 60000) tasks.push({ at, phases: ['refresh'] });
  }
  tasks.push({ at: startMs + 75 * 60000, phases: ['expired'] });
  tasks.push({ at: midnight - 3 * 60000, phases: ['midnight'] });
  tasks.push({ at: end, phases: ['logs'] });
  return { start: startMs, end, midnight, tasks: tasks.sort((a, b) => a.at - b.at) };
}

// ---------------------------------------------------------------------------------------------
// Tokens

async function googleJson(ctx, url, init, what) {
  let response;
  try {
    response = await ctx.fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
  } catch {
    throw new AcceptanceError(`${what} failed: no response`);
  }
  const text = await response.text();
  if (!response.ok) {
    let reason = '';
    try { reason = JSON.parse(text).error?.message || ''; } catch { /* Not JSON. */ }
    // Google error reasons are fixed upper-case codes; anything else could echo input.
    throw new AcceptanceError(`${what} failed: HTTP ${response.status}${/^[A-Z_]+( : [A-Za-z ]+)?$/.test(reason) ? ` ${reason}` : ''}`);
  }
  return JSON.parse(text);
}

async function signUp(ctx, firebase, label) {
  const data = await googleJson(ctx, `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(firebase.apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: `${firebase.webUrl}/` }, body: JSON.stringify({ returnSecureToken: true }) },
    `Anonymous sign-in for ${label}`);
  if (typeof data.idToken !== 'string' || typeof data.refreshToken !== 'string') throw new AcceptanceError(`Anonymous sign-in for ${label} returned no token`);
  ctx.recorder.secret(data.idToken);
  ctx.recorder.secret(data.refreshToken);
  const issuedAt = ctx.now();
  const expiresAt = issuedAt + (Number(data.expiresIn) || 3600) * 1000;
  return { label, firebase, idToken: data.idToken, refreshToken: data.refreshToken, uid: hash(data.localId), issuedAt, expiresAt, first: { idToken: data.idToken, expiresAt } };
}

async function refreshIdentity(ctx, identity) {
  const data = await googleJson(ctx, `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(identity.firebase.apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: `${identity.firebase.webUrl}/` },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: identity.refreshToken }).toString() },
    `ID token refresh for ${identity.label}`);
  if (typeof data.id_token !== 'string') throw new AcceptanceError(`ID token refresh for ${identity.label} returned no token`);
  ctx.recorder.secret(data.id_token);
  ctx.recorder.secret(data.refresh_token);
  identity.idToken = data.id_token;
  identity.refreshToken = data.refresh_token || identity.refreshToken;
  identity.issuedAt = ctx.now();
  identity.expiresAt = identity.issuedAt + (Number(data.expires_in) || 3600) * 1000;
  return identity;
}

// The App Check exchange the web SDK's debug provider makes (content-firebaseappcheck, exchangeDebugToken).
async function exchangeDebugToken(ctx, appId, account) {
  const debugToken = await ctx.debugToken(account);
  ctx.recorder.secret(debugToken);
  const data = await googleJson(ctx, `https://content-firebaseappcheck.googleapis.com/v1/projects/${ctx.projectId}/apps/${appId}:exchangeDebugToken?key=${encodeURIComponent(ctx.firebase.apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: `${ctx.firebase.webUrl}/` }, body: JSON.stringify({ debug_token: debugToken }) },
    `App Check exchange for ${account}`);
  if (typeof data.token !== 'string') throw new AcceptanceError(`App Check exchange for ${account} returned no token`);
  ctx.recorder.secret(data.token);
  const issuedAt = ctx.now();
  return { token: data.token, issuedAt, expiresAt: issuedAt + (parseFloat(data.ttl) || 3600) * 1000 };
}

async function identity(ctx, label) {
  if (!ctx.identities.has(label)) ctx.identities.set(label, await signUp(ctx, ctx.firebase, label));
  return ctx.identities.get(label);
}

async function appCheck(ctx, { fresh = false } = {}) {
  if (fresh || !ctx.app || ctx.app.expiresAt - ctx.now() < 10 * 60000) {
    ctx.app = await exchangeDebugToken(ctx, ctx.appId, 'approved-app');
    ctx.firstApp ??= ctx.app;
  }
  return ctx.app.token;
}

function readKeychain(account) {
  try {
    return execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new AcceptanceError(`No debug token in the Keychain for ${account}: add it with security add-generic-password -s ${KEYCHAIN_SERVICE} -a ${account} -w (docs/api/deployment.md#staging-acceptance-run)`);
  }
}

function readEnvFile(file) {
  const values = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

// The public Firebase registration of another project, for a wrong-project ID token. It needs only
// the web API key and makes one anonymous sign-in there; nothing is sent to that project's API.
function foreignFirebase(file, stagingProject) {
  if (!file || !fs.existsSync(file)) return null;
  const values = readEnvFile(file);
  if (!values.VITE_FIREBASE_API_KEY || !values.GCP_PROJECT_ID || !values.WEB_URL || values.GCP_PROJECT_ID === stagingProject) return null;
  return { apiKey: values.VITE_FIREBASE_API_KEY, webUrl: values.WEB_URL, projectId: values.GCP_PROJECT_ID };
}

function forgedJwt(header, claims) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode(header)}.${encode(claims)}.${Buffer.from('staging-acceptance-forged-signature').toString('base64url')}`;
}
function forgedIdToken(projectId, now) {
  const seconds = Math.floor(now / 1000);
  return forgedJwt({ alg: 'RS256', kid: 'staging-acceptance-forged', typ: 'JWT' }, { iss: `https://securetoken.google.com/${projectId}`, aud: projectId,
    sub: 'staging-acceptance-forged', user_id: 'staging-acceptance-forged', iat: seconds, auth_time: seconds, exp: seconds + 3600, firebase: { sign_in_provider: 'anonymous' } });
}
function forgedAppCheckToken(projectId, appId, now) {
  const seconds = Math.floor(now / 1000);
  const number = appId.split(':')[1];
  return forgedJwt({ alg: 'RS256', kid: 'staging-acceptance-forged', typ: 'JWT' }, { iss: `https://firebaseappcheck.googleapis.com/${number}`,
    aud: [`projects/${number}`, `projects/${projectId}`], sub: appId, iat: seconds, exp: seconds + 3600 });
}
// Claims the gateway would forward, but expired: the API refuses them if they ever reach it.
function forgedUserinfo(projectId, now) {
  return Buffer.from(JSON.stringify({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, sub: 'staging-acceptance-forged',
    exp: Math.floor(now / 1000) - 3600 })).toString('base64url');
}

// ---------------------------------------------------------------------------------------------
// HTTP

function oversizeStream(total, chunk = 4096) {
  let sent = 0;
  return new ReadableStream({ pull(controller) {
    if (sent >= total) return controller.close();
    const size = Math.min(chunk, total - sent);
    sent += size;
    controller.enqueue(new Uint8Array(size).fill(0x20));
  } });
}
function filled(bytes) {
  const text = JSON.stringify({ pad: 'a'.repeat(bytes - 10) });
  if (Buffer.byteLength(text) !== bytes) throw new Error('Filler size mismatch');
  return text;
}

async function send(ctx, route, { body = REQUESTS[route], raw, idToken, appCheck: appToken, origin = ctx.origin, headers = {}, method = 'POST', signal, url, phase, timeoutMs = 300000 } = {}) {
  const requestHeaders = {
    ...(origin ? { Origin: origin } : {}),
    ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    ...(appToken ? { 'X-Firebase-AppCheck': appToken } : {}),
    ...headers,
  };
  const payload = method === 'POST' ? (raw ?? JSON.stringify(body)) : undefined;
  const started = Date.now();
  let result;
  try {
    const response = await ctx.fetch(url || ctx.gatewayUrl + route, { method, headers: requestHeaders, body: payload, redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      ...(payload instanceof ReadableStream ? { duplex: 'half' } : {}) });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* Not JSON. */ }
    result = { status: response.status, code: typeof json?.code === 'string' ? json.code : null, retryAfter: response.headers.get('retry-after'),
      allowOrigin: response.headers.get('access-control-allow-origin'), costUsd: typeof json?.usage?.costUsd === 'number' ? json.usage.costUsd : null,
      artwork: json?.artwork, ms: Date.now() - started };
  } catch (error) {
    result = { status: 0, code: null, error: ['AbortError', 'TimeoutError'].includes(error?.name) ? 'aborted' : 'closed', ms: Date.now() - started };
  }
  if (phase && admittedResult(result)) ctx.recorder.state.paid.push({ phase: phase.name, route, status: result.status, costUsd: result.costUsd, at: iso(Date.now()) });
  return result;
}

const show = result => (result.status === 0 ? `no response (${result.error}), ${result.ms} ms`
  : `HTTP ${result.status}${result.code ? ` ${result.code}` : ''}${result.allowOrigin ? ', CORS' : ''}${result.retryAfter ? `, Retry-After ${result.retryAfter}` : ''}, ${result.ms} ms`);

function expect(ctx, phase, name, result, { status, code, cors, retryAfter }) {
  const statuses = [].concat(status);
  const ok = statuses.includes(result.status) && (code === undefined || result.code === code)
    && (cors === undefined || (cors ? result.allowOrigin === ctx.origin : !result.allowOrigin)) && (!retryAfter || Boolean(result.retryAfter));
  const wanted = `${statuses.join(' or ')}${code ? ` ${code}` : ''}${cors === true ? ' with CORS' : cors === false ? ' without CORS' : ''}${retryAfter ? ' and Retry-After' : ''}`;
  ctx.check(phase, name, ok, `${show(result)}; expected ${wanted}`);
  return result;
}

// ---------------------------------------------------------------------------------------------
// Ledger and operator commands

function ledgerView(status) {
  return { enabled: status.enabled, dailyMicros: status.dailyReservedMicros + status.dailySettledMicros, monthlyMicros: status.monthlyReservedMicros + status.monthlySettledMicros,
    active: status.activeReservations, uncertain: status.uncertainReservations, stale: status.staleReservations,
    open: (status.reservations || []).map(reservation => reservation.reservationId).sort() };
}

async function ledgerStatus(ctx) {
  const result = await ctx.admin(['status']);
  if (!result.ok) throw new AcceptanceError(`protection-admin.js status failed (${result.code || 'no output'})`);
  return result.result;
}

// Wraps checks whose requests must all be refused: no reservation, spend or admitted request.
async function unchangedLedger(ctx, phase, run) {
  const before = ledgerView(await ledgerStatus(ctx));
  const admittedBefore = ctx.recorder.state.paid.length;
  await run();
  const after = ledgerView(await ledgerStatus(ctx));
  const admitted = ctx.recorder.state.paid.length - admittedBefore;
  ctx.check(phase, 'The refused requests reserved and spent nothing',
    admitted === 0 && after.dailyMicros === before.dailyMicros && after.active === before.active && after.open.join() === before.open.join(),
    `daily total ${before.dailyMicros} to ${after.dailyMicros} micro-USD, active ${before.active} to ${after.active}, ${admitted} admitted`);
}

function runAdmin(args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(__dirname, 'protection-admin.js'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', code => {
      const last = text => { try { return JSON.parse(text.trim().split('\n').pop()); } catch { return null; } };
      const result = last(stdout), error = last(stderr);
      resolve({ ok: code === 0 && result !== null, result, code: error?.code ?? null });
    });
  });
}

function firestore(env) {
  const apiRequire = createRequire(path.join(__dirname, '../src/package.json'));
  const { initializeApp, applicationDefault } = apiRequire('firebase-admin/app');
  const { getFirestore } = apiRequire('firebase-admin/firestore');
  return getFirestore(initializeApp({ projectId: env.GCP_PROJECT_ID, credential: applicationDefault() }, 'staging-acceptance'));
}

async function readDocs(db, refs) {
  return db.runTransaction(tx => tx.getAll(...refs), { readOnly: true });
}

function drillWorkPlan(ctx) {
  return buildWorkPlan('/phrasebook-title', { seed: 'staging acceptance drill' }, { pricing: ctx.pricing() });
}

// ---------------------------------------------------------------------------------------------
// Phases

async function preflight(ctx, phase) {
  for (const result of await httpChecks({ gatewayUrl: ctx.gatewayUrl, cloudRunUrl: ctx.cloudRunUrl, origins: [ctx.origin], fetch: ctx.fetch })) {
    ctx.check(phase, result.name, result.ok, result.detail);
  }
  const route = '/phrasebook-title';
  const options = await send(ctx, route, { method: 'OPTIONS', phase,
    headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type,x-firebase-appcheck' } });
  const post = await send(ctx, route, { phase });
  ctx.check(phase, 'An approved preflight does not authenticate the POST after it', options.status === 204 && post.status === 401,
    `preflight ${show(options)}, then POST ${show(post)}`);
}

async function rejections(ctx, phase) {
  const caller = await identity(ctx, 'primary');
  const app = await appCheck(ctx);
  const route = '/phrasebook-title';
  const now = ctx.now();
  let wrongApp = null;
  try { wrongApp = ctx.wrongAppId ? (await exchangeDebugToken(ctx, ctx.wrongAppId, 'wrong-app')).token : null; } catch (error) { ctx.recorder.note(error.message); }
  let foreign = null;
  try { foreign = ctx.foreign ? await signUp(ctx, ctx.foreign, 'wrong-project') : null; } catch (error) { ctx.recorder.note(error.message); }
  await unchangedLedger(ctx, phase, async () => {
    const post = options => send(ctx, route, { phase, ...options });
    expect(ctx, phase, 'POST without an ID token is refused by the gateway', await post({ appCheck: app }), { status: 401 });
    expect(ctx, phase, 'POST with a malformed ID token is refused by the gateway', await post({ idToken: 'not-a-token', appCheck: app }), { status: 401 });
    expect(ctx, phase, 'POST with a forged ID token signature is refused by the gateway', await post({ idToken: forgedIdToken(ctx.projectId, now), appCheck: app }), { status: 401 });
    if (foreign) expect(ctx, phase, `POST with an ID token from ${ctx.foreign.projectId} is refused by the gateway`, await post({ idToken: foreign.idToken, appCheck: app }), { status: 401 });
    else ctx.check(phase, 'POST with an ID token from another project is refused by the gateway', null, 'no other project configured or its sign-in failed; covered by the gateway issuer and audience only');
    expect(ctx, phase, 'POST without an App Check token is refused', await post({ idToken: caller.idToken }), { status: 403, code: 'APP_VERIFICATION_FAILED', cors: true });
    expect(ctx, phase, 'POST with a malformed App Check token is refused', await post({ idToken: caller.idToken, appCheck: 'not-a-token' }), { status: 403, code: 'APP_VERIFICATION_FAILED', cors: true });
    expect(ctx, phase, 'POST with a forged App Check token is refused', await post({ idToken: caller.idToken, appCheck: forgedAppCheckToken(ctx.projectId, ctx.appId, now) }), { status: 403, code: 'APP_VERIFICATION_FAILED', cors: true });
    if (wrongApp) expect(ctx, phase, 'POST with an App Check token of an unapproved app in this project is refused', await post({ idToken: caller.idToken, appCheck: wrongApp }), { status: 403, code: 'APP_VERIFICATION_FAILED', cors: true });
    else ctx.check(phase, 'POST with an App Check token of an unapproved app in this project is refused', false, 'not run: set ACCEPTANCE_WRONG_APP_ID and the wrong-app debug token');
    expect(ctx, phase, 'POST with valid tokens from an unapproved origin is refused', await post({ idToken: caller.idToken, appCheck: app, origin: UNAPPROVED_ORIGIN }), { status: 403, code: 'ORIGIN_FORBIDDEN', cors: false });
    // A valid session gets past the gateway. If the forged header reached the API, its expired claims
    // would give 401; 403 for the missing App Check shows the gateway replaced the header.
    expect(ctx, phase, 'A forged gateway user-info header sent through the gateway does not reach the API',
      await post({ idToken: caller.idToken, headers: { 'X-Apigateway-Api-Userinfo': forgedUserinfo(ctx.projectId, now) } }), { status: 403, code: 'APP_VERIFICATION_FAILED' });
    expect(ctx, phase, 'POST to the Cloud Run URL with Firebase tokens is refused by invoker IAM',
      await post({ url: ctx.cloudRunUrl + route, idToken: caller.idToken, appCheck: app }), { status: [401, 403] });
  });
}

async function bodies(ctx, phase) {
  const caller = await identity(ctx, 'primary');
  const title = '/phrasebook-title';
  // A session gets each body past the gateway; with no App Check token a body the router accepts
  // ends in 403 at identity, so no body here can start paid work.
  const post = (route, options) => send(ctx, route, { phase, idToken: caller.idToken, ...options });
  await unchangedLedger(ctx, phase, async () => {
    expect(ctx, phase, 'Malformed JSON gets 400 with CORS', await post(title, { raw: '{"seed":' }), { status: 400, code: 'INVALID_REQUEST', cors: true });
    expect(ctx, phase, 'An empty body gets 400 with CORS', await post(title, { raw: '' }), { status: 400, code: 'INVALID_REQUEST', cors: true });
    expect(ctx, phase, 'Invalid UTF-8 gets 400 with CORS', await post(title, { raw: Buffer.from([0x7b, 0x22, 0x73, 0x65, 0x65, 0x64, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d]) }), { status: 400, code: 'INVALID_REQUEST', cors: true });
    expect(ctx, phase, 'A gzip body gets 415 with CORS', await post(title, { raw: zlib.gzipSync(JSON.stringify(REQUESTS[title])), headers: { 'Content-Encoding': 'gzip' } }), { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', cors: true });
    expect(ctx, phase, 'A Latin-1 charset gets 415 with CORS', await post(title, { raw: Buffer.from(JSON.stringify(REQUESTS[title]), 'latin1'), headers: { 'Content-Type': 'application/json; charset=iso-8859-1' } }), { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', cors: true });
    expect(ctx, phase, 'A non-JSON content type gets 415 with CORS', await post(title, { raw: JSON.stringify(REQUESTS[title]), headers: { 'Content-Type': 'text/plain' } }), { status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', cors: true });
    expect(ctx, phase, 'A streamed body without a declared length gets 413 at the limit', await post(title, { raw: oversizeStream(BODY_LIMITS[title] + 8192) }), { status: 413, code: 'PAYLOAD_TOO_LARGE', cors: true });
    for (const route of ROUTES) {
      expect(ctx, phase, `${route}: a body of exactly ${BODY_LIMITS[route]} bytes passes the gateway and the limit`, await post(route, { raw: filled(BODY_LIMITS[route]) }), { status: 403, code: 'APP_VERIFICATION_FAILED', cors: true });
      expect(ctx, phase, `${route}: one byte more gets 413 with CORS`, await post(route, { raw: filled(BODY_LIMITS[route] + 1) }), { status: 413, code: 'PAYLOAD_TOO_LARGE', cors: true });
    }
    for (const { route, label, body } of largestBodies()) {
      expect(ctx, phase, `${route}: the largest field-valid body (${label}, ${Buffer.byteLength(JSON.stringify(body))} bytes) fits the limit`, await post(route, { body }), { status: 403, code: 'APP_VERIFICATION_FAILED' });
    }
  });
}

async function hostile(ctx, phase) {
  const caller = await identity(ctx, 'primary');
  const route = '/phrase-breakdown';
  await unchangedLedger(ctx, phase, async () => {
    const results = await Promise.all(Array.from({ length: HOSTILE_SIZE }, () => send(ctx, route, { phase, idToken: caller.idToken, raw: oversizeStream(BODY_LIMITS[route] * 2) })));
    const refused = results.filter(result => result.status === 413).length;
    const closed = results.filter(result => result.status === 0).length;
    ctx.check(phase, `${HOSTILE_SIZE} simultaneous oversize streamed bodies are refused`, refused + closed === HOSTILE_SIZE && refused > 0,
      `${refused} × 413, ${closed} closed, ${HOSTILE_SIZE - refused - closed} other; slowest ${Math.max(...results.map(result => result.ms))} ms`);
  });
  ctx.recorder.note(`Hostile bodies sent at ${phase.startedAt}: read the revision's memory for this minute in Cloud Run metrics.`);
}

async function routes(ctx, phase) {
  const caller = await identity(ctx, 'primary');
  const app = await appCheck(ctx);
  let imageBody = REQUESTS['/phrasebook-image'];
  for (const route of ROUTES) {
    const result = await send(ctx, route, { phase, idToken: caller.idToken, appCheck: app, ...(route === '/phrasebook-image' ? { body: imageBody } : {}) });
    if (route === '/context' && result.status === 200 && result.artwork?.stamps && result.artwork?.token) {
      imageBody = { stamps: result.artwork.stamps, token: result.artwork.token };
    }
    expect(ctx, phase, `${route} succeeds with real tokens`, result, { status: 200, cors: true });
  }
}

async function killSwitch(ctx, phase) {
  const caller = await identity(ctx, 'primary');
  const app = await appCheck(ctx);
  const paused = await ctx.admin(['pause']);
  ctx.check(phase, 'pause runs against the ledger', paused.ok, paused.ok ? 'admission paused' : paused.code);
  if (paused.ok) ctx.limits = { ...ctx.limits, ...pick(paused.result) };
  expect(ctx, phase, 'A request with valid tokens is refused while paused', await send(ctx, '/phrasebook-title', { phase, idToken: caller.idToken, appCheck: app }),
    { status: 503, code: 'GENERATION_PAUSED', cors: true, retryAfter: true });
  const resumed = await ctx.admin(['resume']);
  ctx.check(phase, 'resume runs against the ledger', resumed.ok, resumed.ok ? 'admission enabled' : resumed.code);
  if (!resumed.ok) throw new AcceptanceError(`resume failed (${resumed.code}); admission stays paused. Read status and the recovery procedure.`);
  expect(ctx, phase, 'A request is admitted again after resume', await send(ctx, '/phrasebook-title', { phase, idToken: caller.idToken, appCheck: app }), { status: 200, cors: true });
}

const pick = control => Object.fromEntries(['callerDailyWeight', 'callerConcurrency', 'globalConcurrency', 'dailyLimitMicros']
  .filter(key => Number.isFinite(control?.[key])).map(key => [key, control[key]]));

async function burst(ctx, phase) {
  const app = await appCheck(ctx);
  const route = '/phrasebook-title';
  const slots = Math.min(ctx.limits.callerConcurrency, ctx.limits.globalConcurrency);
  const one = await identity(ctx, 'burst-one');
  const window = async (name, limit, run) => {
    const since = ctx.now();
    const results = await run();
    (ctx.recorder.state.bursts ??= []).push({ name, since: iso(since), until: iso(ctx.now()), limit });
    return results;
  };
  const sameCaller = await window('one caller', slots, () => Promise.all(Array.from({ length: BURST_SIZE }, () => send(ctx, route, { phase, idToken: one.idToken, appCheck: app }))));
  for (const [name, ok, detail] of evaluateBurst(sameCaller)) ctx.check(phase, `One caller, ${BURST_SIZE} at once: ${name}`, ok, detail);
  await ctx.sleep(2000);
  const callers = [];
  for (let i = 0; i < BURST_SIZE; i += 1) callers.push(await identity(ctx, `burst-${i}`));
  const manyCallers = await window(`${BURST_SIZE} callers`, ctx.limits.globalConcurrency,
    () => Promise.all(callers.map(caller => send(ctx, route, { phase, idToken: caller.idToken, appCheck: app }))));
  for (const [name, ok, detail] of evaluateBurst(manyCallers)) ctx.check(phase, `${BURST_SIZE} callers at once: ${name}`, ok, detail);
  ctx.recorder.note(`The logs phase checks that at most ${slots} (one caller) and ${ctx.limits.globalConcurrency} (${BURST_SIZE} callers) requests ran at once.`);
}

async function quota(ctx, phase) {
  const app = await appCheck(ctx);
  const caller = await identity(ctx, 'quota');
  const route = '/phrasebook-title';
  const allowance = Math.floor(ctx.limits.callerDailyWeight / 2);
  let admitted = 0, retries = 0, refusal = null;
  const worker = async () => {
    while (!refusal && admitted <= allowance + 5 && retries < 200) {
      const result = await send(ctx, route, { phase, idToken: caller.idToken, appCheck: app });
      if (admittedResult(result)) admitted += 1;
      else if (result.code === 'CALLER_QUOTA') refusal ??= result;
      else { retries += 1; await ctx.sleep(1000); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  ctx.quotaCaller = caller;
  ctx.check(phase, `The caller is admitted exactly ${allowance} times (${ctx.limits.callerDailyWeight} weight units at 2 each)`, admitted === allowance, `${admitted} admitted, ${retries} capacity retries`);
  const secondsToMidnight = Math.ceil((nextMidnight(ctx.now()) - ctx.now()) / 1000);
  ctx.check(phase, 'Then the caller gets 429 CALLER_QUOTA with Retry-After until 00:00 UTC',
    Boolean(refusal) && refusal.status === 429 && Math.abs(Number(refusal.retryAfter) - secondsToMidnight) <= 120,
    refusal ? `${show(refusal)}; ${secondsToMidnight} s to 00:00 UTC` : 'no CALLER_QUOTA refusal');
}

// A reserve whose transaction outlives the admission timer, against the real ledger database. The
// `prevented` drill delays the reserve before it reads, so the abandon marker lands first and the
// late commit must fail; the `race` drill gives the reserve 1 ms, so either order can happen.
async function lateCommitDrill({ db, projectId, pricing, workPlan, sleep, delayMs = 6000, timeouts = {} }, variant) {
  const reservationId = randomUUID();
  const uid = `acceptance-drill-${randomUUID()}`;
  const events = [];
  let late;
  const wrapped = {
    collection: name => db.collection(name),
    runTransaction(operation, options) {
      if (late) return db.runTransaction(operation, options);
      late = db.runTransaction(variant === 'prevented' ? async tx => { await sleep(delayMs); return operation(tx); } : operation, options);
      return late;
    },
  };
  const ledger = createLedger({ db: wrapped, projectId, pricing, logger: entry => events.push(entry), idGenerator: () => reservationId,
    transactionTimeoutMs: variant === 'race' ? 1 : timeouts.transactionTimeoutMs ?? 4500, abandonTimeoutMs: timeouts.abandonTimeoutMs ?? 3000 });
  let admission;
  try { await ledger.reserve({ uid, path: '/phrasebook-title', workPlan, now: Date.now() }); admission = 'admitted'; } catch (error) { admission = error.code; }
  const lateCommit = await late.then(() => 'committed', () => 'refused');
  // A reserve that beat the timer holds a slot: settle it at zero cost, as a request with no work would.
  if (admission === 'admitted') {
    await ledger.settle({ reservationId, attempts: { items: [], knownCostMicros: 0, usageComplete: true, unresolved: false, terminal: true }, now: Date.now() });
  }
  const callerKey = createHash('sha256').update(projectId).update('\0').update(uid).digest('hex');
  const [reservation, control, caller] = (await readDocs(db, [db.collection('protectionReservations').doc(reservationId),
    db.collection('protectionControl').doc('current'), db.collection('protectionCallers').doc(callerKey)])).map(snapshot => (snapshot.exists ? snapshot.data() : null));
  const abandon = events.find(event => event.event === 'reservation_outcome' && event.reservationId === reservationId);
  return { reservationId, admission, lateCommit, abandon: abandon?.admission ?? abandon?.outcome ?? null,
    reservationStatus: reservation?.status ?? null,
    held: Boolean(control?.activeReservationIds?.includes(reservationId) || caller?.activeReservationIds?.includes(reservationId)),
    callerWeight: caller?.usedWeight ?? 0,
    closed: reservation?.status === 'abandoned' || (reservation?.accountingState === 'settled' && reservation?.knownCostMicros === 0 && reservation?.abandonedAt !== undefined) };
}

async function lateCommit(ctx, phase) {
  const db = ctx.db();
  for (const variant of ['prevented', 'race']) {
    const result = await lateCommitDrill({ db, projectId: ctx.projectId, pricing: ctx.pricing, workPlan: drillWorkPlan(ctx), sleep: ctx.sleep, ...ctx.drillOptions }, variant);
    const detail = `reservation ${result.reservationId}: admission ${result.admission}, abandon ${result.abandon}, late commit ${result.lateCommit}, record ${result.reservationStatus}`;
    ctx.check(phase, `${variant}: the timed-out reserve is refused with ADMISSION_UNAVAILABLE`, result.admission === 'ADMISSION_UNAVAILABLE', detail);
    if (variant === 'prevented') ctx.check(phase, 'prevented: the late commit fails after the abandon marker', result.abandon === 'prevented' && result.lateCommit === 'refused', detail);
    ctx.check(phase, `${variant}: nothing stays held and the caller weight is refunded`, result.closed && !result.held && result.callerWeight === 0, `${detail}, caller weight ${result.callerWeight}`);
    if (!result.closed || result.held) ctx.recorder.note(`Reservation ${result.reservationId} may be held: after its lease, reconcile it with --known-cost-micros 0 (it ran no provider work).`);
  }
}

// A reservation that no request settles, as after a crash. Within its lease reconcile is refused and
// its slot counts; after the lease the slot is free, and the next admission through the deployed API
// settles it at its full reserve as an estimate, with no operator command. That admission logs
// `expired`, which fires the forced alert. Reconcile then replaces the estimate with zero, the true
// cost of work that never started.
async function stale(ctx, phase) {
  const db = ctx.db();
  const reservationId = randomUUID();
  const ledger = createLedger({ db, projectId: ctx.projectId, pricing: ctx.pricing, logger: () => {}, idGenerator: () => reservationId });
  const startedAt = ctx.now();
  const drill = await ledger.reserve({ uid: `acceptance-drill-${randomUUID()}`, path: '/phrasebook-title', workPlan: drillWorkPlan(ctx), now: startedAt });
  ctx.check(phase, 'A drill reservation is admitted without provider work', true, `reservation ${reservationId}, reserve ${drill.reservedMicros} micro-USD`);
  const reconcile = extra => ctx.admin(['reconcile', '--reservation', reservationId, '--terminal-evidence', DRILL_EVIDENCE, ...extra]);
  const early = await reconcile(['--known-cost-micros', '0']);
  ctx.check(phase, 'reconcile is refused within the lease', !early.ok && early.code === 'RESERVATION_RUNNING', early.ok ? 'reconciled' : early.code);
  const within = await ledgerStatus(ctx);
  const listed = within.reservations?.find(reservation => reservation.reservationId === reservationId);
  ctx.check(phase, 'status lists the open reservation as running', Boolean(listed) && listed.leaseExpired === false && within.activeReservations >= 1,
    listed ? `age ${listed.ageSeconds} s, activeReservations ${within.activeReservations}` : 'not listed');
  await ctx.sleep(Math.max(0, startedAt + LEASE_MS + 15000 - ctx.now()));
  const expired = await ledgerStatus(ctx);
  const entry = expired.reservations?.find(reservation => reservation.reservationId === reservationId);
  ctx.check(phase, 'After the lease, status reports it stale and no longer running',
    expired.staleReservations >= 1 && entry?.leaseExpired === true && expired.activeReservations === within.activeReservations - 1,
    `staleReservations ${expired.staleReservations}, activeReservations ${expired.activeReservations}`);
  // Each admission settles at most one expired reservation, the oldest listed first.
  const caller = await identity(ctx, 'primary');
  const app = await appCheck(ctx);
  let record = null;
  let admitted = 0;
  for (let attempt = 0; attempt < 3 && record?.status !== 'settled'; attempt += 1) {
    const result = await send(ctx, '/phrasebook-title', { phase, idToken: caller.idToken, appCheck: app });
    if (admittedResult(result)) admitted += 1;
    [record] = (await readDocs(db, [db.collection('protectionReservations').doc(reservationId)])).map(snapshot => (snapshot.exists ? snapshot.data() : null));
  }
  ctx.check(phase, 'The next admission settles it at its full reserve as an estimate, with no operator command',
    record?.status === 'settled' && record.settledBy === 'expire' && record.estimated === true && record.settledMicros === drill.reservedMicros && record.reconciledAt === undefined,
    record ? `${admitted} admitted; status ${record.status}, settled by ${record.settledBy}, ${record.settledMicros} micro-USD, estimated ${record.estimated}` : 'no record');
  ctx.recorder.note(`Forced alert: "API protection: Expired reservation settled" should reach the notification channel within a few minutes (since ${iso(ctx.now())}). When it arrives, record it with confirm-alert --notes "…".`);
  ctx.recorder.save();
  const after = await ledgerStatus(ctx);
  ctx.check(phase, 'status no longer lists it and reports nothing stale',
    !after.reservations?.some(reservation => reservation.reservationId === reservationId) && after.staleReservations === 0, `staleReservations ${after.staleReservations}`);
  const closed = await reconcile(['--known-cost-micros', '0']);
  ctx.check(phase, 'reconcile replaces the estimate with the known cost of zero',
    closed.ok && closed.result?.status === 'settled' && closed.result?.settledMicros === 0 && closed.result?.estimated === false,
    closed.ok ? `settled ${closed.result.settledMicros} micro-USD, estimated ${closed.result.estimated}` : closed.code);
  const clear = await ctx.admin(['clear-overshoot', '--evidence', DRILL_EVIDENCE]);
  ctx.check(phase, 'clear-overshoot runs and refuses without an overshoot', !clear.ok && ['OVERSHOOT_NOT_SET', 'ADMISSION_NOT_PAUSED'].includes(clear.code), clear.ok ? 'cleared' : clear.code);
}

// A one-topic /phrasebook aborted by the client during provider work. The router cancels the work and
// settles it before it closes; unknown provider calls are charged their bounds, so nothing stays open.
async function disconnect(ctx, phase) {
  const caller = await identity(ctx, 'primary');
  const app = await appCheck(ctx);
  const controller = new AbortController();
  const sentAt = ctx.now();
  const timer = setTimeout(() => controller.abort(), ctx.options.disconnectMs);
  const result = await send(ctx, '/phrasebook', { phase, idToken: caller.idToken, appCheck: app, signal: controller.signal });
  clearTimeout(timer);
  ctx.recorder.state.disconnect = { sentAt: iso(sentAt), abortedAt: iso(sentAt + ctx.options.disconnectMs) };
  // The client cannot see whether admission ran; the logs phase checks it and the settlement.
  ctx.recorder.state.paid.push({ phase: phase.name, route: '/phrasebook', status: 0, costUsd: null, at: iso(Date.now()) });
  ctx.check(phase, `The client disconnects ${ctx.options.disconnectMs} ms into a /phrasebook request`, result.status === 0 && result.error === 'aborted', show(result));
  await ctx.sleep(30000);
  const view = ledgerView(await ledgerStatus(ctx));
  ctx.check(phase, 'Nothing stays open after the disconnect', view.active === 0 && view.stale === 0 && view.uncertain === 0,
    `active ${view.active}, stale ${view.stale}, uncertain ${view.uncertain}`);
}

async function logs(ctx, phase) {
  await ctx.sleep(ctx.options.logDelayMs);
  const until = ctx.now();
  const entries = await ctx.readLogs({ project: ctx.projectId, since: ctx.recorder.state.startedAt, until: iso(until) });
  const analysis = analyzeLogs(entries);
  ctx.recorder.state.latency = analysis;
  const { decision, admission } = analysis;
  ctx.check(phase, 'The logs hold the admission decisions of this run', decision.count > 0, `${entries.length} log entries, ${decision.count} decisions`);
  ctx.check(phase, `Every ledger decision took at most ${DECISION_LIMIT_MS / 1000} s`, decision.count > 0 && analysis.slowDecisions === 0,
    `p50 ${decision.p50} ms, p95 ${decision.p95} ms, max ${decision.max} ms; accepted admission p50 ${admission.p50} ms, p95 ${admission.p95} ms`);
  ctx.check(phase, 'Every admitted reservation was settled', analysis.unsettled.length === 0,
    `${analysis.admitted} admitted, outcomes ${JSON.stringify(analysis.outcomes)}, ${analysis.estimated} estimated${analysis.unsettled.length ? `; no settlement for ${analysis.unsettled.join(', ')}` : ''}`);
  ctx.check(phase, 'No settlement, abandon or expiry failed', analysis.settlementFailed === 0 && analysis.abandonFailed === 0 && analysis.expireFailed === 0,
    `${analysis.settlementFailed} settlement_failed, ${analysis.abandonFailed} abandon_failed, ${analysis.expireFailed} expire_failed, ${analysis.admissionUnavailable} ADMISSION_UNAVAILABLE`);
  // Concurrency from the admission and settlement times, not from how many were admitted in a burst.
  const intervals = admittedIntervals(entries, until);
  const run = maxConcurrent(intervals);
  ctx.check(phase, `At most ${ctx.limits.globalConcurrency} admitted requests ran at once during the run`, run <= ctx.limits.globalConcurrency, `at most ${run} at once`);
  for (const burst of ctx.recorder.state.bursts || []) {
    const most = maxConcurrent(intervals, { since: Date.parse(burst.since), until: Date.parse(burst.until) });
    ctx.check(phase, `Burst (${burst.name}): at most ${burst.limit} admitted requests ran at once`, most <= burst.limit && most >= 1, `at most ${most} at once`);
  }
  const cut = ctx.recorder.state.disconnect;
  if (cut) {
    const sentAt = Date.parse(cut.sentAt);
    const abortedAt = Date.parse(cut.abortedAt);
    const request = intervals.find(item => item.route === '/phrasebook' && item.start >= sentAt && item.start <= abortedAt);
    ctx.check(phase, 'The disconnected request was admitted before the abort and settled after it, during its work',
      Boolean(request?.settlement) && request.settlement.at >= abortedAt,
      request ? `admitted ${request.start - sentAt} ms after sending, ${request.settlement ? `${request.settlement.outcome} ${request.settlement.at - sentAt} ms after sending${request.settlement.estimated ? ', estimated' : ''}` : 'no settlement'}` : 'no admission between sending and the abort');
  }
}

async function refresh(ctx, phase) {
  const caller = await identity(ctx, 'primary');
  try {
    await refreshIdentity(ctx, caller);
    ctx.check(phase, 'The anonymous session gets a new ID token', true, `valid until ${iso(caller.expiresAt)}`);
  } catch (error) { ctx.check(phase, 'The anonymous session gets a new ID token', false, error.message); }
  const app = await appCheck(ctx, { fresh: true });
  ctx.check(phase, 'A new App Check token is issued', true, `valid until ${iso(ctx.app.expiresAt)}`);
  expect(ctx, phase, 'A request with the new tokens is admitted', await send(ctx, '/phrasebook-title', { phase, idToken: caller.idToken, appCheck: app }), { status: 200, cors: true });
}

async function expired(ctx, phase) {
  const caller = ctx.identities.get('primary');
  const now = ctx.now();
  if (!caller || !ctx.firstApp || caller.first.expiresAt + 60000 > now || ctx.firstApp.expiresAt + 60000 > now) {
    ctx.check(phase, 'Expired tokens are refused', null, 'the first tokens have not expired yet');
    return;
  }
  const app = await appCheck(ctx);
  if (caller.expiresAt - now < 10 * 60000) await refreshIdentity(ctx, caller);
  await unchangedLedger(ctx, phase, async () => {
    expect(ctx, phase, 'POST with an expired ID token is refused by the gateway', await send(ctx, '/phrasebook-title', { phase, idToken: caller.first.idToken, appCheck: app }), { status: 401 });
    expect(ctx, phase, 'POST with an expired App Check token is refused', await send(ctx, '/phrasebook-title', { phase, idToken: caller.idToken, appCheck: ctx.firstApp.token }), { status: 403, code: 'APP_VERIFICATION_FAILED', cors: true });
  });
}

async function midnight(ctx, phase) {
  const at = nextMidnight(ctx.now());
  if (at - ctx.now() > 2 * 3600000) {
    ctx.check(phase, 'The checks around 00:00 UTC', null, 'more than 2 hours before 00:00 UTC; run it in the window');
    return;
  }
  const caller = await identity(ctx, 'primary');
  await ctx.sleep(Math.max(0, at - 90000 - ctx.now()));
  const before = ledgerView(await ledgerStatus(ctx));
  await ctx.sleep(Math.max(0, at - 20000 - ctx.now()));
  const started = ctx.now();
  const spanning = await send(ctx, '/phrasebook', { phase, idToken: caller.idToken, appCheck: await appCheck(ctx) });
  const finished = ctx.now();
  expect(ctx, phase, `A /phrasebook request started before 00:00 UTC succeeds${finished > at ? ' after it' : ''}`, spanning, { status: 200, cors: true });
  if (started < at && finished <= at) ctx.recorder.note('The /phrasebook request ended before 00:00 UTC, so it did not span midnight.');
  await ctx.sleep(Math.max(0, at + 60000 - ctx.now()));
  const after = ledgerView(await ledgerStatus(ctx));
  ctx.check(phase, 'The daily total restarted at 00:00 UTC and the monthly total kept its spend',
    after.dailyMicros < before.dailyMicros && (new Date(at).getUTCDate() === 1 || after.monthlyMicros >= before.monthlyMicros),
    `daily ${before.dailyMicros} to ${after.dailyMicros}, monthly ${before.monthlyMicros} to ${after.monthlyMicros} micro-USD`);
  const app = await appCheck(ctx);
  if (ctx.quotaCaller) {
    if (ctx.quotaCaller.expiresAt - ctx.now() < 10 * 60000) await refreshIdentity(ctx, ctx.quotaCaller);
    expect(ctx, phase, 'The caller whose allowance ran out is admitted again after 00:00 UTC', await send(ctx, '/phrasebook-title', { phase, idToken: ctx.quotaCaller.idToken, appCheck: app }), { status: 200, cors: true });
  } else {
    ctx.check(phase, 'The caller whose allowance ran out is admitted again after 00:00 UTC', null, 'no quota caller in this process');
  }
  const fresh = await identity(ctx, 'after-midnight');
  expect(ctx, phase, 'A new caller is admitted after 00:00 UTC', await send(ctx, '/phrasebook-title', { phase, idToken: fresh.idToken, appCheck: app }), { status: 200, cors: true });
}

const PHASE_RUNNERS = { preflight, rejections, bodies, hostile, routes, 'kill-switch': killSwitch, burst, quota, 'late-commit': lateCommit, stale, disconnect, logs, refresh, expired, midnight };

async function runPhase(ctx, name) {
  const phase = ctx.recorder.phase(name);
  ctx.out(`\n==> ${name}`);
  try {
    await PHASE_RUNNERS[name](ctx, phase);
  } catch (error) {
    ctx.check(phase, `${name} completed`, false, error instanceof AcceptanceError ? error.message : `${error?.name || 'Error'}: ${error?.code || 'unexpected failure'}`);
    if (error instanceof AcceptanceError && /resume failed/.test(error.message)) throw error;
  } finally {
    phase.finishedAt = iso(Date.now());
    ctx.recorder.save();
  }
}

// ---------------------------------------------------------------------------------------------
// Commands

function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (!['plan', 'run', 'window', 'report', 'confirm-alert'].includes(command)) {
    throw new AcceptanceError('Usage: staging-acceptance.js plan [--hours N] | run [--phase A,B] [--yes] [--leave-enabled] [--foreign-env-file PATH] | window [--hours N] [same options] | report [--file PATH] | confirm-alert --notes TEXT [--file PATH]');
  }
  const options = { command, phases: command === 'window' ? null : PHASES, hours: command === 'window' ? 7 : 0, yes: false, leaveEnabled: false,
    foreignEnvFile: path.join(__dirname, '..', '.env.production'), file: null, notes: null, disconnectMs: DISCONNECT_MS, logDelayMs: 60000 };
  const value = (i, pattern) => { if (!pattern.test(rest[i + 1] || '')) throw new AcceptanceError(`Invalid value for ${rest[i]}`); return rest[i + 1]; };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === '--yes') options.yes = true;
    else if (flag === '--leave-enabled') options.leaveEnabled = true;
    else if (flag === '--phase' && command === 'run') {
      options.phases = value(i++, /^[a-z-]+(,[a-z-]+)*$/).split(',');
      const unknown = options.phases.filter(phase => !PHASES.includes(phase) && !WINDOW_PHASES.includes(phase));
      if (unknown.length) throw new AcceptanceError(`Unknown phase: ${unknown.join(', ')}. Phases: ${[...PHASES, ...WINDOW_PHASES].join(', ')}`);
    } else if (flag === '--hours' && ['plan', 'window'].includes(command)) options.hours = Number(value(i++, /^\d+(\.\d+)?$/));
    else if (flag === '--foreign-env-file') options.foreignEnvFile = value(i++, /^[^-]/);
    else if (flag === '--file' && ['report', 'confirm-alert'].includes(command)) options.file = value(i++, /^[^-]/);
    else if (flag === '--notes' && command === 'confirm-alert') options.notes = value(i++, /\S/);
    else throw new AcceptanceError(`Unsupported argument: ${flag}`);
  }
  if (command === 'confirm-alert' && !options.notes?.trim()) throw new AcceptanceError('confirm-alert needs --notes TEXT');
  return options;
}

function latestResults() {
  const files = fs.existsSync(RESULTS_DIR) ? fs.readdirSync(RESULTS_DIR).filter(name => name.endsWith('.json')).map(name => path.join(RESULTS_DIR, name)) : [];
  const newest = files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  if (!newest) throw new AcceptanceError(`No results in ${RESULTS_DIR}`);
  return newest;
}

async function confirm(out, message) {
  if (!process.stdin.isTTY) throw new AcceptanceError('Run in a terminal to confirm, or pass --yes when the owner has approved the run.');
  const readline = require('node:readline/promises');
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  out(message);
  const answer = await prompt.question('Type "staging" to continue: ');
  prompt.close();
  if (answer.trim() !== 'staging') throw new AcceptanceError('Not confirmed; nothing was sent.');
}

// Live environment: staging only, labeled, with the deployed gateway and service.
function environmentContext(env) {
  const { configuration, checkProjectEnvironment, describeProject } = require('./deployment-config');
  if (env.PROTECTION_ENV !== 'staging') throw new AcceptanceError('Run through scripts/deploy-env.sh staging; this script never runs against production.');
  configuration(env);
  checkProjectEnvironment(describeProject(env.GCP_PROJECT_ID), 'staging');
  const live = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'verify-deployment.js'), '--describe'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  if (!live.gatewayUrl || !live.cloudRunUrl) throw new AcceptanceError('The staging gateway or service does not exist.');
  const appIds = env.APP_CHECK_APP_IDS.split(',');
  const appId = appIds.find(id => id.includes(':web:'));
  if (!appId) throw new AcceptanceError('APP_CHECK_APP_IDS has no web app.');
  const wrongAppId = env.ACCEPTANCE_WRONG_APP_ID || null;
  if (wrongAppId && (!/^1:\d+:web:[a-zA-Z0-9]+$/.test(wrongAppId) || appIds.includes(wrongAppId) || wrongAppId.split(':')[1] !== appId.split(':')[1])) {
    throw new AcceptanceError('ACCEPTANCE_WRONG_APP_ID must be another web app of this project, not in APP_CHECK_APP_IDS.');
  }
  if (!env.VITE_FIREBASE_API_KEY || !env.WEB_URL) throw new AcceptanceError('VITE_FIREBASE_API_KEY and WEB_URL must be set in api/.env.staging.');
  return { live, appId, wrongAppId, origin: env.CORS_ALLOWED_ORIGINS.split(',')[0] };
}

function createContext({ env, options, live, appId, wrongAppId, origin, recorder, out }) {
  const debugTokens = new Map();
  let db;
  return {
    env, options, recorder, out, origin, appId, wrongAppId,
    projectId: env.GCP_PROJECT_ID, gatewayUrl: live.gatewayUrl, cloudRunUrl: live.cloudRunUrl,
    firebase: { apiKey: env.VITE_FIREBASE_API_KEY, webUrl: env.WEB_URL },
    foreign: foreignFirebase(options.foreignEnvFile, env.GCP_PROJECT_ID),
    limits: { ...DEFAULT_CONTROL },
    identities: new Map(), app: null, firstApp: null, quotaCaller: null,
    fetch: (...args) => fetch(...args),
    now: () => Date.now(),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    admin: runAdmin,
    readLogs,
    pricing: getPricingStatus,
    drillOptions: {},
    db: () => (db ??= firestore(env)),
    close: async () => { if (db) await db.terminate(); },
    debugToken: async account => { if (!debugTokens.has(account)) debugTokens.set(account, readKeychain(account)); return debugTokens.get(account); },
    check: (phase, name, ok, detail) => recorder.check(phase, name, ok, detail),
  };
}

// Enables admission for the run if it was paused, and pauses it again at the end.
async function begin(ctx) {
  const status = await ledgerStatus(ctx);
  ctx.recorder.state.admissionAtStart = status.enabled ? 'enabled' : 'paused';
  // Stale reservations settle themselves at the next admission; uncertain ones need the operator.
  if (status.uncertainReservations || status.staleReservations) ctx.recorder.note(`The ledger has ${status.uncertainReservations} uncertain and ${status.staleReservations} stale reservations before the run.`);
  if (!status.enabled) {
    const resumed = await ctx.admin(['resume']);
    if (!resumed.ok) throw new AcceptanceError(`resume failed (${resumed.code}); read status and docs/api/deployment.md#recovering-a-stuck-reservation`);
    ctx.limits = { ...ctx.limits, ...pick(resumed.result) };
    ctx.out('Admission resumed for the run.');
  }
}
async function end(ctx) {
  if (ctx.recorder.state.admissionAtStart === 'paused' && !ctx.options.leaveEnabled) {
    const paused = await ctx.admin(['pause']);
    ctx.out(paused.ok ? 'Admission paused again, as before the run.' : `pause FAILED (${paused.code}): run scripts/deploy-env.sh staging node scripts/protection-admin.js pause now.`);
    ctx.recorder.state.admissionAtEnd = paused.ok ? 'paused' : 'enabled (pause failed)';
  } else {
    ctx.recorder.state.admissionAtEnd = 'enabled';
  }
  ctx.recorder.state.finishedAt = iso(Date.now());
  ctx.recorder.save();
  await ctx.close();
}

async function runPhases(ctx, phases) {
  for (const name of phases) await runPhase(ctx, name);
}

async function runWindow(ctx) {
  const schedule = windowSchedule(ctx.now(), ctx.options.hours);
  ctx.recorder.state.window = { start: iso(schedule.start), end: iso(schedule.end), midnight: iso(schedule.midnight) };
  ctx.out(`Window ${iso(schedule.start)} to ${iso(schedule.end)}, spanning ${iso(schedule.midnight)}:`);
  for (const task of schedule.tasks) ctx.out(`  ${iso(task.at)}  ${task.phases.join(', ')}`);
  for (const task of schedule.tasks) {
    await ctx.sleep(Math.max(0, task.at - ctx.now()));
    await runPhases(ctx, task.phases);
  }
}

async function main(argv = process.argv.slice(2), env = process.env, out = console.log) {
  const options = parseArguments(argv);
  if (options.command === 'plan') {
    printPlan(out, [...PHASES, ...(options.hours ? WINDOW_PHASES : [])], { hours: options.hours });
    return 0;
  }
  if (options.command === 'report' || options.command === 'confirm-alert') {
    const file = options.file || latestResults();
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (options.command === 'confirm-alert') {
      state.alert = { confirmedAt: iso(Date.now()), notes: options.notes.trim() };
      fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      out(`Recorded the alert confirmation in ${file}.`);
    }
    return printSummary(out, { ...state, file }).failed.length ? 1 : 0;
  }
  const { live, appId, wrongAppId, origin } = environmentContext(env);
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const phases = options.command === 'window' ? [...PHASES, ...WINDOW_PHASES] : options.phases;
  const totals = printPlan(out, phases, { hours: options.hours });
  if (live.commit !== head) out(`NOTE  Staging runs ${live.commit}; this checkout is at ${head}. The results belong to the deployed commit.`);
  if (!options.yes) await confirm(out, `\nThis runs ${options.command === 'window' ? `the ${options.hours}-hour window` : phases.join(', ')} against ${env.GCP_PROJECT_ID} (${live.gatewayUrl}): about ${totals.requests} paid requests, and it pauses and resumes admission.`);
  const startedAt = iso(Date.now());
  const file = path.join(RESULTS_DIR, `${String(live.commit).slice(0, 12)}-${startedAt.replace(/[:.]/g, '-')}.json`);
  const recorder = createRecorder({ file, out, meta: { command: options.command, startedAt, project: env.GCP_PROJECT_ID, deployedCommit: live.commit, checkoutCommit: head,
    revision: live.revision, gatewayConfig: live.gatewayConfig, gatewayUrl: live.gatewayUrl, plan: totals } });
  const ctx = createContext({ env, options, live, appId, wrongAppId, origin, recorder, out });
  if (!ctx.foreign) recorder.note(`No other project's settings in ${options.foreignEnvFile}: the wrong-project check is skipped.`);
  out(`Results: ${file}`);
  let interrupted = false;
  process.once('SIGINT', () => { interrupted = true; out('\nInterrupted; restoring admission.'); end(ctx).finally(() => process.exit(130)); });
  try {
    await begin(ctx);
    if (options.command === 'window') await runWindow(ctx);
    else await runPhases(ctx, options.phases);
  } finally {
    if (!interrupted) await end(ctx);
  }
  return printSummary(out, { ...recorder.state, file }).failed.length ? 1 : 0;
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }, error => {
    console.error(error instanceof AcceptanceError ? error.message : `${error?.name || 'Error'}: ${error?.message || 'unexpected failure'}`);
    process.exitCode = 1;
  });
}

module.exports = {
  PHASES, PHASE_DESCRIPTIONS, WINDOW_PHASES, REQUESTS, DRILL_EVIDENCE, SAFE_REFUSALS,
  largestBodies, paidRequests, plan, createRecorder, summarize, stats, analyzeLogs, admittedIntervals, maxConcurrent, evaluateBurst, windowSchedule,
  parseArguments, foreignFirebase, forgedUserinfo, lateCommitDrill, createContext, runPhase, ledgerView, main, AcceptanceError,
};
