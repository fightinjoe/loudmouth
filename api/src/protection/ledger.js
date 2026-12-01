'use strict';

const { createHash, randomUUID } = require('node:crypto');

const DAY_MS = 86_400_000;
const LEASE_MS = 330_000;
const RETENTION_MS = 35 * DAY_MS;
// Operator status lists at most this many open reservations.
const STATUS_LIST_LIMIT = 50;
const ROUTES = new Set(['/context', '/phrasebook-title', '/phrasebook', '/phrase-breakdown', '/phrasebook-image']);
const DEFAULT_CONTROL = Object.freeze({
  enabled: false,
  dailyLimitMicros: 10_000_000,
  monthlyLimitMicros: 200_000_000,
  globalConcurrency: 4,
  callerConcurrency: 4,
  callerDailyWeight: 300,
  activeReservationIds: [],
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
    && ['dailyLimitMicros', 'monthlyLimitMicros', 'globalConcurrency', 'callerConcurrency', 'callerDailyWeight'].every(key => positive(control[key]))
    && control.globalConcurrency <= 4 && control.callerConcurrency <= 4
    && idsValid(control.activeReservationIds)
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

function summarizeAttempts(attempts) {
  if (Array.isArray(attempts)) {
    const knownCostMicros = attempts.reduce((sum, item) => sum + (integer(item?.knownCostMicros) ? item.knownCostMicros : 0), 0);
    return {
      knownCostMicros,
      usageComplete: attempts.every(item => item?.usageComplete === true && integer(item.knownCostMicros)),
      terminal: attempts.every(item => item?.terminal === true && item.unresolved !== true),
    };
  }
  const value = attempts || {};
  const items = Array.isArray(value.items) ? summarizeAttempts(value.items) : null;
  const knownCostMicros = integer(value.knownCostMicros) ? value.knownCostMicros : 0;
  return {
    knownCostMicros: items ? Math.max(knownCostMicros, items.knownCostMicros) : knownCostMicros,
    usageComplete: value.usageComplete === true && integer(value.knownCostMicros) && (!items || items.usageComplete),
    terminal: value.terminal === true && value.unresolved !== true && (!items || items.terminal),
  };
}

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
    try {
      const reservation = await transaction(async tx => {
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
        if (!validControl(control) || !control.enabled) throw new ProtectionError('GENERATION_PAUSED', 503);
        if (control.pricingVersion !== workPlan.pricingVersion) throw new ProtectionError('GENERATION_PAUSED', 503);
        const day = readBudget(daySnap);
        const month = readBudget(monthSnap);
        const caller = callerSnap.exists ? callerSnap.data() : { day: window.day, usedWeight: 0, activeReservationIds: [] };
        if (!integer(caller.usedWeight) || !idsValid(caller.activeReservationIds)) throw unavailable();
        const usedWeight = caller.day === window.day ? caller.usedWeight : 0;
        if (usedWeight + workPlan.weight > control.callerDailyWeight) {
          throw new ProtectionError('CALLER_QUOTA', 429, Math.max(1, Math.ceil((window.dayEnd - startedAt) / 1000)));
        }
        if (caller.activeReservationIds.length >= control.callerConcurrency) throw new ProtectionError('CALLER_CONCURRENCY', 429);
        if (control.activeReservationIds.length >= control.globalConcurrency) throw new ProtectionError('GLOBAL_CAPACITY', 503);
        const dailyExceeded = day.reservedMicros + day.settledMicros + workPlan.reserveMicros > control.dailyLimitMicros;
        const monthlyExceeded = month.reservedMicros + month.settledMicros + workPlan.reserveMicros > control.monthlyLimitMicros;
        if (dailyExceeded || monthlyExceeded) {
          const boundary = monthlyExceeded ? window.monthEnd : window.dayEnd;
          throw new ProtectionError('GLOBAL_BUDGET', 503, Math.max(1, Math.ceil((boundary - startedAt) / 1000)));
        }
        const record = {
          callerKey, route: path, weight: workPlan.weight, pricingVersion: workPlan.pricingVersion,
          dayKey: window.dayKey, monthKey: window.monthKey, dayEnd: window.dayEnd, monthEnd: window.monthEnd,
          reservedMicros: workPlan.reserveMicros, knownCostMicros: null,
          status: 'active', concurrencyReleased: false, accountingState: 'reserved',
          createdAt: startedAt, leaseExpiresAt: startedAt + LEASE_MS, deleteAfter: null,
        };
        tx.create(reservationRef, record);
        tx.set(budgets.doc(window.dayKey), budgetWrite({ ...day, reservedMicros: day.reservedMicros + workPlan.reserveMicros }, window.dayEnd));
        tx.set(budgets.doc(window.monthKey), budgetWrite({ ...month, reservedMicros: month.reservedMicros + workPlan.reserveMicros }, window.monthEnd));
        tx.set(callerRef, {
          day: window.day, usedWeight: usedWeight + workPlan.weight,
          activeReservationIds: [...caller.activeReservationIds, reservationId], deleteAfter: null,
        });
        tx.update(controlRef, { activeReservationIds: [...control.activeReservationIds, reservationId] });
        return { ...workPlan, ...record, reservationId };
      });
      emit({ event: 'ledger_outcome', route: path, outcome: 'accepted', reservationId, reservedMicros: workPlan.reserveMicros, durationMs: Math.max(0, clock() - startedAt) });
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

  // The ID of a failed reserve never reaches its caller, so no provider work runs under it and
  // zero is its true cost. One transaction either releases a reservation that did commit, or
  // writes an `abandoned` marker that makes a later commit of it fail (reserve rejects any prior
  // record that is not active). Firestore serializes the two on the reservation document.
  async function abandon({ reservationId, callerKey, createdAt, route }) {
    try {
      const result = await finishTransaction({ reservationId, abandon: { callerKey, createdAt },
        outcome: { terminal: true, usageComplete: true, knownCostMicros: 0 }, finishedAt: timestamp() });
      emit({ event: 'reservation_outcome', route, outcome: 'abandoned', admission: result.abandonOutcome, reservationId });
    } catch {
      // The operator finds the ID here and in `status`, and reconciles it with zero cost.
      emit({ event: 'reservation_outcome', route, outcome: 'abandon_failed', code: 'ADMISSION_UNAVAILABLE', reservationId });
    }
  }

  async function finishTransaction({ reservationId, outcome, finishedAt, operator = false, knownCostMicros, evidenceHash, abandon: abandoning }) {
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
      // Operator reconciliation is authoritative over a process waking up late.
      if (record.accountingState === 'settled' || (!operator && record.reconciledAt !== undefined)) return { ...record, reservationId };
      if (operator && record.reconciledAt !== undefined && knownCostMicros === undefined) return { ...record, reservationId };
      // Within its lease the request can still be running and billing: never close it from outside.
      if (operator && !(Number.isFinite(record.leaseExpiresAt) && finishedAt >= record.leaseExpiresAt)) {
        throw new ProtectionError('RESERVATION_RUNNING', 409);
      }
      if (record.accountingState !== 'reserved' || !positive(record.reservedMicros)
        || !Number.isFinite(record.dayEnd) || !Number.isFinite(record.monthEnd)) throw unavailable();
      const callerRef = callers.doc(record.callerKey);
      const [controlSnap, callerSnap, daySnap, monthSnap] = await tx.getAll(controlRef, callerRef, budgets.doc(record.dayKey), budgets.doc(record.monthKey));
      const control = controlSnap.exists ? controlSnap.data() : null;
      const caller = callerSnap.exists ? callerSnap.data() : null;
      if (!control || !idsValid(control.activeReservationIds)
        || (!record.concurrencyReleased && (!caller || !idsValid(caller.activeReservationIds)))) throw unavailable();
      const day = readBudget(daySnap);
      const month = readBudget(monthSnap);
      const cost = Math.max(record.knownCostMicros || 0, outcome.knownCostMicros);
      const complete = outcome.terminal && outcome.usageComplete;
      const release = outcome.terminal && !record.concurrencyReleased;
      if (!record.concurrencyReleased && (!control.activeReservationIds.includes(reservationId)
        || !caller.activeReservationIds.includes(reservationId))) throw unavailable();
      if (complete) {
        if (day.reservedMicros < record.reservedMicros || month.reservedMicros < record.reservedMicros) throw unavailable();
        const update = budget => {
          const settledMicros = budget.settledMicros + cost;
          if (!integer(settledMicros)) throw unavailable();
          return { ...budget, reservedMicros: budget.reservedMicros - record.reservedMicros, settledMicros };
        };
        tx.set(budgets.doc(record.dayKey), budgetWrite(update(day), record.dayEnd));
        tx.set(budgets.doc(record.monthKey), budgetWrite(update(month), record.monthEnd));
      }
      const uncertainDelta = (complete ? 0 : 1) - (record.status === 'uncertain' ? 1 : 0);
      const uncertainReservationCount = (control.uncertainReservationCount || 0) + uncertainDelta;
      if (!integer(uncertainReservationCount)) throw unavailable();
      const controlUpdate = { uncertainReservationCount };
      // An abandoned admission ran no work, so its weight goes back, but only into the day that
      // charged it: after the caller's day changed, the new day's count is left alone.
      const weightRefunded = abandoning && caller && caller.day === record.dayKey.slice('day-'.length)
        && positive(record.weight) && integer(caller.usedWeight) ? Math.min(record.weight, caller.usedWeight) : 0;
      if (release) {
        controlUpdate.activeReservationIds = control.activeReservationIds.filter(id => id !== reservationId);
        const activeReservationIds = caller.activeReservationIds.filter(id => id !== reservationId);
        const callerDayEnd = windows(Date.parse(`${caller.day}T00:00:00Z`)).dayEnd;
        tx.update(callerRef, { activeReservationIds, ...(weightRefunded ? { usedWeight: caller.usedWeight - weightRefunded } : {}),
          deleteAfter: activeReservationIds.length ? null : new Date(callerDayEnd + RETENTION_MS) });
      }
      if (cost > record.reservedMicros) {
        controlUpdate.enabled = false;
        controlUpdate.overshoot = true;
        controlUpdate.pauseReason = 'RESERVATION_OVERSHOOT';
      }
      if (Object.keys(controlUpdate).length) tx.update(controlRef, controlUpdate);
      const updated = {
        ...record,
        knownCostMicros: cost,
        status: complete ? 'settled' : 'uncertain',
        accountingState: complete ? 'settled' : 'reserved',
        concurrencyReleased: record.concurrencyReleased || release,
        updatedAt: finishedAt,
        deleteAfter: complete ? new Date(Math.max(record.monthEnd, finishedAt) + RETENTION_MS) : null,
        ...(operator ? { reconciledAt: finishedAt, terminalEvidenceHash: evidenceHash } : {}),
        ...(abandoning ? { abandonedAt: finishedAt, weightRefunded } : {}),
      };
      tx.set(ref, updated);
      return { ...updated, reservationId, ...(abandoning ? { abandonOutcome: 'released' } : {}) };
    }, abandoning ? abandonTimeoutMs : transactionTimeoutMs);
  }

  async function finish({ reservationId, attempts, now, evidenceHash, operator = false, knownCostMicros }) {
    const finishedAt = timestamp(now);
    if (typeof reservationId !== 'string' || !reservationId || reservationId.includes('/')) throw unavailable();
    const outcome = operator ? {
      terminal: true, usageComplete: knownCostMicros !== undefined, knownCostMicros: knownCostMicros ?? 0,
    } : summarizeAttempts(attempts);
    if (!integer(outcome.knownCostMicros)) throw unavailable();
    try {
      const result = await finishTransaction({ reservationId, outcome, finishedAt, operator, knownCostMicros, evidenceHash });
      emit({ event: 'reservation_outcome', route: result.route, outcome: result.status, reservationId,
        accountingState: result.accountingState, concurrencyReleased: result.concurrencyReleased,
        reservedMicros: result.reservedMicros, knownCostMicros: result.knownCostMicros,
        overshoot: result.knownCostMicros > result.reservedMicros });
      return result;
    } catch (error) {
      // Only a ledger failure is ADMISSION_UNAVAILABLE; an operator command refused by a guard is not.
      emit({ event: 'reservation_outcome', outcome: error.code || 'ADMISSION_UNAVAILABLE', reservationId });
      throw error;
    }
  }

  const settle = args => finish({ ...args, operator: false, evidenceHash: undefined });

  async function reconcile({ reservationId, terminalEvidence, knownCostMicros, now } = {}) {
    const evidenceHash = requireEvidence(terminalEvidence);
    if (knownCostMicros !== undefined && !integer(knownCostMicros)) throw unavailable();
    return finish({ reservationId, knownCostMicros, now, operator: true, evidenceHash });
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
      const control = { ...DEFAULT_CONTROL, activeReservationIds: [], pricingVersion: price?.pricingVersion || '', createdAt: at };
      tx.create(controlRef, control);
      return control;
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
    };
  }

  // `details` adds the open reservations for the operator CLI; the monitor log stays numeric.
  async function status({ now, monitor = false, details = false } = {}) {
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
        // Uncertain reservations that released their slots are in no ID list; only this query finds them.
        const open = details ? (await tx.get(reservations.where('accountingState', '==', 'reserved').limit(STATUS_LIST_LIMIT + 1))).docs : [];
        return { control, day, month, active: active.map(snapshot => snapshot.exists ? snapshot.data() : null),
          activeIds: activeIds || [], open: open.map(snapshot => [snapshot.id, snapshot.data()]) };
      }, { readOnly: true });
      const price = await pricing({ now: at });
      const dailyLimitMicros = state.control?.dailyLimitMicros || 0;
      const monthlyLimitMicros = state.control?.monthlyLimitMicros || 0;
      const report = {
        event: 'protection_monitor',
        enabled: Boolean(validControl(state.control) && state.control.enabled),
        pricingValid: price?.valid === true && price.expiresAt > at && price.pricingVersion === state.control?.pricingVersion,
        dailyReservedMicros: state.day.reservedMicros, dailySettledMicros: state.day.settledMicros, dailyLimitMicros,
        monthlyReservedMicros: state.month.reservedMicros, monthlySettledMicros: state.month.settledMicros, monthlyLimitMicros,
        dailyUtilization: dailyLimitMicros ? (state.day.reservedMicros + state.day.settledMicros) / dailyLimitMicros : 0,
        monthlyUtilization: monthlyLimitMicros ? (state.month.reservedMicros + state.month.settledMicros) / monthlyLimitMicros : 0,
        activeReservations: state.active.length,
        uncertainReservations: Math.max(state.control?.uncertainReservationCount || 0,
          state.active.filter(record => !record || record.status === 'uncertain').length),
        staleReservations: state.active.filter(record => !record || record.leaseExpiresAt <= at).length,
        oldestLeaseAgeSeconds: Math.max(0, ...state.active.map(record => record ? Math.floor((at - record.createdAt) / 1000) : 330)),
        overshoot: state.control?.overshoot === true,
      };
      if (monitor) emit(report);
      if (!details) return report;
      const listed = new Map(state.activeIds.map((id, index) => [id, state.active[index]]));
      for (const [id, record] of state.open) if (!listed.has(id)) listed.set(id, record);
      const reservationsList = [...listed].map(([id, record]) => describe(id, record, at))
        .sort((a, b) => (b.ageSeconds ?? Infinity) - (a.ageSeconds ?? Infinity));
      return { ...report, reservations: reservationsList.slice(0, STATUS_LIST_LIMIT),
        reservationsTruncated: reservationsList.length > STATUS_LIST_LIMIT || state.open.length > STATUS_LIST_LIMIT };
    } catch {
      if (monitor) emit({ event: 'protection_monitor_failure', code: 'ADMISSION_UNAVAILABLE' });
      throw unavailable();
    }
  }

  return { reserve, settle, init, pause, resume, status, reconcile, clearOvershoot };
}

module.exports = { createLedger, ProtectionError, DEFAULT_CONTROL, LEASE_MS, evidenceAccepted };
