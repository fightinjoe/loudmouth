'use strict';

const { createHash, randomUUID } = require('node:crypto');

const DAY_MS = 86_400_000;
const LEASE_MS = 330_000;
// One accepted admission settles at most this many expired reservations, so a burst after a crash adds
// few transactions on the control document; later admissions (or `resume`) settle the rest.
const SWEEP_LIMIT = 1;
const RETENTION_MS = 35 * DAY_MS;
// Operator status lists at most this many open reservations.
const STATUS_LIST_LIMIT = 50;
const ROUTES = new Set(['/context', '/topics', '/phrasebook-title', '/phrasebook', '/phrase-breakdown', '/phrasebook-image']);
const LIMIT_KEYS = ['dailyLimitMicros', 'monthlyLimitMicros', 'globalConcurrency', 'callerConcurrency', 'callerDailyWeight'];
// The alpha limits (owner, 2026-12-10). `init` writes them to a new control document; `applyLimits`
// (`protection-admin.js apply-limits`) writes them to an existing one.
const DEFAULT_CONTROL = Object.freeze({
  enabled: false,
  dailyLimitMicros: 10_000_000,
  monthlyLimitMicros: 50_000_000,
  globalConcurrency: 4,
  callerConcurrency: 4,
  callerDailyWeight: 300,
  activeReservationIds: [],
  // Lease expiry time per listed reservation ID, so admission can skip expired ones without reads.
  activeLeases: {},
  uncertainReservationCount: 0,
});

class ProtectionError extends Error {
  constructor(code, status, retryAfterSeconds = 30) {
    const messages = {
      GENERATION_PAUSED: 'Online generation is paused.',
      GLOBAL_CAPACITY: 'Generation is temporarily at capacity.',
      GLOBAL_BUDGET: 'The generation allowance is currently exhausted.',
      CALLER_QUOTA: 'Your daily generation allowance is exhausted.',
      CALLER_CONCURRENCY: 'Please wait for your current generation to finish.',
      ADMISSION_UNAVAILABLE: 'Generation admission is temporarily unavailable.',
      // Operator errors. These messages are fixed and never echo operator input.
      EVIDENCE_REJECTED: 'Evidence must name its source in at least 20 characters and 3 different words, and must not contain credentials.',
      RESERVATION_RUNNING: 'The reservation lease has not expired, so its request can still be running.',
      RESERVATION_ABANDONED: 'The reservation was abandoned at admission and holds nothing.',
      OVERSHOOT_NOT_SET: 'No overshoot is recorded.',
      ADMISSION_NOT_PAUSED: 'Pause admission before clearing the overshoot.',
    };
    super(messages[code] || messages.ADMISSION_UNAVAILABLE);
    this.name = 'ProtectionError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const integer = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => integer(value) && value > 0;
const idsValid = value => Array.isArray(value) && value.every(id => typeof id === 'string' && id.length > 0) && new Set(value).size === value.length;
const unavailable = () => new ProtectionError('ADMISSION_UNAVAILABLE', 503);
// A timeout or client failure does not show whether the transaction committed.
// A rejection thrown on purpose inside a transaction always means it did not.
const commitUnknown = () => Object.assign(unavailable(), { commitUnknown: true });

// Operator evidence is stored only as a hash, but the text stays in shell history.
// It must say something checkable and must not carry credentials.
const CREDENTIAL_PATTERNS = [
  /\beyJ[A-Za-z0-9_-]{10,}/, // JWT or Firebase token
  /\bbearer\s/i,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/, // provider API keys
  /\bAIza[0-9A-Za-z_-]{20,}/, // Google API keys
];
function evidenceAccepted(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 20 || text.length > 4096) return false;
  const words = new Set((trimmed.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []));
  if (words.size < 3) return false;
  if (CREDENTIAL_PATTERNS.some(pattern => pattern.test(trimmed))) return false;
  // A long random run with mixed case and digits is a secret, not a reference.
  // Lowercase hex such as a commit hash stays allowed.
  return !(trimmed.match(/[A-Za-z0-9_+/=-]{40,}/g) || [])
    .some(run => /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run));
}
function requireEvidence(text) {
  if (!evidenceAccepted(text)) throw new ProtectionError('EVIDENCE_REJECTED', 400);
  return createHash('sha256').update(text).digest('hex');
}

function windows(now) {
  const date = new Date(now);
  const day = date.toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  return {
    day,
    month,
    dayKey: `day-${day}`,
    monthKey: `month-${month}`,
    dayEnd: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1),
    monthEnd: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1),
  };
}

function validControl(control) {
  return control && typeof control.enabled === 'boolean'
    && LIMIT_KEYS.every(key => positive(control[key]))
    && control.globalConcurrency <= 4 && control.callerConcurrency <= 4
    && idsValid(control.activeReservationIds) && leasesValid(control.activeLeases)
    && typeof control.pricingVersion === 'string' && control.pricingVersion.length > 0;
}

function readBudget(snapshot) {
  const value = snapshot.exists ? snapshot.data() : { reservedMicros: 0, settledMicros: 0 };
  if (!integer(value.reservedMicros) || !integer(value.settledMicros)
    || !integer(value.reservedMicros + value.settledMicros)) throw unavailable();
  return value;
}

function budgetWrite(value, windowEnd) {
  return { ...value, windowEnd, deleteAfter: value.reservedMicros === 0 ? new Date(windowEnd + RETENTION_MS) : null };
}

// What settlement charges for the work a request did. An attempt with complete usage that ended
// (terminal, not unresolved) is charged its known cost. Any other attempt is charged its own upper
// bound (`boundMicros`, recorded by src/protection/work.js when it started), or its known part if
// that is larger. An attempt without a bound makes the charge unbounded: the whole reserve.
// `attempts` is the work snapshot ({ items, ... }), a list of attempts, or one attempt.
function chargeFor(attempts) {
  const items = Array.isArray(attempts) ? attempts : Array.isArray(attempts?.items) ? attempts.items : [attempts || {}];
  let knownMicros = 0;
  let estimatedMicros = 0;
  let unbounded = false;
  for (const item of items) {
    const known = integer(item?.knownCostMicros) ? item.knownCostMicros : 0;
    if (item?.usageComplete === true && item.terminal === true && item.unresolved !== true && integer(item.knownCostMicros)) {
      knownMicros += known;
    } else if (integer(item?.boundMicros)) {
      estimatedMicros += Math.max(known, item.boundMicros);
    } else {
      knownMicros += known;
      unbounded = true;
    }
  }
  return { knownMicros, estimatedMicros, unbounded };
}

// Reservation IDs whose lease has expired. Lease times sit beside the IDs (`activeLeases`), so
// admission needs no extra reads; only an ID listed without one (written before 2026-12-03) is read.
function expiredIds(ids, leases, at, records = new Map()) {
  return ids.filter(id => {
    const lease = Number.isFinite(leases?.[id]) ? leases[id] : records.get(id)?.leaseExpiresAt;
    return Number.isFinite(lease) && lease <= at;
  });
}
const leasesValid = value => value === undefined || (value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.values(value).every(Number.isFinite));
const without = (leases, id) => Object.fromEntries(Object.entries(leases || {}).filter(([key]) => key !== id));

/** The injected db is a server Firestore client; never a browser SDK. */
function createLedger({ db, projectId, pricing = () => ({ valid: false }), clock = Date.now,
  logger = entry => console.log(JSON.stringify(entry)), idGenerator = randomUUID, transactionTimeoutMs = 4500,
  abandonTimeoutMs = 3000 } = {}) {
  if (!db || typeof projectId !== 'string' || !projectId.trim()) throw new Error('An explicit projectId and Firestore client are required.');
  const controlRef = db.collection('protectionControl').doc('current');
  const budgets = db.collection('protectionBudgets');
  const callers = db.collection('protectionCallers');
  const reservations = db.collection('protectionReservations');

  function timestamp(value) {
    const result = value === undefined ? clock() : value instanceof Date ? value.getTime() : value;
    if (!Number.isFinite(result) || result < 0 || result > 8.64e15) throw unavailable();
    return result;
  }

  function emit(entry) {
    // Monitoring must not change the outcome of a committed transaction.
    try { logger(entry); } catch { /* Admission state remains authoritative. */ }
  }

  async function transaction(operation, timeoutMs = transactionTimeoutMs) {
    let timer;
    try {
      // A timed-out transaction may still commit. A timed-out reserve is abandoned
      // (see `abandon`); its caller never receives admission and starts no provider work.
      return await Promise.race([
        db.runTransaction(operation, { maxAttempts: 3 }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(commitUnknown()), timeoutMs); }),
      ]);
    } catch (error) {
      if (error instanceof ProtectionError) throw error;
      throw commitUnknown();
    } finally {
      clearTimeout(timer);
    }
  }

  async function reserve({ uid, path, workPlan, now } = {}) {
    const startedAt = timestamp(now);
    const reservationId = idGenerator();
    const window = windows(startedAt);
    if (typeof uid !== 'string' || uid.length === 0 || uid.length > 128 || !ROUTES.has(path)
      || !workPlan || !positive(workPlan.weight) || !positive(workPlan.reserveMicros)
      || !positive(workPlan.maxAttempts) || !positive(workPlan.deadlineMs) || workPlan.deadlineMs > 245_000
      || typeof workPlan.pricingVersion !== 'string' || !workPlan.pricingVersion) throw unavailable();
    const callerKey = createHash('sha256').update(projectId).update('\0').update(uid).digest('hex');
    const callerRef = callers.doc(callerKey);
    const reservationRef = reservations.doc(reservationId);
    // Reservations whose lease expired, seen by the last transaction attempt; settled after acceptance.
    let expired = [];
    // Share of the daily and monthly ceilings used once this reservation is counted, for the budget alerts.
    let usage = {};
    try {
      const reservation = await transaction(async tx => {
        expired = [];
        usage = {};
        const [controlSnap, daySnap, monthSnap, callerSnap, priorSnap] = await tx.getAll(
          controlRef, budgets.doc(window.dayKey), budgets.doc(window.monthKey), callerRef, reservationRef,
        );
        if (priorSnap.exists) {
          const prior = priorSnap.data();
          if (prior.callerKey !== callerKey || prior.route !== path || prior.status !== 'active'
            || prior.pricingVersion !== workPlan.pricingVersion || prior.reservedMicros !== workPlan.reserveMicros) throw unavailable();
          return { ...workPlan, ...prior, reservationId };
        }
        const control = controlSnap.exists ? controlSnap.data() : null;
        if (!validControl(control)) throw new ProtectionError('GENERATION_PAUSED', 503);
        const caller = callerSnap.exists ? callerSnap.data() : { day: window.day, usedWeight: 0, activeReservationIds: [] };
        if (!integer(caller.usedWeight) || !idsValid(caller.activeReservationIds) || !leasesValid(caller.activeLeases)) throw unavailable();
        const controlLeases = control.activeLeases || {};
        const callerLeases = caller.activeLeases || {};
        // An ID listed without a lease time predates them: read its record (only until it is settled).
        const unknown = [...new Set([...control.activeReservationIds.filter(id => !Number.isFinite(controlLeases[id])),
          ...caller.activeReservationIds.filter(id => !Number.isFinite(callerLeases[id]))])];
        const records = new Map(unknown.length ? (await tx.getAll(...unknown.map(id => reservations.doc(id))))
          .filter(snapshot => snapshot.exists).map(snapshot => [snapshot.id, snapshot.data()]) : []);
        // A reservation whose lease has expired no longer counts toward concurrency: its request has ended.
        expired = expiredIds(control.activeReservationIds, controlLeases, startedAt, records);
        if (!control.enabled || control.pricingVersion !== workPlan.pricingVersion) throw new ProtectionError('GENERATION_PAUSED', 503);
        const day = readBudget(daySnap);
        const month = readBudget(monthSnap);
        const usedWeight = caller.day === window.day ? caller.usedWeight : 0;
        if (usedWeight + workPlan.weight > control.callerDailyWeight) {
          throw new ProtectionError('CALLER_QUOTA', 429, Math.max(1, Math.ceil((window.dayEnd - startedAt) / 1000)));
        }
        const callerRunning = caller.activeReservationIds.length - expiredIds(caller.activeReservationIds, callerLeases, startedAt, records).length;
        if (callerRunning >= control.callerConcurrency) throw new ProtectionError('CALLER_CONCURRENCY', 429);
        if (control.activeReservationIds.length - expired.length >= control.globalConcurrency) throw new ProtectionError('GLOBAL_CAPACITY', 503);
        const dailyExceeded = day.reservedMicros + day.settledMicros + workPlan.reserveMicros > control.dailyLimitMicros;
        const monthlyExceeded = month.reservedMicros + month.settledMicros + workPlan.reserveMicros > control.monthlyLimitMicros;
        if (dailyExceeded || monthlyExceeded) {
          const boundary = monthlyExceeded ? window.monthEnd : window.dayEnd;
          throw new ProtectionError('GLOBAL_BUDGET', 503, Math.max(1, Math.ceil((boundary - startedAt) / 1000)));
        }
        // Only an admission raises spend: a settlement releases its reserve and charges at most that
        // (more is an overshoot, which pauses admission), so the accepted log carries the peak use.
        usage = {
          dailyUtilization: (day.reservedMicros + day.settledMicros + workPlan.reserveMicros) / control.dailyLimitMicros,
          monthlyUtilization: (month.reservedMicros + month.settledMicros + workPlan.reserveMicros) / control.monthlyLimitMicros,
        };
        const leaseExpiresAt = startedAt + LEASE_MS;
        const record = {
          callerKey, route: path, weight: workPlan.weight, pricingVersion: workPlan.pricingVersion,
          dayKey: window.dayKey, monthKey: window.monthKey, dayEnd: window.dayEnd, monthEnd: window.monthEnd,
          reservedMicros: workPlan.reserveMicros, knownCostMicros: null,
          status: 'active', concurrencyReleased: false, accountingState: 'reserved',
          createdAt: startedAt, leaseExpiresAt, deleteAfter: null,
        };
        tx.create(reservationRef, record);
        tx.set(budgets.doc(window.dayKey), budgetWrite({ ...day, reservedMicros: day.reservedMicros + workPlan.reserveMicros }, window.dayEnd));
        tx.set(budgets.doc(window.monthKey), budgetWrite({ ...month, reservedMicros: month.reservedMicros + workPlan.reserveMicros }, window.monthEnd));
        tx.set(callerRef, {
          day: window.day, usedWeight: usedWeight + workPlan.weight,
          activeReservationIds: [...caller.activeReservationIds, reservationId],
          activeLeases: { ...callerLeases, [reservationId]: leaseExpiresAt }, deleteAfter: null,
        });
        tx.update(controlRef, { activeReservationIds: [...control.activeReservationIds, reservationId],
          activeLeases: { ...controlLeases, [reservationId]: leaseExpiresAt } });
        return { ...workPlan, ...record, reservationId };
      });
      // Days until the pricing verification expires and every request is refused (PRICING_VERIFIED_AT plus
      // 30 days, src/protection/policy.js), rounded down to a tenth, for the pricing-expiry alert.
      const pricing = Number.isFinite(workPlan.pricingExpiresAt)
        ? { pricingDaysLeft: Math.floor((workPlan.pricingExpiresAt - startedAt) / DAY_MS * 10) / 10 } : {};
      emit({ event: 'ledger_outcome', route: path, outcome: 'accepted', reservationId, reservedMicros: workPlan.reserveMicros, ...usage, ...pricing, at: clock(), durationMs: Math.max(0, clock() - startedAt) });
      await sweep(expired, startedAt);
      return reservation;
    } catch (error) {
      const code = error.code || 'ADMISSION_UNAVAILABLE';
      // Every unavailable rejection logs its ID. A rejection decided inside the transaction commits
      // nothing; a timeout or client failure may still commit (a late or unclear commit), so only
      // that reservation is abandoned. durationMs is the admission decision, before the abandon step.
      emit({ event: 'ledger_outcome', route: path, outcome: 'rejected', code, ...(code === 'ADMISSION_UNAVAILABLE' ? { reservationId } : {}), durationMs: Math.max(0, clock() - startedAt) });
      if (error.commitUnknown === true) await abandon({ reservationId, callerKey, createdAt: startedAt, route: path });
      throw error;
    }
  }

  // Settles reservations whose lease expired without a settlement (the process died, or its settlement
  // failed): the slot is released and the full reserve is charged as an estimate, with no operator.
  // An accepted admission runs it after its decision is logged, before its provider work starts.
  const sweeping = new Set();
  async function sweep(ids, at, limit = SWEEP_LIMIT) {
    let settled = 0;
    let failed = 0;
    const maxFailures = Math.max(limit, 3);
    for (const reservationId of ids) {
      if (settled >= limit || failed >= maxFailures) break;
      if (sweeping.has(reservationId)) continue;
      sweeping.add(reservationId);
      try {
        const result = await finishTransaction({ reservationId, mode: 'expire', finishedAt: Math.max(at, timestamp()) });
        if (result.finished) {
          settled += 1;
          emit(outcomeEvent(result, 'expired'));
        }
      } catch (error) {
        failed += 1;
        emit({ event: 'reservation_outcome', outcome: 'expire_failed', code: 'ADMISSION_UNAVAILABLE', reservationId,
          ...(error.code === 'RESERVATION_RUNNING' ? { reason: 'RESERVATION_RUNNING' } : {}) });
      } finally {
        sweeping.delete(reservationId);
      }
    }
  }

  function outcomeEvent(result, outcome = result.status) {
    return { event: 'reservation_outcome', route: result.route, outcome, reservationId: result.reservationId,
      accountingState: result.accountingState, concurrencyReleased: result.concurrencyReleased,
      reservedMicros: result.reservedMicros, knownCostMicros: result.knownCostMicros,
      estimatedMicros: result.estimatedMicros ?? 0, settledMicros: result.settledMicros ?? result.knownCostMicros,
      estimated: result.estimated === true, at: clock(),
      overshoot: (result.settledMicros ?? result.knownCostMicros) > result.reservedMicros };
  }

  // The ID of a failed reserve never reaches its caller, so no provider work runs under it and
  // zero is its true cost. One transaction either releases a reservation that did commit, or
  // writes an `abandoned` marker that makes a later commit of it fail (reserve rejects any prior
  // record that is not active). Firestore serializes the two on the reservation document.
  async function abandon({ reservationId, callerKey, createdAt, route }) {
    try {
      const result = await finishTransaction({ reservationId, mode: 'abandon', abandon: { callerKey, createdAt },
        outcome: { knownCostMicros: 0, usageComplete: true, terminal: true, unresolved: false }, finishedAt: timestamp() });
      emit({ event: 'reservation_outcome', route, outcome: 'abandoned', admission: result.abandonOutcome, reservationId });
    } catch {
      // An abandon that fails leaves a committed reservation listed; its lease expires and the next
      // admission settles it (`sweep`). The operator can correct its estimate to zero with `reconcile`.
      emit({ event: 'reservation_outcome', route, outcome: 'abandon_failed', code: 'ADMISSION_UNAVAILABLE', reservationId });
    }
  }

  // The one transaction that closes a reservation. Modes:
  // - `settle`: the request ended. Its slots are released and its money settled, known costs as they
  //   are and unknown ones at their bound (`chargeFor`), marked `estimated`. Nothing stays uncertain.
  // - `abandon`: a timed-out admission, at zero cost, with its caller weight refunded.
  // - `expire`: the lease ended without a settlement; the full reserve is charged as an estimate.
  // - `operator`: `reconcile` with evidence, after the lease. A known cost settles the reservation or
  //   replaces an earlier estimate; without one the full reserve is charged as an estimate.
  async function finishTransaction({ reservationId, mode, outcome, finishedAt, knownCostMicros, evidenceHash, abandon: abandoning }) {
    const operator = mode === 'operator';
    return transaction(async tx => {
      const ref = reservations.doc(reservationId);
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) {
        if (!abandoning) throw unavailable();
        tx.create(ref, { status: 'abandoned', accountingState: 'none', createdAt: abandoning.createdAt,
          abandonedAt: finishedAt, deleteAfter: new Date(finishedAt + RETENTION_MS) });
        return { status: 'abandoned', reservationId, abandonOutcome: 'prevented' };
      }
      const record = snapshot.data();
      if (record.status === 'abandoned') {
        if (abandoning) return { ...record, reservationId, abandonOutcome: 'prevented' };
        if (operator) throw new ProtectionError('RESERVATION_ABANDONED', 409);
        throw unavailable();
      }
      // Abandon only this caller's fresh admission; never any other record.
      if (abandoning && (record.status !== 'active' || record.accountingState !== 'reserved'
        || record.callerKey !== abandoning.callerKey || record.createdAt !== abandoning.createdAt)) {
        return { ...record, reservationId, abandonOutcome: 'none' };
      }
      // Within its lease the request can still be running and billing: never close it from outside.
      const leaseEnded = Number.isFinite(record.leaseExpiresAt) && finishedAt >= record.leaseExpiresAt;
      if (record.accountingState === 'settled') {
        if (!(operator && knownCostMicros !== undefined && record.estimated === true)) return { ...record, reservationId };
        if (!leaseEnded) throw new ProtectionError('RESERVATION_RUNNING', 409);
        return replaceEstimate(tx, ref, record, { reservationId, knownCostMicros, finishedAt, evidenceHash });
      }
      // Operator reconciliation is authoritative over a process waking up late.
      if (!operator && record.reconciledAt !== undefined) return { ...record, reservationId };
      if (operator && record.reconciledAt !== undefined && knownCostMicros === undefined) return { ...record, reservationId };
      if ((operator || mode === 'expire') && !leaseEnded) throw new ProtectionError('RESERVATION_RUNNING', 409);
      if (record.accountingState !== 'reserved' || !positive(record.reservedMicros)
        || !Number.isFinite(record.dayEnd) || !Number.isFinite(record.monthEnd)) throw unavailable();
      const callerRef = callers.doc(record.callerKey);
      const [controlSnap, callerSnap, daySnap, monthSnap] = await tx.getAll(controlRef, callerRef, budgets.doc(record.dayKey), budgets.doc(record.monthKey));
      const control = controlSnap.exists ? controlSnap.data() : null;
      const caller = callerSnap.exists ? callerSnap.data() : null;
      if (!control || !idsValid(control.activeReservationIds)
        || (!record.concurrencyReleased && (!caller || !idsValid(caller.activeReservationIds)))) throw unavailable();
      if (!record.concurrencyReleased && (!control.activeReservationIds.includes(reservationId)
        || !caller.activeReservationIds.includes(reservationId))) throw unavailable();
      const day = readBudget(daySnap);
      const month = readBudget(monthSnap);
      if (day.reservedMicros < record.reservedMicros || month.reservedMicros < record.reservedMicros) throw unavailable();
      // The charge: known costs, plus bounds for unknown ones, or the whole reserve when unbounded.
      const earlier = integer(record.knownCostMicros) ? record.knownCostMicros : 0;
      let knownPart;
      let estimatedMicros;
      let estimated;
      if (operator && knownCostMicros !== undefined) {
        knownPart = Math.max(earlier, knownCostMicros);
        estimatedMicros = 0;
        estimated = false;
      } else if (mode === 'settle' || mode === 'abandon') {
        const charge = chargeFor(outcome);
        knownPart = Math.max(earlier, charge.knownMicros);
        estimatedMicros = charge.unbounded ? Math.max(record.reservedMicros - knownPart, charge.estimatedMicros, 0) : charge.estimatedMicros;
        estimated = charge.unbounded || estimatedMicros > 0;
      } else {
        // An expired lease or an operator without a cost: the whole reserve, as an estimate.
        knownPart = earlier;
        estimatedMicros = Math.max(0, record.reservedMicros - earlier);
        estimated = true;
      }
      const settledMicros = knownPart + estimatedMicros;
      if (!integer(settledMicros)) throw unavailable();
      const update = budget => {
        const settled = budget.settledMicros + settledMicros;
        if (!integer(settled)) throw unavailable();
        return { ...budget, reservedMicros: budget.reservedMicros - record.reservedMicros, settledMicros: settled };
      };
      tx.set(budgets.doc(record.dayKey), budgetWrite(update(day), record.dayEnd));
      tx.set(budgets.doc(record.monthKey), budgetWrite(update(month), record.monthEnd));
      // Records left `uncertain` by the ledger before 2026-12-03 are counted until they close.
      const uncertainReservationCount = Math.max(0, (control.uncertainReservationCount || 0) - (record.status === 'uncertain' ? 1 : 0));
      const controlUpdate = {};
      if (uncertainReservationCount !== (control.uncertainReservationCount || 0)) controlUpdate.uncertainReservationCount = uncertainReservationCount;
      // An abandoned admission ran no work, so its weight goes back, but only into the day that
      // charged it: after the caller's day changed, the new day's count is left alone.
      const weightRefunded = abandoning && caller && caller.day === record.dayKey.slice('day-'.length)
        && positive(record.weight) && integer(caller.usedWeight) ? Math.min(record.weight, caller.usedWeight) : 0;
      // The request has ended (or its lease has), so its slots are always released here.
      if (!record.concurrencyReleased) {
        controlUpdate.activeReservationIds = control.activeReservationIds.filter(id => id !== reservationId);
        controlUpdate.activeLeases = without(control.activeLeases, reservationId);
        const activeReservationIds = caller.activeReservationIds.filter(id => id !== reservationId);
        const callerDayEnd = windows(Date.parse(`${caller.day}T00:00:00Z`)).dayEnd;
        tx.update(callerRef, { activeReservationIds, activeLeases: without(caller.activeLeases, reservationId),
          ...(weightRefunded ? { usedWeight: caller.usedWeight - weightRefunded } : {}),
          deleteAfter: activeReservationIds.length ? null : new Date(callerDayEnd + RETENTION_MS) });
      }
      if (settledMicros > record.reservedMicros) Object.assign(controlUpdate, overshootUpdate());
      if (Object.keys(controlUpdate).length) tx.update(controlRef, controlUpdate);
      const updated = {
        ...record,
        knownCostMicros: knownPart,
        estimatedMicros,
        settledMicros,
        estimated,
        status: 'settled',
        accountingState: 'settled',
        settledBy: mode,
        concurrencyReleased: true,
        updatedAt: finishedAt,
        deleteAfter: new Date(Math.max(record.monthEnd, finishedAt) + RETENTION_MS),
        ...(operator ? { reconciledAt: finishedAt, terminalEvidenceHash: evidenceHash } : {}),
        ...(abandoning ? { abandonedAt: finishedAt, weightRefunded } : {}),
      };
      tx.set(ref, updated);
      return { ...updated, reservationId, finished: true, ...(abandoning ? { abandonOutcome: 'released' } : {}) };
    }, mode === 'abandon' || mode === 'expire' ? abandonTimeoutMs : transactionTimeoutMs);
  }

  const overshootUpdate = () => ({ enabled: false, overshoot: true, pauseReason: 'RESERVATION_OVERSHOOT' });

  // An operator's known cost replaces an estimated charge in the original day and month.
  async function replaceEstimate(tx, ref, record, { reservationId, knownCostMicros, finishedAt, evidenceHash }) {
    const previous = integer(record.settledMicros) ? record.settledMicros : null;
    if (previous === null || !Number.isFinite(record.dayEnd) || !Number.isFinite(record.monthEnd)) throw unavailable();
    const [controlSnap, daySnap, monthSnap] = await tx.getAll(controlRef, budgets.doc(record.dayKey), budgets.doc(record.monthKey));
    if (!controlSnap.exists) throw unavailable();
    const update = budget => {
      const settled = budget.settledMicros - previous + knownCostMicros;
      if (!integer(settled)) throw unavailable();
      return { ...budget, settledMicros: settled };
    };
    tx.set(budgets.doc(record.dayKey), budgetWrite(update(readBudget(daySnap)), record.dayEnd));
    tx.set(budgets.doc(record.monthKey), budgetWrite(update(readBudget(monthSnap)), record.monthEnd));
    if (knownCostMicros > record.reservedMicros) tx.update(controlRef, overshootUpdate());
    const updated = { ...record, knownCostMicros, estimatedMicros: 0, settledMicros: knownCostMicros, estimated: false,
      replacedEstimateMicros: previous, reconciledAt: finishedAt, terminalEvidenceHash: evidenceHash, updatedAt: finishedAt };
    tx.set(ref, updated);
    return { ...updated, reservationId, finished: true };
  }

  async function finish({ reservationId, attempts, now, evidenceHash, mode, knownCostMicros }) {
    const finishedAt = timestamp(now);
    if (typeof reservationId !== 'string' || !reservationId || reservationId.includes('/')) throw unavailable();
    if (knownCostMicros !== undefined && !integer(knownCostMicros)) throw unavailable();
    try {
      const result = await finishTransaction({ reservationId, mode, outcome: attempts, finishedAt, knownCostMicros, evidenceHash });
      emit(outcomeEvent(result));
      return result;
    } catch (error) {
      // Only a ledger failure is ADMISSION_UNAVAILABLE; an operator command refused by a guard is not.
      emit({ event: 'reservation_outcome', outcome: error.code || 'ADMISSION_UNAVAILABLE', reservationId });
      throw error;
    }
  }

  const settle = ({ reservationId, attempts, now } = {}) => finish({ reservationId, attempts, now, mode: 'settle' });

  async function reconcile({ reservationId, terminalEvidence, knownCostMicros, now } = {}) {
    const evidenceHash = requireEvidence(terminalEvidence);
    if (knownCostMicros !== undefined && !integer(knownCostMicros)) throw unavailable();
    return finish({ reservationId, knownCostMicros, now, mode: 'operator', evidenceHash });
  }

  // Clears the overshoot flag that blocks `resume`. It never enables admission or changes accounting.
  async function clearOvershoot({ evidence, now } = {}) {
    const evidenceHash = requireEvidence(evidence);
    const at = timestamp(now);
    return transaction(async tx => {
      const snapshot = await tx.get(controlRef);
      const control = snapshot.exists ? snapshot.data() : null;
      if (!control || control.overshoot !== true) throw new ProtectionError('OVERSHOOT_NOT_SET', 409);
      if (control.enabled !== false) throw new ProtectionError('ADMISSION_NOT_PAUSED', 409);
      const update = { overshoot: false, overshootClearedAt: at, overshootEvidenceHash: evidenceHash };
      tx.update(controlRef, update);
      return { ...control, ...update };
    });
  }

  async function init({ now } = {}) {
    const at = timestamp(now);
    const price = await pricing({ now: at });
    return transaction(async tx => {
      const snapshot = await tx.get(controlRef);
      if (snapshot.exists) return snapshot.data();
      const control = { ...DEFAULT_CONTROL, activeReservationIds: [], activeLeases: {}, pricingVersion: price?.pricingVersion || '', createdAt: at };
      tx.create(controlRef, control);
      return control;
    });
  }

  // Writes the code's limits (DEFAULT_CONTROL) to the existing control document. Counters, reservations,
  // pricing and the overshoot flag are kept. Admission must be paused, so new limits take effect only
  // when the operator resumes.
  async function applyLimits({ now } = {}) {
    const at = timestamp(now);
    return transaction(async tx => {
      const snapshot = await tx.get(controlRef);
      if (!snapshot.exists) throw new ProtectionError('GENERATION_PAUSED', 503);
      const control = snapshot.data();
      if (control.enabled !== false) throw new ProtectionError('ADMISSION_NOT_PAUSED', 409);
      const update = { ...Object.fromEntries(LIMIT_KEYS.map(key => [key, DEFAULT_CONTROL[key]])), limitsAppliedAt: at };
      tx.update(controlRef, update);
      return { ...control, ...update };
    });
  }

  async function pause({ now } = {}) {
    const at = timestamp(now);
    return transaction(async tx => {
      const snapshot = await tx.get(controlRef);
      if (!snapshot.exists) throw new ProtectionError('GENERATION_PAUSED', 503);
      tx.update(controlRef, { enabled: false, pausedAt: at });
      return { ...snapshot.data(), enabled: false, pausedAt: at };
    });
  }

  async function resume({ now } = {}) {
    const at = timestamp(now);
    const window = windows(at);
    const price = await pricing({ now: at });
    if (!price?.valid || !price.pricingVersion || !Number.isFinite(price.expiresAt) || price.expiresAt <= at) throw new ProtectionError('GENERATION_PAUSED', 503);
    // Reservations whose lease expired are settled first, as an admission would (`sweep`).
    const listed = await db.runTransaction(async tx => {
      const control = (await tx.get(controlRef)).data();
      const ids = idsValid(control?.activeReservationIds) ? control.activeReservationIds : [];
      const records = ids.length ? await tx.getAll(...ids.map(id => reservations.doc(id))) : [];
      return new Map(records.filter(snapshot => snapshot.exists).map(snapshot => [snapshot.id, snapshot.data()]));
    }, { readOnly: true }).catch(() => { throw unavailable(); });
    await sweep(expiredIds([...listed.keys()], {}, at, listed), at, Infinity);
    return transaction(async tx => {
      const [controlSnap, daySnap, monthSnap] = await tx.getAll(controlRef, budgets.doc(window.dayKey), budgets.doc(window.monthKey));
      const control = controlSnap.exists ? controlSnap.data() : null;
      if (!control || !validControl({ ...control, pricingVersion: price.pricingVersion })
        || control.overshoot === true) throw new ProtectionError('GENERATION_PAUSED', 503);
      const day = readBudget(daySnap);
      const month = readBudget(monthSnap);
      if (day.reservedMicros + day.settledMicros >= control.dailyLimitMicros
        || month.reservedMicros + month.settledMicros >= control.monthlyLimitMicros) throw new ProtectionError('GLOBAL_BUDGET', 503);
      if (control.activeReservationIds.length) {
        const active = await tx.getAll(...control.activeReservationIds.map(id => reservations.doc(id)));
        if (active.some(snapshot => !snapshot.exists || snapshot.data().status === 'uncertain'
          || snapshot.data().leaseExpiresAt <= at)) throw new ProtectionError('GENERATION_PAUSED', 503);
      }
      tx.update(controlRef, { enabled: true, pricingVersion: price.pricingVersion, resumedAt: at });
      return { ...control, enabled: true, pricingVersion: price.pricingVersion, resumedAt: at };
    });
  }

  // One operator line per open reservation. It never includes the caller key.
  function describe(reservationId, record, at) {
    if (!record) return { reservationId, missing: true };
    return {
      reservationId, route: record.route, status: record.status, accountingState: record.accountingState,
      concurrencyReleased: record.concurrencyReleased === true, reservedMicros: record.reservedMicros,
      knownCostMicros: record.knownCostMicros, ageSeconds: Math.max(0, Math.floor((at - record.createdAt) / 1000)),
      leaseExpired: !(record.leaseExpiresAt > at), reconciled: record.reconciledAt !== undefined,
      estimated: record.estimated === true, settledMicros: record.settledMicros ?? null,
    };
  }

  // Read-only operator view of the ledger; `details` adds the open reservations. It writes no log.
  async function status({ now, details = false } = {}) {
    const at = timestamp(now);
    const window = windows(at);
    try {
      // A read-only transaction gives a coherent view and works with datastore.viewer.
      const state = await db.runTransaction(async tx => {
        const [controlSnap, daySnap, monthSnap] = await tx.getAll(controlRef, budgets.doc(window.dayKey), budgets.doc(window.monthKey));
        const control = controlSnap.exists ? controlSnap.data() : null;
        const day = readBudget(daySnap);
        const month = readBudget(monthSnap);
        const activeIds = control?.activeReservationIds;
        if (control && !idsValid(activeIds)) throw unavailable();
        const active = activeIds?.length ? await tx.getAll(...activeIds.map(id => reservations.doc(id))) : [];
        // Records left uncertain before 2026-12-03 that released their slots are in no ID list; only this query finds them.
        const open = details ? (await tx.get(reservations.where('accountingState', '==', 'reserved').limit(STATUS_LIST_LIMIT + 1))).docs : [];
        return { control, day, month, active: active.map(snapshot => snapshot.exists ? snapshot.data() : null),
          activeIds: activeIds || [], open: open.map(snapshot => [snapshot.id, snapshot.data()]) };
      }, { readOnly: true });
      const price = await pricing({ now: at });
      const dailyLimitMicros = state.control?.dailyLimitMicros || 0;
      const monthlyLimitMicros = state.control?.monthlyLimitMicros || 0;
      const report = {
        enabled: Boolean(validControl(state.control) && state.control.enabled),
        pricingValid: price?.valid === true && price.expiresAt > at && price.pricingVersion === state.control?.pricingVersion,
        dailyReservedMicros: state.day.reservedMicros, dailySettledMicros: state.day.settledMicros, dailyLimitMicros,
        monthlyReservedMicros: state.month.reservedMicros, monthlySettledMicros: state.month.settledMicros, monthlyLimitMicros,
        dailyUtilization: dailyLimitMicros ? (state.day.reservedMicros + state.day.settledMicros) / dailyLimitMicros : 0,
        monthlyUtilization: monthlyLimitMicros ? (state.month.reservedMicros + state.month.settledMicros) / monthlyLimitMicros : 0,
        // Running requests. A listed reservation whose lease expired is stale instead: it holds no slot,
        // and the next admission settles it (`sweep`).
        activeReservations: state.active.filter(record => !(record?.leaseExpiresAt <= at)).length,
        // Reservations that need the operator: a listed ID with no record (a damaged ledger) or a
        // record left uncertain by the ledger before 2026-12-03.
        uncertainReservations: Math.max(state.control?.uncertainReservationCount || 0,
          state.active.filter(record => !record || record.status === 'uncertain').length),
        staleReservations: state.active.filter(record => record?.leaseExpiresAt <= at).length,
        oldestLeaseAgeSeconds: Math.max(0, ...state.active.map(record => record ? Math.floor((at - record.createdAt) / 1000) : 330)),
        overshoot: state.control?.overshoot === true,
      };
      if (!details) return report;
      const listed = new Map(state.activeIds.map((id, index) => [id, state.active[index]]));
      for (const [id, record] of state.open) if (!listed.has(id)) listed.set(id, record);
      const reservationsList = [...listed].map(([id, record]) => describe(id, record, at))
        .sort((a, b) => (b.ageSeconds ?? Infinity) - (a.ageSeconds ?? Infinity));
      return { ...report, reservations: reservationsList.slice(0, STATUS_LIST_LIMIT),
        reservationsTruncated: reservationsList.length > STATUS_LIST_LIMIT || state.open.length > STATUS_LIST_LIMIT };
    } catch {
      throw unavailable();
    }
  }

  return { reserve, settle, init, applyLimits, pause, resume, status, reconcile, clearOvershoot };
}

module.exports = { createLedger, ProtectionError, DEFAULT_CONTROL, LEASE_MS, evidenceAccepted };
