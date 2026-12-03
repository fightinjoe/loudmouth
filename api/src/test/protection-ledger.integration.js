'use strict';

// Intentionally excluded from *.test.js: run under firebase emulators:exec.
const { describe, test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { createLedger, LEASE_MS } = require('../protection/ledger');

const projectId = 'demo-api-protection';
const NOW = Date.parse('2026-11-04T12:00:00.000Z');
const plan = { weight: 10, reserveMicros: 1000, maxAttempts: 1, deadlineMs: 30_000, pricingVersion: 'emulator-pricing-v1' };
const pricing = () => ({ valid: true, pricingVersion: plan.pricingVersion, expiresAt: NOW + 100 * 86_400_000 });
const complete = cost => ({ knownCostMicros: cost, usageComplete: true, terminal: true, unresolved: false });
const unknown = terminal => ({ knownCostMicros: 125, usageComplete: false, terminal, unresolved: !terminal });
const collections = ['protectionControl', 'protectionBudgets', 'protectionCallers', 'protectionReservations'];

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('This integration suite requires FIRESTORE_EMULATOR_HOST.');
if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== projectId) throw new Error('Only demo-api-protection is permitted.');
process.env.GCLOUD_PROJECT = projectId;

function request(uid, overrides = {}) {
  return { uid, path: '/context', workPlan: plan, now: NOW, ...overrides };
}

// The emulator runs contending transactions one at a time, at about 150 to 280 ms each, so 20 of them
// can outlast the production 4.5-second admission timer by luck alone. Race tests use `patient`, a
// ledger with a long timer, to test decisions rather than emulator speed; the timer path has its own test.
const PATIENT_TIMEOUT_MS = 15_000;

function makeClient() {
  const app = initializeApp({ projectId }, `ledger-${randomUUID()}`);
  const db = getFirestore(app);
  return {
    app, db,
    ledger: createLedger({ db, projectId, pricing, clock: () => NOW, logger: () => {} }),
    patient: createLedger({ db, projectId, pricing, clock: () => NOW, logger: () => {}, transactionTimeoutMs: PATIENT_TIMEOUT_MS }),
  };
}

describe('Firestore protection ledger (real emulator transactions)', { concurrency: false }, () => {
  let clients;
  let db;
  let ledger;
  before(async () => {
    clients = Array.from({ length: 20 }, makeClient);
    ({ db, ledger } = clients[0]);
    await db.doc('protectionControl/connectivity').set({ emulatorOnly: true });
  });
  beforeEach(async () => {
    for (const collection of collections) await db.recursiveDelete(db.collection(collection));
    await ledger.init({ now: NOW });
    await ledger.resume({ now: NOW });
  });
  after(async () => {
    for (const collection of collections) await db.recursiveDelete(db.collection(collection));
    await Promise.all(clients.map(async client => { await client.db.terminate(); await deleteApp(client.app); }));
  });

  test('first installation reports disabled and refuses admission before control initialization', async () => {
    await db.doc('protectionControl/current').delete();
    assert.equal((await ledger.status({ now: NOW })).enabled, false);
    await assert.rejects(ledger.reserve(request('first-install')), { code: 'GENERATION_PAUSED' });
    assert.equal((await db.collection('protectionReservations').get()).size, 0);
    await ledger.init({ now: NOW });
    assert.equal((await ledger.status({ now: NOW })).enabled, false);
  });

  test('20 separate clients race the final money allowance; only one provider starts', async () => {
    await db.doc('protectionBudgets/day-2026-11-04').set({ reservedMicros: 0, settledMicros: 9_999_000 });
    let providerStarts = 0;
    const results = await Promise.allSettled(clients.map(async (client, i) => {
      const admitted = await client.patient.reserve(request(`last-allowance-${i}`));
      providerStarts += 1;
      return admitted;
    }));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(providerStarts, 1);
    for (const result of results.filter(result => result.status === 'rejected')) {
      assert.ok(['GLOBAL_BUDGET', 'ADMISSION_UNAVAILABLE'].includes(result.reason.code));
    }
    const day = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.equal(day.reservedMicros, 1000);
    assert.equal(day.settledMicros, 9_999_000);
    assert.equal((await db.collection('protectionReservations').get()).size, 1);
  });

  test('20 different UIDs cannot acquire more than four global slots', async () => {
    const results = await Promise.allSettled(clients.map((client, i) => client.patient.reserve(request(`slots-${i}`))));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 4);
    const control = (await db.doc('protectionControl/current').get()).data();
    assert.equal(control.activeReservationIds.length, 4);
    assert.deepEqual(Object.keys(control.activeLeases).sort(), [...control.activeReservationIds].sort());
    assert.equal((await db.doc('protectionBudgets/day-2026-11-04').get()).data().reservedMicros, 4000);
    assert.equal((await db.collection('protectionReservations').get()).size, 4);
  });

  test('admission ID remains idempotent across an ambiguous repeated transaction', async () => {
    const reservationId = randomUUID();
    const repeatable = createLedger({ db, projectId, pricing, idGenerator: () => reservationId, clock: () => NOW, logger: () => {} });
    const first = await repeatable.reserve(request('same-admission'));
    const second = await repeatable.reserve(request('same-admission'));
    assert.equal(first.reservationId, second.reservationId);
    const caller = (await db.doc(`protectionCallers/${first.callerKey}`).get()).data();
    assert.equal(caller.usedWeight, plan.weight);
    assert.equal(caller.activeReservationIds.length, 1);
    assert.equal((await db.doc('protectionBudgets/day-2026-11-04').get()).data().reservedMicros, 1000);
  });

  test('complete paid replies settle despite endpoint validation failure, exactly once', async () => {
    const reservation = await ledger.reserve(request('validation-failed'));
    await Promise.all(clients.slice(0, 4).map(client => client.patient.settle({ reservationId: reservation.reservationId, attempts: complete(275), now: NOW + 1000 })));
    const day = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.equal(day.reservedMicros, 0);
    assert.equal(day.settledMicros, 275);
    assert.ok(day.deleteAfter.toMillis() > NOW);
    const saved = (await db.doc(`protectionReservations/${reservation.reservationId}`).get()).data();
    assert.equal(saved.accountingState, 'settled');
    assert.equal(saved.concurrencyReleased, true);
    assert.ok(saved.deleteAfter.toMillis() > NOW);
    const caller = (await db.doc(`protectionCallers/${reservation.callerKey}`).get()).data();
    assert.equal(caller.usedWeight, 10, 'Failed paid work never refunds daily weight');
  });

  test('unknown usage settles at once at its bounds: slots released, estimate recorded', async () => {
    const reservation = await ledger.reserve(request('unknown-bill'));
    const result = await ledger.settle({ reservationId: reservation.reservationId, now: NOW + 100,
      attempts: { items: [complete(100), { ...unknown(false), knownCostMicros: 0, boundMicros: 300 }] } });
    assert.deepEqual([result.status, result.accountingState, result.concurrencyReleased, result.estimated], ['settled', 'settled', true, true]);
    assert.deepEqual([result.knownCostMicros, result.estimatedMicros, result.settledMicros], [100, 300, 400]);
    const day = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.deepEqual([day.reservedMicros, day.settledMicros], [0, 400]);
    const control = (await db.doc('protectionControl/current').get()).data();
    assert.deepEqual([control.activeReservationIds, control.activeLeases], [[], {}]);
    const report = await ledger.status({ now: NOW + 100, monitor: true });
    assert.deepEqual([report.activeReservations, report.uncertainReservations, report.staleReservations], [0, 0, 0]);
  });

  test('a killed worker frees its slots when its lease ends, and the next admission settles its full reserve', { timeout: 30_000 }, async () => {
    const child = spawn(process.execPath, ['-e', `
      const { initializeApp } = require('firebase-admin/app');
      const { getFirestore } = require('firebase-admin/firestore');
      const { createLedger } = require('./protection/ledger');
      const db = getFirestore(initializeApp({ projectId: ${JSON.stringify(projectId)} }));
      const ledger = createLedger({ db, projectId: ${JSON.stringify(projectId)}, logger: () => {} });
      ledger.reserve(${JSON.stringify(request('crashed-worker'))}).then(record => {
        process.send({ reservationId: record.reservationId });
        setInterval(() => {}, 1000);
      }).catch(() => process.exit(1));
    `], { cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: process.env });
    let timer;
    let held;
    try {
      held = await Promise.race([
        once(child, 'message').then(([message]) => message),
        once(child, 'exit').then(() => { throw new Error('Worker exited before admission.'); }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Worker admission timed out.')), 10_000); }),
      ]);
    } finally {
      clearTimeout(timer);
      const exited = once(child, 'exit');
      if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
    }
    // Within the lease the dead worker's slot still counts: three more callers fill the other slots.
    const within = NOW + LEASE_MS - 1000;
    const filled = [];
    for (let i = 1; i <= 3; i += 1) filled.push(await clients[i].ledger.reserve(request(`within-${i}`, { now: within })));
    await assert.rejects(clients[4].ledger.reserve(request('within-blocked', { now: within })), error => error.code === 'GLOBAL_CAPACITY');
    const later = NOW + LEASE_MS + 1000;
    const report = await clients[1].ledger.status({ now: later, monitor: true });
    assert.deepEqual([report.activeReservations, report.staleReservations, report.dailyReservedMicros], [3, 1, 4000]);
    // After the lease no operator is needed: the slot is free and the admission settles the money.
    const next = await clients[5].ledger.reserve(request('after-lease', { now: later }));
    await assert.rejects(clients[6].ledger.reserve(request('after-lease-blocked', { now: later })), error => error.code === 'GLOBAL_CAPACITY');
    const record = (await db.doc(`protectionReservations/${held.reservationId}`).get()).data();
    assert.deepEqual([record.status, record.settledBy, record.estimated, record.settledMicros, record.concurrencyReleased],
      ['settled', 'expire', true, 1000, true]);
    assert.ok(record.deleteAfter.toMillis() > later);
    const control = (await db.doc('protectionControl/current').get()).data();
    assert.deepEqual([...control.activeReservationIds].sort(), [...filled.map(item => item.reservationId), next.reservationId].sort());
    assert.equal(control.activeLeases[held.reservationId], undefined);
    const caller = (await db.doc(`protectionCallers/${record.callerKey}`).get()).data();
    assert.deepEqual(caller.activeReservationIds, []);
    const day = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.deepEqual([day.reservedMicros, day.settledMicros], [4000, 1000]);
    const after = await ledger.status({ now: later });
    assert.deepEqual([after.activeReservations, after.staleReservations, after.uncertainReservations], [4, 0, 0]);
  });

  test('20 different UIDs race for four slots while four crashed reservations hold expired leases', { timeout: 60_000 }, async () => {
    const crashed = [];
    for (let i = 0; i < 4; i += 1) crashed.push((await ledger.reserve(request(`crashed-${i}`))).reservationId);
    const later = NOW + LEASE_MS;
    const results = await Promise.allSettled(clients.map((client, i) => client.patient.reserve(request(`after-crash-${i}`, { now: later }))));
    const admitted = results.filter(result => result.status === 'fulfilled').map(result => result.value.reservationId);
    assert.equal(admitted.length, 4, 'Expired reservations hold no slot, and four live ones fill them');
    for (const result of results.filter(item => item.status === 'rejected')) {
      assert.ok(['GLOBAL_CAPACITY', 'ADMISSION_UNAVAILABLE'].includes(result.reason.code), result.reason.code);
    }
    const report = await ledger.status({ now: later });
    assert.equal(report.activeReservations, 4);
    const day = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.equal(day.reservedMicros + day.settledMicros, 8000, 'Each crashed reservation is held or settled at its full reserve');
    // Resume settles whatever the admissions did not reach.
    await ledger.pause({ now: later });
    assert.equal((await ledger.resume({ now: later })).enabled, true);
    for (const id of crashed) {
      const record = (await db.doc(`protectionReservations/${id}`).get()).data();
      assert.deepEqual([record.status, record.estimated, record.settledMicros], ['settled', true, 1000], id);
    }
    const settledDay = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.deepEqual([settledDay.reservedMicros, settledDay.settledMicros], [4000, 4000]);
    const control = (await db.doc('protectionControl/current').get()).data();
    assert.deepEqual([...control.activeReservationIds].sort(), [...admitted].sort());
  });

  test('an unresolved call settles at its bound at once, and the operator can replace the estimate after the lease', async () => {
    const reservation = await ledger.reserve(request('unresolved'));
    const settled = await ledger.settle({ reservationId: reservation.reservationId, now: NOW + 100,
      attempts: { items: [{ ...unknown(false), knownCostMicros: 0, boundMicros: 300 }] } });
    assert.deepEqual([settled.concurrencyReleased, settled.settledMicros, settled.estimated], [true, 300, true]);
    await assert.rejects(ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: '' }));
    await assert.rejects(ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: 'Provider bill shows this request cost 120.', knownCostMicros: 120, now: NOW + LEASE_MS - 1 }),
      error => error.code === 'RESERVATION_RUNNING');
    await ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: 'Provider bill shows this request cost 120.', knownCostMicros: 120, now: NOW + LEASE_MS });
    await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(0), now: NOW + LEASE_MS + 1 });
    const day = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.deepEqual([day.reservedMicros, day.settledMicros], [0, 120], 'A late process cannot change an operator cost');
    assert.equal((await ledger.status({ now: NOW + LEASE_MS })).activeReservations, 0);
  });

  test('a late settlement, two reconciliations and expiry sweeps race on one reservation; it is charged once', { timeout: 30_000 }, async () => {
    const reservation = await ledger.reserve(request('reconciliation-race'));
    const later = NOW + LEASE_MS + 100;
    const evidence = 'Final provider bill and termination confirmed.';
    await Promise.all([
      clients[1].patient.reconcile({ reservationId: reservation.reservationId, terminalEvidence: evidence, knownCostMicros: 400, now: later }),
      clients[2].patient.settle({ reservationId: reservation.reservationId, attempts: complete(400), now: later + 1 }),
      clients[3].patient.reconcile({ reservationId: reservation.reservationId, terminalEvidence: evidence, knownCostMicros: 400, now: later + 2 }),
      clients[4].patient.reserve(request('sweeper-a', { now: later })),
      clients[5].patient.reserve(request('sweeper-b', { now: later })),
    ]);
    const record = (await db.doc(`protectionReservations/${reservation.reservationId}`).get()).data();
    assert.deepEqual([record.status, record.settledMicros], ['settled', 400]);
    const day = (await db.doc('protectionBudgets/day-2026-11-04').get()).data();
    assert.deepEqual([day.reservedMicros, day.settledMicros], [2000, 400]);
    assert.equal((await ledger.status({ now: later })).uncertainReservations, 0);
  });

  test('reconcile is refused within the lease, so a running request is never closed from outside', async () => {
    const reservation = await ledger.reserve(request('running'));
    await assert.rejects(clients[1].ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: 'Provider confirms this request has terminated.', knownCostMicros: 0, now: NOW + LEASE_MS - 1 }),
      error => error.code === 'RESERVATION_RUNNING');
    assert.equal((await db.doc(`protectionReservations/${reservation.reservationId}`).get()).data().status, 'active');
    assert.equal((await db.doc('protectionBudgets/day-2026-11-04').get()).data().reservedMicros, 1000);
  });

  test('a reserve that outlives its admission timer is abandoned: nothing stays held', { timeout: 30_000 }, async () => {
    // A 1 ms timer makes the commit land after the timer, or the abandon land first. Either order must hold nothing.
    const logs = [];
    const hasty = createLedger({ db, projectId, pricing, clock: () => NOW, logger: entry => logs.push(entry), transactionTimeoutMs: 1, abandonTimeoutMs: 10_000 });
    await Promise.all(Array.from({ length: 5 }, (_, i) => hasty.reserve(request(`hasty-${i}`)).catch(error => error)));
    // Let every original transaction finish its retries before reading the result.
    await new Promise(resolve => setTimeout(resolve, 2000));
    const ids = logs.filter(entry => entry.event === 'ledger_outcome' && entry.reservationId && entry.outcome === 'rejected').map(entry => entry.reservationId);
    assert.ok(ids.length > 0);
    assert.equal(logs.some(entry => entry.outcome === 'abandon_failed'), false);
    const report = await ledger.status({ now: NOW, details: true });
    assert.equal(report.activeReservations, 0);
    assert.equal(report.dailyReservedMicros, 0);
    assert.deepEqual(report.reservations, []);
    for (const id of ids) {
      const record = (await db.doc(`protectionReservations/${id}`).get()).data();
      assert.ok(record.status === 'abandoned' || (record.status === 'settled' && record.knownCostMicros === 0));
    }
    // Abandoned admissions ran no work, so every caller's weight is refunded.
    for (const caller of (await db.collection('protectionCallers').get()).docs) assert.equal(caller.data().usedWeight, 0);
  });

  test('clear-overshoot keeps accounting and lets an explicit resume restart admission', async () => {
    const reservation = await ledger.reserve(request('overshoot-cleared'));
    await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(1500), now: NOW + 100 });
    await assert.rejects(ledger.resume({ now: NOW + 100 }), error => error.code === 'GENERATION_PAUSED');
    await ledger.clearOvershoot({ evidence: 'Provider bill for this request reviewed by the owner.', now: NOW + 200 });
    const control = (await db.doc('protectionControl/current').get()).data();
    assert.equal(control.overshoot, false);
    assert.equal(control.enabled, false);
    assert.equal((await db.doc('protectionBudgets/day-2026-11-04').get()).data().settledMicros, 1500);
    assert.equal((await ledger.resume({ now: NOW + 300 })).enabled, true);
  });

  test('an estimate can be replaced by a known cost after inactive caller TTL deletion', async () => {
    const reservation = await ledger.reserve(request('caller-expired'));
    const estimated = await ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: 'Terminal work confirmed, billing pending.', now: NOW + LEASE_MS });
    assert.deepEqual([estimated.settledMicros, estimated.estimated], [1000, true]);
    await db.doc(`protectionCallers/${reservation.callerKey}`).delete();
    const result = await ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: 'Complete bill now available.', knownCostMicros: 350, now: NOW + 36 * 86_400_000 });
    assert.deepEqual([result.accountingState, result.settledMicros, result.estimated], ['settled', 350, false]);
    assert.equal((await db.doc('protectionBudgets/day-2026-11-04').get()).data().settledMicros, 350);
  });

  test('midnight and month rollover settle the original accounting windows', async () => {
    const now = Date.parse('2026-11-30T23:59:59Z');
    const reservation = await ledger.reserve(request('midnight', { now }));
    await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(200), now: now + 3000 });
    assert.equal((await db.doc('protectionBudgets/day-2026-11-30').get()).data().settledMicros, 200);
    assert.equal((await db.doc('protectionBudgets/month-2026-11').get()).data().settledMicros, 200);
    assert.equal((await db.doc('protectionBudgets/day-2026-12-01').get()).exists, false);
    assert.equal((await db.doc('protectionBudgets/month-2026-12').get()).exists, false);
  });

  test('overshoot records the full cost and atomically pauses admission', async () => {
    const reservation = await ledger.reserve(request('overshoot'));
    await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(1500), now: NOW + 100 });
    assert.equal((await db.doc('protectionBudgets/day-2026-11-04').get()).data().settledMicros, 1500);
    assert.equal((await db.doc('protectionControl/current').get()).data().enabled, false);
    await assert.rejects(ledger.reserve(request('after-overshoot')), error => error.code === 'GENERATION_PAUSED');
    await assert.rejects(ledger.resume({ now: NOW + 100 }), error => error.code === 'GENERATION_PAUSED');
  });

  test('init never resets a kill switch, counters, or active work', async () => {
    await ledger.reserve(request('init-preserves'));
    await ledger.pause({ now: NOW });
    await ledger.init({ now: NOW });
    const report = await ledger.status({ now: NOW });
    assert.equal(report.enabled, false);
    assert.equal(report.activeReservations, 1);
    assert.equal(report.dailyReservedMicros, 1000);
  });

  test('three weighted flows exhaust the daily caller quota without refund on failure', async () => {
    for (let i = 0; i < 3; i += 1) {
      const reservation = await ledger.reserve(request('daily-quota', { workPlan: { ...plan, weight: 100 } }));
      await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(0), now: NOW + i });
    }
    await assert.rejects(ledger.reserve(request('daily-quota')), error => error.status === 429 && error.code === 'CALLER_QUOTA' && error.retryAfterSeconds === 43_200);
    const nextDay = NOW + 86_400_000;
    const next = await ledger.reserve(request('daily-quota', { now: nextDay }));
    assert.equal((await db.doc(`protectionCallers/${next.callerKey}`).get()).data().usedWeight, 10);
  });

  test('monitor is read-only and emits bounded numeric status fields', async () => {
    const entries = [];
    const monitor = createLedger({ db, projectId, pricing, logger: entry => entries.push(entry), clock: () => NOW });
    const beforeState = (await db.doc('protectionControl/current').get()).data();
    await monitor.status({ now: NOW, monitor: true });
    assert.deepEqual((await db.doc('protectionControl/current').get()).data(), beforeState);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].event, 'protection_monitor');
    for (const field of ['dailyReservedMicros', 'dailySettledMicros', 'dailyLimitMicros', 'monthlyReservedMicros', 'monthlySettledMicros', 'monthlyLimitMicros', 'activeReservations', 'uncertainReservations', 'staleReservations', 'dailyUtilization', 'monthlyUtilization']) assert.equal(typeof entries[0][field], 'number');
    assert.equal(JSON.stringify(entries).includes('callerKey'), false);
  });

  test('a real emulator connection outage fails closed without provider work', { timeout: 30_000 }, async () => {
    // Cut only this client's TCP path, not the shared emulator managed by the CLI.
    const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    const endpoint = new URL(`http://${emulatorHost}`);
    const sockets = new Set();
    const proxy = net.createServer(socket => {
      const upstream = net.connect(Number(endpoint.port), endpoint.hostname);
      sockets.add(socket); sockets.add(upstream);
      socket.on('error', () => {}); upstream.on('error', () => socket.destroy());
      socket.on('close', () => { sockets.delete(socket); upstream.destroy(); });
      upstream.on('close', () => { sockets.delete(upstream); socket.destroy(); });
      socket.pipe(upstream); upstream.pipe(socket);
    });
    await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
    const child = spawn(process.execPath, ['-e', `
      const { initializeApp } = require('firebase-admin/app');
      const { getFirestore } = require('firebase-admin/firestore');
      const { createLedger } = require('./protection/ledger');
      const db = getFirestore(initializeApp({ projectId: ${JSON.stringify(projectId)} }));
      const ledger = createLedger({ db, projectId: ${JSON.stringify(projectId)}, logger: () => {}, transactionTimeoutMs: 250 });
      process.on('message', async () => {
        let providerStarts = 0;
        try {
          await ledger.reserve(${JSON.stringify(request('outage'))});
          providerStarts += 1;
          process.send({ providerStarts });
        } catch (error) {
          process.send({ providerStarts, status: error.status, code: error.code });
        }
      });
      db.doc('protectionControl/current').get().then(() => process.send({ ready: true })).catch(() => process.exit(1));
    `], { cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, FIRESTORE_EMULATOR_HOST: `127.0.0.1:${proxy.address().port}` } });
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Outage worker timed out.')), 10_000);
    });
    try {
      const [ready] = await Promise.race([once(child, 'message'), deadline]);
      assert.equal(ready.ready, true);
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => proxy.close(resolve));
      const reply = once(child, 'message');
      child.send({ run: true });
      const [result] = await Promise.race([reply, deadline]);
      assert.equal(result.status, 503);
      assert.equal(result.code, 'ADMISSION_UNAVAILABLE');
      assert.equal(result.providerStarts, 0);
      assert.equal((await db.collection('protectionReservations').get()).size, 0);
    } finally {
      clearTimeout(timer);
      const exited = once(child, 'exit');
      if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
      for (const socket of sockets) socket.destroy();
      if (proxy.listening) await new Promise(resolve => proxy.close(resolve));
    }
  });
});
