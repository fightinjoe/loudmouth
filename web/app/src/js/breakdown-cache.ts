import Dexie, { type DexieOptions, type Table } from "dexie";
import { BREAKDOWN_CACHE_DATABASE_NAME } from "./storage-config";

/** Most analyses kept on the device; the least recently used go first. */
export const BREAKDOWN_CACHE_MAX_ENTRIES = 500;
/** Analyses also kept in memory, so a reopen in the same session never waits on storage. */
const RECENT_MAX_ENTRIES = 50;
/** A storage call that takes longer is treated as a miss, so a stalled IndexedDB never blocks a breakdown. */
const STORAGE_TIMEOUT_MS = 1_500;

export interface BreakdownCacheRecord {
  /** Exact serialized request, the cache key. */
  key: string;
  /** Validated analysis content; never library IDs or star state. */
  value: unknown;
  /** Phrasebook the analysis was opened in; deleting that phrasebook removes it. */
  deckId?: string;
  /** Last read or write, for least-recently-used eviction. */
  usedAt: number;
}

export class BreakdownCacheDb extends Dexie {
  entries!: Table<BreakdownCacheRecord, string>;

  constructor(options: DexieOptions = {}) {
    super(BREAKDOWN_CACHE_DATABASE_NAME, options);
    this.version(1).stores({ entries: "key, deckId, usedAt" });
  }
}

/**
 * Best-effort, device-local phrase-breakdown cache in its own IndexedDB
 * database, separate from the library so it never affects library schema,
 * backups or restores. Every failure or timeout behaves as a miss, and after
 * a timeout the session stops waiting on IndexedDB and keeps only the
 * in-memory entries.
 */
export class BreakdownCache {
  readonly db: BreakdownCacheDb;
  private readonly recent = new Map<string, BreakdownCacheRecord>();
  private stalled = false;

  constructor(options: DexieOptions = {}) {
    this.db = new BreakdownCacheDb(options);
  }

  /** Returns a copy of the stored value, or undefined on a miss or storage failure. */
  async get(key: string): Promise<unknown> {
    const now = Date.now();
    const memory = this.recent.get(key);
    if (memory) {
      this.remember({ ...memory, usedAt: now });
      void this.touch(key, now);
      return structuredClone(memory.value);
    }
    const stored = await this.storage(() => this.db.entries.get(key), undefined);
    if (!stored) return undefined;
    this.remember({ ...stored, usedAt: now });
    void this.touch(key, now);
    return structuredClone(stored.value);
  }

  /** Stores a value and evicts the least recently used entries above the limit. */
  async put(key: string, value: unknown, deckId?: string): Promise<void> {
    const record: BreakdownCacheRecord = {
      key,
      value: structuredClone(value),
      ...(deckId === undefined ? {} : { deckId }),
      usedAt: Date.now(),
    };
    this.remember(record);
    await this.storage(() => this.db.transaction("rw", this.db.entries, async () => {
      await this.db.entries.put(record);
      const excess = await this.db.entries.count() - BREAKDOWN_CACHE_MAX_ENTRIES;
      if (excess > 0) {
        const oldest = await this.db.entries.orderBy("usedAt").limit(excess).primaryKeys();
        await this.db.entries.bulkDelete(oldest);
      }
    }), undefined);
  }

  async delete(key: string): Promise<void> {
    this.recent.delete(key);
    await this.storage(() => this.db.entries.delete(key), undefined);
  }

  /** Removes every analysis opened in one phrasebook. */
  async deleteDeck(deckId: string): Promise<void> {
    for (const [key, record] of this.recent) {
      if (record.deckId === deckId) this.recent.delete(key);
    }
    await this.storage(() => this.db.entries.where("deckId").equals(deckId).delete(), 0);
  }

  async clear(): Promise<void> {
    this.recent.clear();
    await this.storage(() => this.db.entries.clear(), undefined);
  }

  /** Runs one storage call; a failure resolves to the fallback, a timeout also stops later calls. */
  private storage<T>(operation: () => Promise<T>, fallback: T): Promise<T> {
    if (this.stalled) return Promise.resolve(fallback);
    return new Promise<T>((resolve) => {
      const timer = setTimeout(() => {
        this.stalled = true;
        resolve(fallback);
      }, STORAGE_TIMEOUT_MS);
      let pending: Promise<T>;
      try {
        pending = operation();
      } catch {
        pending = Promise.reject(new Error("Storage unavailable"));
      }
      pending.then(
        (value) => { clearTimeout(timer); resolve(value); },
        () => { clearTimeout(timer); resolve(fallback); },
      );
    });
  }

  private remember(record: BreakdownCacheRecord): void {
    this.recent.delete(record.key);
    this.recent.set(record.key, record);
    while (this.recent.size > RECENT_MAX_ENTRIES) {
      const oldest = this.recent.keys().next().value;
      if (oldest === undefined) break;
      this.recent.delete(oldest);
    }
  }

  private async touch(key: string, usedAt: number): Promise<void> {
    await this.storage(() => this.db.entries.update(key, { usedAt }), 0);
  }
}

export function createBreakdownCache(options: DexieOptions = {}): BreakdownCache {
  return new BreakdownCache(options);
}

export const breakdownCache = createBreakdownCache();
