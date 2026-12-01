'use strict';

// Ledger logic against the in-memory Firestore stand-in. Real Firestore transaction behavior is
// proven only by the emulator suite (protection-ledger.integration.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FakeFirestore } = require('./fake-firestore');
const { createLedger, LEASE_MS, evidenceAccepted } = require('../protection/ledger');

const projectId = 'demo-api-protection';
const NOW = Date.parse('2026-11-04T12:00:00.000Z');
const plan = { weight: 10, reserveMicros: 1000, maxAttempts: 1, deadlineMs: 30_000, pricingVersion: 'test-pricing-v1' };
const pricing = () => ({ valid: true, pricingVersion: plan.pricingVersion, expiresAt: NOW + 100 * 86_400_000 });
const complete = cost => ({ knownCostMicros: cost, usageComplete: true, terminal: true, unresolved: false });
const unknown = terminal => ({ knownCostMicros: 125, usageComplete: false, terminal, unresolved: !terminal });
const EVIDENCE = 'OpenRouter dashboard shows generation gen-42 finished and billed.';

function gate() {
  let open;
  const opened = new Promise(resolve => { open = resolve; });
  return { open, opened };
}

async function setup(options = {}) {
  const db = new FakeFirestore();
  const logs = [];
  const ledger = createLedger({ db, projectId, pricing, clock: () => NOW, logger: entry => logs.push(entry),
    transactionTimeoutMs: 1000, abandonTimeoutMs: 1000, ...options });
  await ledger.init({ now: NOW });
  await ledger.resume({ now: NOW });
  return { db, ledger, logs };
}

const request = (uid, overrides = {}) => ({ uid, path: '/context', workPlan: plan, now: NOW, ...overrides });
const isReserve = writes => writes.some(write => write.path.startsWith('protectionReservations/') && write.data.status === 'active');
const isTombstone = writes => writes.some(write => write.data?.status === 'abandoned');
const control = db => db.read('protectionControl/current');
const day = db => db.read('protectionBudgets/day-2026-11-04') || { reservedMicros: 0, settledMicros: 0 };

test('a reserve that commits after the admission timeout is released at zero cost', { timeout: 5000 }, async () => {
  const { db, ledger, logs } = await setup({ transactionTimeoutMs: 20 });
  const reserveMayCommit = gate();
  const reserveCommitted = gate();
  db.hooks.beforeCommit = async ({ writes, attempt }) => {
    if (isReserve(writes)) await reserveMayCommit.opened;
    if (isTombstone(writes) && attempt === 1) { reserveMayCommit.open(); await reserveCommitted.opened; }
  };
  db.hooks.afterCommit = ({ writes }) => { if (isReserve(writes)) reserveCommitted.open(); };
  await assert.rejects(ledger.reserve(request('late-commit')), { code: 'ADMISSION_UNAVAILABLE', status: 503 });
  await db.idle();

  const rejected = logs.find(entry => entry.event === 'ledger_outcome' && entry.outcome === 'rejected');
  const reservationId = rejected.reservationId;
  assert.ok(reservationId, 'The rejected admission logs its reservation ID');
  assert.deepEqual(logs.find(entry => entry.outcome === 'abandoned'),
    { event: 'reservation_outcome', route: '/context', outcome: 'abandoned', admission: 'released', reservationId });
  const record = db.read(`protectionReservations/${reservationId}`);
  assert.equal(record.status, 'settled');
  assert.equal(record.knownCostMicros, 0);
  assert.equal(record.abandonedAt, NOW);
  assert.deepEqual(day(db), { ...day(db), reservedMicros: 0, settledMicros: 0 });
  assert.deepEqual(control(db).activeReservationIds, []);
  const caller = db.read(`protectionCallers/${record.callerKey}`);
  assert.deepEqual(caller.activeReservationIds, []);
  assert.equal(caller.usedWeight, 0, 'An abandoned admission ran no work, so its weight is refunded');
  assert.equal(record.weightRefunded, plan.weight);
});

test('an abandoned admission refunds no weight after the caller day changed', { timeout: 5000 }, async () => {
  const { db, ledger } = await setup({ transactionTimeoutMs: 20 });
  const reserveMayCommit = gate();
  const reserveCommitted = gate();
  db.hooks.beforeCommit = async ({ writes, attempt }) => {
    if (isReserve(writes)) await reserveMayCommit.opened;
    if (isTombstone(writes) && attempt === 1) {
      reserveMayCommit.open();
      await reserveCommitted.opened;
      // The caller document has moved to the next UTC day before the abandon step retries.
      const path = [...db.store.keys()].find(key => key.startsWith('protectionCallers/'));
      db.write(path, { ...db.read(path), day: '2026-11-05', usedWeight: 7 });
    }
  };
  db.hooks.afterCommit = ({ writes }) => { if (isReserve(writes)) reserveCommitted.open(); };
  await assert.rejects(ledger.reserve(request('day-changed')), { code: 'ADMISSION_UNAVAILABLE' });
  await db.idle();
  const callerPath = [...db.store.keys()].find(key => key.startsWith('protectionCallers/'));
  assert.equal(db.read(callerPath).usedWeight, 7, 'The new day keeps its own count');
  assert.deepEqual(db.read(callerPath).activeReservationIds, []);
  const record = [...db.store.entries()].find(([key]) => key.startsWith('protectionReservations/'))[1].data;
  assert.equal(record.status, 'settled');
  assert.equal(record.weightRefunded, 0);
});

test('an abandon that lands first makes the late commit fail, so nothing is held', { timeout: 5000 }, async () => {
  const { db, ledger, logs } = await setup({ transactionTimeoutMs: 20 });
  const reserveMayCommit = gate();
  db.hooks.beforeCommit = async ({ writes }) => { if (isReserve(writes)) await reserveMayCommit.opened; };
  db.hooks.afterCommit = ({ writes }) => { if (isTombstone(writes)) reserveMayCommit.open(); };
  await assert.rejects(ledger.reserve(request('prevented')), { code: 'ADMISSION_UNAVAILABLE' });
  await db.idle();

  const { reservationId } = logs.find(entry => entry.outcome === 'abandoned');
  assert.equal(logs.find(entry => entry.outcome === 'abandoned').admission, 'prevented');
  assert.equal(db.read(`protectionReservations/${reservationId}`).status, 'abandoned');
  assert.equal(day(db).reservedMicros, 0);
  assert.deepEqual(control(db).activeReservationIds, []);
  assert.equal(db.read('protectionBudgets/month-2026-11'), undefined);
  // The marker holds nothing and cannot be reconciled into a refund.
  await assert.rejects(ledger.reconcile({ reservationId, terminalEvidence: EVIDENCE, now: NOW + LEASE_MS }), { code: 'RESERVATION_ABANDONED' });
});

test('an abandon retried after an unclear commit finds its own marker', { timeout: 5000 }, async () => {
  const { db, ledger, logs } = await setup({ transactionTimeoutMs: 20 });
  const reserveMayCommit = gate();
  db.hooks.beforeCommit = async ({ writes }) => { if (isReserve(writes)) await reserveMayCommit.opened; };
  db.hooks.afterCommit = ({ writes, attempt }) => {
    if (!isTombstone(writes)) return undefined;
    reserveMayCommit.open();
    return attempt === 1 ? 'retry' : undefined;
  };
  await assert.rejects(ledger.reserve(request('unclear-abandon')), { code: 'ADMISSION_UNAVAILABLE' });
  await db.idle();
  assert.equal(logs.find(entry => entry.event === 'reservation_outcome').admission, 'prevented');
  assert.equal(day(db).reservedMicros, 0);
  assert.deepEqual(control(db).activeReservationIds, []);
});

test('a failed abandon logs the reservation ID as a ledger failure', { timeout: 5000 }, async () => {
  const { db, ledger, logs } = await setup({ transactionTimeoutMs: 20 });
  const reserveMayCommit = gate();
  db.hooks.beforeCommit = async ({ writes }) => {
    if (isReserve(writes)) await reserveMayCommit.opened;
    if (isTombstone(writes)) throw new Error('Firestore outage');
  };
  await assert.rejects(ledger.reserve(request('abandon-failed')), { code: 'ADMISSION_UNAVAILABLE' });
  const failure = logs.find(entry => entry.outcome === 'abandon_failed');
  assert.equal(failure.code, 'ADMISSION_UNAVAILABLE');
  assert.equal(failure.reservationId, logs.find(entry => entry.outcome === 'rejected').reservationId);
  reserveMayCommit.open();
  await db.idle();
});

test('a policy rejection commits nothing and abandons nothing', async () => {
  const { db, ledger, logs } = await setup();
  await ledger.pause({ now: NOW });
  await assert.rejects(ledger.reserve(request('paused')), { code: 'GENERATION_PAUSED' });
  assert.equal([...db.store.keys()].some(path => path.startsWith('protectionReservations/')), false);
  assert.equal(logs.some(entry => entry.event === 'reservation_outcome'), false);
  assert.equal(logs.find(entry => entry.outcome === 'rejected').reservationId, undefined);
});

test('only a timeout or client failure abandons; a rejection decided in the transaction does not', async () => {
  const { db, ledger, logs } = await setup();
  // Decided inside the transaction: an invalid budget record. Nothing can have committed.
  db.write('protectionBudgets/day-2026-11-04', { reservedMicros: -1, settledMicros: 0 });
  await assert.rejects(ledger.reserve(request('invalid-state')), { code: 'ADMISSION_UNAVAILABLE' });
  assert.ok(logs.find(entry => entry.outcome === 'rejected').reservationId, 'Every unavailable rejection logs its ID');
  assert.equal([...db.store.keys()].some(path => path.startsWith('protectionReservations/')), false);
  assert.equal(logs.some(entry => entry.event === 'reservation_outcome'), false);
  // A client failure at commit: the commit may have landed, so the reservation is abandoned.
  db.write('protectionBudgets/day-2026-11-04', { reservedMicros: 0, settledMicros: 0 });
  db.hooks.beforeCommit = async ({ writes }) => { if (isReserve(writes)) throw new Error('connection reset'); };
  await assert.rejects(ledger.reserve(request('client-failure')), { code: 'ADMISSION_UNAVAILABLE' });
  assert.equal(logs.find(entry => entry.outcome === 'abandoned').admission, 'prevented');
});

test('reconcile refuses a reservation within its lease and accepts it after', async () => {
  const { db, ledger } = await setup();
  const reservation = await ledger.reserve(request('running'));
  await assert.rejects(ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: EVIDENCE, knownCostMicros: 0, now: NOW + LEASE_MS - 1 }),
    { code: 'RESERVATION_RUNNING' });
  assert.equal(db.read(`protectionReservations/${reservation.reservationId}`).status, 'active');
  assert.equal(day(db).reservedMicros, 1000);
  const result = await ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: EVIDENCE, knownCostMicros: 300, now: NOW + LEASE_MS });
  assert.equal(result.status, 'settled');
  assert.equal(day(db).settledMicros, 300);
  assert.deepEqual(control(db).activeReservationIds, []);
});

test('reconcile rejects empty, weak and credential-like evidence before any change', async () => {
  const { db, ledger } = await setup();
  const reservation = await ledger.reserve(request('evidence'));
  const weak = [
    undefined, '', '   ', 'ok', 'Done.', 'done done done done done done', 'checked it ok',
    'Terminated per provider. Bearer abc.def.ghi',
    'Token eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.sig was valid',
    'Provider key sk-abcdefghijklmnop1234 shows the call finished',
    'Pasted AIzaSyA1234567890abcdefghijklmnop from the console',
    'Request ended, reference Zm9vYmFyQmF6UXV4MTIzNDU2Nzg5MEFCQ0RFRkdISUpL',
    'x'.repeat(4097),
  ];
  for (const text of weak) {
    await assert.rejects(ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: text, now: NOW + LEASE_MS }),
      { code: 'EVIDENCE_REJECTED' }, `Rejected: ${String(text).slice(0, 40)}`);
  }
  assert.equal(db.read(`protectionReservations/${reservation.reservationId}`).status, 'active');
  for (const text of [EVIDENCE, 'Cloud Logging shows request 3f2a9c ended with HTTP 200 at 12:04 UTC.',
    'Checked commit 0123456789abcdef0123456789abcdef01234567 and its provider log.']) {
    assert.equal(evidenceAccepted(text), true, text);
  }
});

test('clear-overshoot needs paused admission and evidence, keeps accounting, and lets resume run', async () => {
  const { db, ledger } = await setup();
  await assert.rejects(ledger.clearOvershoot({ evidence: EVIDENCE, now: NOW }), { code: 'OVERSHOOT_NOT_SET' });
  const reservation = await ledger.reserve(request('overshoot'));
  await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(1500), now: NOW + 100 });
  assert.equal(control(db).overshoot, true);
  assert.equal(control(db).enabled, false);
  await assert.rejects(ledger.resume({ now: NOW + 200 }), { code: 'GENERATION_PAUSED' });
  await assert.rejects(ledger.clearOvershoot({ evidence: 'ok', now: NOW + 200 }), { code: 'EVIDENCE_REJECTED' });

  db.write('protectionControl/current', { ...control(db), enabled: true });
  await assert.rejects(ledger.clearOvershoot({ evidence: EVIDENCE, now: NOW + 200 }), { code: 'ADMISSION_NOT_PAUSED' });
  db.write('protectionControl/current', { ...control(db), enabled: false });

  const cleared = await ledger.clearOvershoot({ evidence: EVIDENCE, now: NOW + 300 });
  assert.equal(cleared.overshoot, false);
  assert.equal(cleared.enabled, false, 'Clearing never enables admission');
  assert.equal(control(db).overshootClearedAt, NOW + 300);
  assert.match(control(db).overshootEvidenceHash, /^[0-9a-f]{64}$/);
  assert.equal(day(db).settledMicros, 1500, 'Accounting history is kept');
  assert.equal((await ledger.resume({ now: NOW + 400 })).enabled, true);
});

test('status lists open reservations for the operator, including released uncertain ones, without caller keys', async () => {
  const { ledger, logs } = await setup();
  const active = await ledger.reserve(request('active'));
  const uncertain = await ledger.reserve(request('uncertain'));
  await ledger.settle({ reservationId: uncertain.reservationId, attempts: unknown(true), now: NOW + 10 });
  const held = await ledger.reserve(request('held'));
  await ledger.settle({ reservationId: held.reservationId, attempts: unknown(false), now: NOW + 10 });
  const settled = await ledger.reserve(request('settled'));
  await ledger.settle({ reservationId: settled.reservationId, attempts: complete(10), now: NOW + 10 });

  const report = await ledger.status({ now: NOW + LEASE_MS, details: true });
  const byId = Object.fromEntries(report.reservations.map(item => [item.reservationId, item]));
  assert.deepEqual(Object.keys(byId).sort(), [active.reservationId, uncertain.reservationId, held.reservationId].sort());
  assert.equal(byId[uncertain.reservationId].concurrencyReleased, true);
  assert.equal(byId[uncertain.reservationId].status, 'uncertain');
  assert.equal(byId[active.reservationId].leaseExpired, true);
  assert.equal(byId[active.reservationId].ageSeconds, LEASE_MS / 1000);
  assert.equal(report.reservationsTruncated, false);
  assert.equal(JSON.stringify(report).includes('callerKey'), false);
  assert.equal(report.uncertainReservations, 2);

  await ledger.status({ now: NOW + LEASE_MS, monitor: true });
  const monitor = logs.find(entry => entry.event === 'protection_monitor');
  assert.equal('reservations' in monitor, false, 'The monitor log stays numeric');
  assert.equal(JSON.stringify(monitor).includes(active.reservationId), false);
});

test('settlement log events carry the reservation ID', async () => {
  const { ledger, logs } = await setup();
  const reservation = await ledger.reserve(request('logged'));
  assert.equal(logs.find(entry => entry.outcome === 'accepted').reservationId, reservation.reservationId);
  await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(10), now: NOW + 10 });
  assert.equal(logs.find(entry => entry.event === 'reservation_outcome').reservationId, reservation.reservationId);
  await assert.rejects(ledger.settle({ reservationId: 'missing-reservation', attempts: complete(10), now: NOW + 10 }), { code: 'ADMISSION_UNAVAILABLE' });
  assert.deepEqual(logs.at(-1), { event: 'reservation_outcome', outcome: 'ADMISSION_UNAVAILABLE', reservationId: 'missing-reservation' });
});
