'use strict';

// An in-memory stand-in for the server Firestore client, for ledger logic tests without the emulator.
// Transactions are optimistic: a commit fails and the transaction retries when a document it read
// changed after the read. Hooks can delay or fail a commit, to put two transactions in a known order.
// It proves ledger logic, not Firestore behavior: locks, retries and timing of the real service
// need the emulator suite (protection-ledger.integration.js).

const clone = value => (value === undefined ? undefined : structuredClone(value));

class DocumentReference {
  constructor(db, collection, id) { this.db = db; this.id = id; this.path = `${collection}/${id}`; }
}

class Query {
  constructor(db, collection, filters = [], max = Infinity) {
    this.db = db; this.collection = collection; this.filters = filters; this.max = max;
  }
  where(field, op, value) {
    if (op !== '==') throw new Error(`Unsupported operator ${op}`);
    return new Query(this.db, this.collection, [...this.filters, [field, value]], this.max);
  }
  limit(max) { return new Query(this.db, this.collection, this.filters, max); }
}

class CollectionReference extends Query {
  doc(id) { return new DocumentReference(this.db, this.collection, id); }
}

function snapshot(ref, entry) {
  return { id: ref.id, ref, exists: entry !== undefined, data: () => clone(entry?.data) };
}

class Transaction {
  constructor(db, readOnly) { this.db = db; this.readOnly = readOnly; this.reads = new Map(); this.writes = []; }
  read(ref) {
    if (this.writes.length) throw new Error('Firestore transactions require all reads before writes.');
    const entry = this.db.store.get(ref.path);
    this.reads.set(ref.path, entry?.version ?? 0);
    return snapshot(ref, entry);
  }
  async get(target) {
    if (target instanceof DocumentReference) return this.read(target);
    const prefix = `${target.collection}/`;
    const docs = [...this.db.store.keys()].filter(path => path.startsWith(prefix))
      .map(path => this.read(new DocumentReference(this.db, target.collection, path.slice(prefix.length))))
      .filter(doc => target.filters.every(([field, value]) => doc.data()[field] === value))
      .slice(0, target.max);
    return { docs, size: docs.length, empty: docs.length === 0 };
  }
  async getAll(...refs) { return refs.map(ref => this.read(ref)); }
  write(type, ref, data) {
    if (this.readOnly) throw new Error('A read-only transaction cannot write.');
    this.writes.push({ type, path: ref.path, data: clone(data) });
    return this;
  }
  create(ref, data) { return this.write('create', ref, data); }
  set(ref, data) { return this.write('set', ref, data); }
  update(ref, data) { return this.write('update', ref, data); }
}

class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.pending = new Set();
    // beforeCommit({ writes, attempt }) may await or throw. afterCommit({ writes, attempt }) observes a
    // commit; returning 'retry' simulates an unclear commit that the client retries although it landed.
    this.hooks = {};
  }
  collection(name) { return new CollectionReference(this, name); }
  doc(path) { const [collection, id] = path.split('/'); return new DocumentReference(this, collection, id); }
  read(path) { return clone(this.store.get(path)?.data); }
  write(path, data) { this.store.set(path, { data: clone(data), version: (this.store.get(path)?.version ?? 0) + 1 }); }

  runTransaction(operation, { maxAttempts = 5, readOnly = false } = {}) {
    const run = this.attempt(operation, maxAttempts, readOnly);
    this.pending.add(run);
    run.then(() => this.pending.delete(run), () => this.pending.delete(run));
    return run;
  }

  async attempt(operation, maxAttempts, readOnly) {
    for (let attempt = 1; ; attempt += 1) {
      const tx = new Transaction(this, readOnly);
      const result = await operation(tx);
      if (readOnly || !tx.writes.length) return result;
      await this.hooks.beforeCommit?.({ writes: tx.writes, attempt });
      const current = path => this.store.get(path)?.version ?? 0;
      const conflict = [...tx.reads].some(([path, version]) => current(path) !== version)
        || tx.writes.some(write => (write.type === 'create' && this.store.has(write.path))
          || (write.type === 'update' && !this.store.has(write.path)));
      if (!conflict) {
        for (const { type, path, data } of tx.writes) {
          this.write(path, type === 'update' ? { ...this.store.get(path).data, ...data } : data);
        }
        if (this.hooks.afterCommit?.({ writes: tx.writes, attempt }) !== 'retry') return result;
        continue;
      }
      if (attempt >= maxAttempts) throw Object.assign(new Error('Transaction aborted by contention.'), { code: 10 });
    }
  }

  // Waits until every started transaction has finished, including ones whose caller gave up.
  async idle() { while (this.pending.size) await Promise.allSettled([...this.pending]); }
}

module.exports = { FakeFirestore };
