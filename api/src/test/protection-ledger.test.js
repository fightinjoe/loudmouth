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

// One provider attempt as src/protection/work.js records it; by default its outcome is unknown.
const attempt = overrides => ({ backend: 'gemini-3.5-flash-lite', knownCostMicros: 0, usageComplete: false, terminal: false,
  unresolved: true, inputBytes: 1000, maxOutputTokens: 100, boundMicros: 300, ...overrides });
const known = cost => attempt({ knownCostMicros: cost, usageComplete: true, terminal: true, unresolved: false });
const callerOf = (db, reservationId) => db.read(`protectionCallers/${db.read(`protectionReservations/${reservationId}`).callerKey}`);

test('settlement always releases the slots and charges each unknown attempt its own bound, marked estimated', async () => {
  const { db, ledger, logs } = await setup();
  const reservation = await ledger.reserve(request('estimated'));
  assert.equal(control(db).activeLeases[reservation.reservationId], NOW + LEASE_MS);
  const result = await ledger.settle({ reservationId: reservation.reservationId, now: NOW + 100, attempts: { items: [
    known(40),
    attempt({}), // a timed-out call: unresolved, no usage
    attempt({ knownCostMicros: 350, terminal: true, unresolved: false }), // a reported charge without complete usage
  ] } });
  assert.deepEqual([result.status, result.accountingState, result.concurrencyReleased, result.estimated], ['settled', 'settled', true, true]);
  assert.deepEqual([result.knownCostMicros, result.estimatedMicros, result.settledMicros], [40, 650, 690]);
  assert.deepEqual([day(db).reservedMicros, day(db).settledMicros], [0, 690]);
  assert.deepEqual(control(db).activeReservationIds, []);
  assert.deepEqual(control(db).activeLeases, {});
  assert.deepEqual(callerOf(db, reservation.reservationId).activeReservationIds, []);
  assert.deepEqual(callerOf(db, reservation.reservationId).activeLeases, {});
  assert.equal(control(db).uncertainReservationCount, 0);
  const event = logs.find(entry => entry.event === 'reservation_outcome');
  assert.deepEqual([event.outcome, event.estimated, event.estimatedMicros, event.settledMicros, event.overshoot], ['settled', true, 650, 690, false]);
  // Complete work stays exact and unmarked.
  const exact = await ledger.reserve(request('exact'));
  const settled = await ledger.settle({ reservationId: exact.reservationId, attempts: { items: [known(70)] }, now: NOW + 100 });
  assert.deepEqual([settled.settledMicros, settled.estimated, settled.estimatedMicros], [70, false, 0]);
});

test('an unknown outcome without a bound charges the whole reserve as an estimate', async () => {
  const { db, ledger } = await setup();
  for (const attempts of [unknown(false), unknown(true), { items: [attempt({ boundMicros: null })] }]) {
    const reservation = await ledger.reserve(request(`unbounded-${JSON.stringify(attempts).length}`));
    const result = await ledger.settle({ reservationId: reservation.reservationId, attempts, now: NOW + 100 });
    assert.deepEqual([result.status, result.concurrencyReleased, result.settledMicros, result.estimated], ['settled', true, 1000, true]);
  }
  assert.deepEqual([day(db).reservedMicros, day(db).settledMicros], [0, 3000]);
  assert.equal(control(db).enabled, true);
});

test('a bound above the reserve is an overshoot: it is charged in full and pauses admission', async () => {
  const { db, ledger, logs } = await setup();
  const reservation = await ledger.reserve(request('bound-overshoot'));
  await ledger.settle({ reservationId: reservation.reservationId, attempts: { items: [known(200), attempt({ boundMicros: 900 })] }, now: NOW + 100 });
  assert.equal(day(db).settledMicros, 1100);
  assert.deepEqual([control(db).overshoot, control(db).enabled, control(db).pauseReason], [true, false, 'RESERVATION_OVERSHOOT']);
  assert.equal(logs.find(entry => entry.event === 'reservation_outcome').overshoot, true);
});

test('a crashed request frees its slots when its lease ends, and later admissions settle its full reserve', async () => {
  const { db, ledger, logs } = await setup();
  const crashed = [];
  for (let i = 0; i < 4; i += 1) crashed.push((await ledger.reserve(request('crashed'))).reservationId);
  await assert.rejects(ledger.reserve(request('other', { now: NOW + LEASE_MS - 1 })), { code: 'GLOBAL_CAPACITY' });
  await assert.rejects(ledger.reserve(request('crashed', { now: NOW + LEASE_MS - 1 })), { code: 'CALLER_CONCURRENCY' });
  const later = NOW + LEASE_MS;
  const before = await ledger.status({ now: later });
  assert.deepEqual([before.activeReservations, before.staleReservations, before.uncertainReservations], [0, 4, 0]);
  // The same caller is admitted again: expired reservations count toward neither limit.
  const admitted = [(await ledger.reserve(request('crashed', { now: later }))).reservationId];
  const expiredEvent = logs.find(entry => entry.outcome === 'expired');
  assert.deepEqual([expiredEvent.reservationId, expiredEvent.estimated, expiredEvent.settledMicros, expiredEvent.estimatedMicros], [crashed[0], true, 1000, 1000]);
  const record = db.read(`protectionReservations/${crashed[0]}`);
  assert.deepEqual([record.status, record.settledBy, record.estimated, record.concurrencyReleased], ['settled', 'expire', true, true]);
  for (let i = 0; i < 3; i += 1) admitted.push((await ledger.reserve(request(`other-${i}`, { now: later }))).reservationId);
  await assert.rejects(ledger.reserve(request('fifth', { now: later })), { code: 'GLOBAL_CAPACITY' });
  // Each admission settled one expired reservation; nothing waited for an operator.
  assert.deepEqual(control(db).activeReservationIds, admitted);
  assert.deepEqual(Object.keys(control(db).activeLeases).sort(), [...admitted].sort());
  assert.deepEqual(callerOf(db, admitted[0]).activeReservationIds, [admitted[0]]);
  assert.deepEqual([day(db).reservedMicros, day(db).settledMicros], [4000, 4000]);
  const after = await ledger.status({ now: later });
  assert.deepEqual([after.activeReservations, after.staleReservations], [4, 0]);
  assert.equal(logs.filter(entry => entry.outcome === 'expired').length, 4);
});

test('a reservation listed without a lease time is read from its record and settled after its lease', async () => {
  const { db, ledger, logs } = await setup();
  const legacy = await ledger.reserve(request('legacy'));
  // The ledger before 2026-12-03 kept no lease times beside the IDs.
  db.write('protectionControl/current', { ...control(db), activeLeases: undefined });
  const callerPath = `protectionCallers/${legacy.callerKey}`;
  db.write(callerPath, { ...db.read(callerPath), activeLeases: undefined });
  for (let i = 0; i < 3; i += 1) await ledger.reserve(request(`filler-${i}`, { now: NOW + 1 }));
  await assert.rejects(ledger.reserve(request('blocked', { now: NOW + LEASE_MS - 1 })), { code: 'GLOBAL_CAPACITY' });
  await ledger.reserve(request('legacy', { now: NOW + LEASE_MS }));
  assert.equal(logs.find(entry => entry.outcome === 'expired').reservationId, legacy.reservationId);
  assert.equal(db.read(`protectionReservations/${legacy.reservationId}`).status, 'settled');
});

test('resume settles expired reservations before it enables admission', async () => {
  const { db, ledger } = await setup();
  const reservation = await ledger.reserve(request('before-resume'));
  await ledger.pause({ now: NOW + 10 });
  await assert.rejects(ledger.reserve(request('paused', { now: NOW + LEASE_MS })), { code: 'GENERATION_PAUSED' });
  assert.equal(db.read(`protectionReservations/${reservation.reservationId}`).status, 'active');
  assert.equal((await ledger.resume({ now: NOW + LEASE_MS })).enabled, true);
  const record = db.read(`protectionReservations/${reservation.reservationId}`);
  assert.deepEqual([record.status, record.estimated, record.settledMicros], ['settled', true, 1000]);
  assert.deepEqual(control(db).activeReservationIds, []);
});

test('reconcile replaces an estimate with a known cost after the lease, once', async () => {
  const { db, ledger } = await setup();
  const reservation = await ledger.reserve(request('replace-estimate'));
  await ledger.settle({ reservationId: reservation.reservationId, attempts: { items: [attempt({ boundMicros: 300 })] }, now: NOW + 100 });
  assert.equal(day(db).settledMicros, 300);
  const reconcile = (knownCostMicros, now) => ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: EVIDENCE, knownCostMicros, now });
  await assert.rejects(reconcile(120, NOW + LEASE_MS - 1), { code: 'RESERVATION_RUNNING' });
  assert.equal((await ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: EVIDENCE, now: NOW + LEASE_MS })).settledMicros, 300,
    'Without a cost the estimate stays');
  const result = await reconcile(120, NOW + LEASE_MS);
  assert.deepEqual([result.settledMicros, result.estimated, result.replacedEstimateMicros, result.reconciledAt], [120, false, 300, NOW + LEASE_MS]);
  assert.deepEqual([day(db).reservedMicros, day(db).settledMicros], [0, 120]);
  assert.equal(db.read('protectionBudgets/month-2026-11').settledMicros, 120);
  assert.equal((await reconcile(50, NOW + LEASE_MS + 1)).settledMicros, 120, 'A known cost is final');
  assert.equal(day(db).settledMicros, 120);
  // A known cost above the reserve is an overshoot.
  const second = await ledger.reserve(request('replace-overshoot'));
  await ledger.settle({ reservationId: second.reservationId, attempts: unknown(false), now: NOW + 100 });
  await ledger.reconcile({ reservationId: second.reservationId, terminalEvidence: EVIDENCE, knownCostMicros: 1500, now: NOW + LEASE_MS });
  assert.deepEqual([day(db).settledMicros, control(db).overshoot, control(db).enabled], [1620, true, false]);
});

test('reconcile without a cost after the lease settles the full reserve as an estimate', async () => {
  const { db, ledger } = await setup();
  const reservation = await ledger.reserve(request('no-cost'));
  const result = await ledger.reconcile({ reservationId: reservation.reservationId, terminalEvidence: EVIDENCE, now: NOW + LEASE_MS });
  assert.deepEqual([result.status, result.settledBy, result.settledMicros, result.estimated, result.concurrencyReleased], ['settled', 'operator', 1000, true, true]);
  assert.deepEqual([day(db).reservedMicros, day(db).settledMicros], [0, 1000]);
  assert.deepEqual(control(db).activeReservationIds, []);
});

test('status separates running and stale reservations and lists legacy uncertain ones, without caller keys', async () => {
  const { db, ledger, logs } = await setup();
  const stale = await ledger.reserve(request('stale'));
  const running = await ledger.reserve(request('running', { now: NOW + LEASE_MS - 1000 }));
  const settled = await ledger.reserve(request('settled'));
  await ledger.settle({ reservationId: settled.reservationId, attempts: complete(10), now: NOW + 10 });
  // A record the ledger left uncertain before 2026-12-03, with its slot already released.
  const legacy = { ...db.read(`protectionReservations/${settled.reservationId}`), status: 'uncertain', accountingState: 'reserved',
    concurrencyReleased: true, knownCostMicros: 125, deleteAfter: null };
  for (const key of ['estimated', 'estimatedMicros', 'settledMicros', 'settledBy', 'updatedAt']) delete legacy[key];
  db.write('protectionReservations/legacy-uncertain', legacy);
  db.write('protectionBudgets/day-2026-11-04', { ...day(db), reservedMicros: day(db).reservedMicros + 1000 });
  db.write('protectionBudgets/month-2026-11', { ...db.read('protectionBudgets/month-2026-11'), reservedMicros: db.read('protectionBudgets/month-2026-11').reservedMicros + 1000 });
  db.write('protectionControl/current', { ...control(db), uncertainReservationCount: 1 });

  const report = await ledger.status({ now: NOW + LEASE_MS, details: true });
  const byId = Object.fromEntries(report.reservations.map(item => [item.reservationId, item]));
  assert.deepEqual(Object.keys(byId).sort(), [stale.reservationId, running.reservationId, 'legacy-uncertain'].sort());
  assert.equal(byId[stale.reservationId].leaseExpired, true);
  assert.equal(byId[stale.reservationId].ageSeconds, LEASE_MS / 1000);
  assert.equal(byId[running.reservationId].leaseExpired, false);
  assert.deepEqual([byId['legacy-uncertain'].status, byId['legacy-uncertain'].concurrencyReleased], ['uncertain', true]);
  assert.deepEqual([report.activeReservations, report.staleReservations, report.uncertainReservations], [1, 1, 1]);
  assert.equal(report.reservationsTruncated, false);
  assert.equal(JSON.stringify(report).includes('callerKey'), false);

  // The legacy record still reconciles; without a cost it settles at its full reserve as an estimate.
  const closed = await ledger.reconcile({ reservationId: 'legacy-uncertain', terminalEvidence: EVIDENCE, now: NOW + LEASE_MS });
  assert.deepEqual([closed.status, closed.settledMicros, closed.estimated], ['settled', 1000, true]);
  assert.equal(control(db).uncertainReservationCount, 0);

  const before = logs.length;
  await ledger.status({ now: NOW + LEASE_MS });
  assert.equal(logs.length, before, 'status writes no log');
});

test('an expiry sweep that fails is logged as a ledger failure and does not refuse the admission', async () => {
  const { db, ledger, logs } = await setup();
  const crashed = await ledger.reserve(request('crashed'));
  db.hooks.beforeCommit = async ({ writes }) => {
    if (writes.some(write => write.path === `protectionReservations/${crashed.reservationId}`)) throw new Error('Firestore outage');
  };
  const admitted = await ledger.reserve(request('next', { now: NOW + LEASE_MS }));
  assert.ok(admitted.reservationId);
  assert.deepEqual(logs.find(entry => entry.outcome === 'expire_failed'),
    { event: 'reservation_outcome', outcome: 'expire_failed', code: 'ADMISSION_UNAVAILABLE', reservationId: crashed.reservationId });
  db.hooks.beforeCommit = undefined;
  await ledger.reserve(request('after', { now: NOW + LEASE_MS }));
  assert.equal(db.read(`protectionReservations/${crashed.reservationId}`).status, 'settled');
});

test('an accepted admission logs the days left on the pricing verification, for the pricing-expiry alert', async () => {
  const { ledger, logs } = await setup();
  const accepted = () => logs.filter(entry => entry.event === 'ledger_outcome' && entry.outcome === 'accepted').at(-1);
  // 7 days and 6 hours left: rounded down to a tenth of a day.
  await ledger.reserve(request('pricing', { workPlan: { ...plan, pricingExpiresAt: NOW + 7.25 * 86_400_000 } }));
  assert.equal(accepted().pricingDaysLeft, 7.2);
  await ledger.reserve(request('pricing-2', { workPlan: { ...plan, pricingExpiresAt: NOW + 3_600_000 } }));
  assert.equal(accepted().pricingDaysLeft, 0);
  // A plan without an expiry (the local launcher) logs no field rather than a wrong one.
  await ledger.reserve(request('pricing-3'));
  assert.equal('pricingDaysLeft' in accepted(), false);
});

test('apply-limits writes the code limits to an existing control document only while paused', async () => {
  const { db, ledger } = await setup();
  // A control document from before the alpha limits, with spend this month.
  const before = db.read('protectionControl/current');
  db.write('protectionControl/current', { ...before, monthlyLimitMicros: 200_000_000, callerDailyWeight: 999 });
  await assert.rejects(ledger.applyLimits({ now: NOW }), { code: 'ADMISSION_NOT_PAUSED' });
  await ledger.pause({ now: NOW });
  const applied = await ledger.applyLimits({ now: NOW + 1 });
  const control = db.read('protectionControl/current');
  assert.deepEqual([control.dailyLimitMicros, control.monthlyLimitMicros, control.globalConcurrency, control.callerConcurrency, control.callerDailyWeight],
    [10_000_000, 50_000_000, 4, 4, 300]);
  assert.equal(control.limitsAppliedAt, NOW + 1);
  assert.equal(control.enabled, false);
  assert.equal(control.pricingVersion, before.pricingVersion);
  assert.equal(applied.monthlyLimitMicros, 50_000_000);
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

test('an accepted admission logs the daily and monthly ceiling use including its own reserve', async () => {
  const { db, ledger, logs } = await setup();
  // Earlier spend this day and month: 4.0 of the 10 dollars a day and 24 of the 50 a month.
  db.write('protectionBudgets/day-2026-11-04', { reservedMicros: 0, settledMicros: 4_000_000 });
  db.write('protectionBudgets/month-2026-11', { reservedMicros: 0, settledMicros: 24_000_000 });
  const big = { ...plan, reserveMicros: 1_000_000 };
  const first = await ledger.reserve(request('budget', { workPlan: big }));
  const accepted = logs.filter(entry => entry.event === 'ledger_outcome' && entry.outcome === 'accepted');
  assert.deepEqual([accepted[0].dailyUtilization, accepted[0].monthlyUtilization], [0.5, 0.5]);
  // A settlement below the reserve lowers use; the next admission reports the new level.
  await ledger.settle({ reservationId: first.reservationId, attempts: complete(0), now: NOW + 10 });
  await ledger.reserve(request('budget', { workPlan: big }));
  const second = logs.filter(entry => entry.event === 'ledger_outcome' && entry.outcome === 'accepted')[1];
  assert.deepEqual([second.dailyUtilization, second.monthlyUtilization], [0.5, 0.5]);
  // A rejection carries no utilization; the GLOBAL_BUDGET code is the 100% signal.
  db.write('protectionBudgets/day-2026-11-04', { reservedMicros: 1_000_000, settledMicros: 9_000_000 });
  await assert.rejects(ledger.reserve(request('budget-2', { workPlan: big })), { code: 'GLOBAL_BUDGET' });
  const rejected = logs.at(-1);
  assert.equal(rejected.code, 'GLOBAL_BUDGET');
  assert.equal('dailyUtilization' in rejected, false);
});

test('the ledger admits every route that has a body limit, including /topics', async () => {
  const { BODY_LIMITS } = require('../protection/body');
  const { ledger } = await setup();
  for (const route of Object.keys(BODY_LIMITS)) {
    const reservation = await ledger.reserve(request(`caller-${route}`, { path: route }));
    assert.equal(reservation.route, route);
    await ledger.settle({ reservationId: reservation.reservationId, attempts: complete(0), now: NOW + 10 });
  }
});
