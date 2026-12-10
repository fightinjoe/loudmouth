import Dexie, { type DexieOptions } from "dexie";
import { PREFERENCE_PREFIX } from "./storage-config";

/**
 * A library snapshot holds the raw IndexedDB rows and the preferences a
 * learner's browser keeps, together with the Dexie schema that wrote them, so
 * that the same storage can be recreated elsewhere. Used by the library
 * compatibility test and the developer-only test libraries; no learner-facing
 * feature reads or writes snapshots.
 */
export const LIBRARY_SNAPSHOT_FORMAT = 1;

export interface DatabaseSnapshot {
  name: string;
  /** Dexie version number, as passed to `version()`. */
  version: number;
  /** Dexie store definitions, as passed to `stores()`. */
  stores: Record<string, string>;
  rows: Record<string, unknown[]>;
}

export interface LibrarySnapshot {
  format: number;
  databases: DatabaseSnapshot[];
  localStorage: Record<string, string>;
}

type StorageOptions = Pick<DexieOptions, "indexedDB" | "IDBKeyRange">;

/** Reads every table of an open or openable Dexie database, with its schema. */
export async function snapshotDatabase(database: Dexie): Promise<DatabaseSnapshot> {
  if (!database.isOpen()) await database.open();
  const stores: Record<string, string> = {};
  const rows: Record<string, unknown[]> = {};
  for (const table of database.tables) {
    stores[table.name] = [table.schema.primKey, ...table.schema.indexes].map((index) => index.src).join(", ");
    rows[table.name] = await table.toArray();
  }
  return { name: database.name, version: database.verno, stores, rows };
}

/** The app's own preference keys, sorted by key. */
export function snapshotPreferences(storage: Storage): Record<string, string> {
  const values: [string, string][] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    const value = key === null ? null : storage.getItem(key);
    if (key !== null && value !== null && key.startsWith(PREFERENCE_PREFIX)) values.push([key, value]);
  }
  return Object.fromEntries(values.sort(([left], [right]) => left.localeCompare(right)));
}

async function writeDatabase(snapshot: DatabaseSnapshot, options: StorageOptions): Promise<void> {
  const database = new Dexie(snapshot.name, options);
  database.version(snapshot.version).stores(snapshot.stores);
  await database.open();
  try {
    await database.transaction("rw", database.tables, async () => {
      for (const [table, rows] of Object.entries(snapshot.rows)) {
        if (rows.length) await database.table(table).bulkAdd(structuredClone(rows));
      }
    });
  } finally {
    database.close();
  }
}

/**
 * Writes a snapshot's databases and preferences exactly as stored, with the
 * snapshot's own schema. The databases must not exist yet.
 */
export async function writeSnapshot(
  snapshot: LibrarySnapshot,
  options: StorageOptions & { storage: Storage },
): Promise<void> {
  const { storage, ...databaseOptions } = options;
  for (const database of snapshot.databases) await writeDatabase(database, databaseOptions);
  for (const [key, value] of Object.entries(snapshot.localStorage)) storage.setItem(key, value);
}

/** Deletes the named databases and every app preference. */
export async function clearStorage(
  databaseNames: readonly string[],
  options: StorageOptions & { storage: Storage },
): Promise<void> {
  const { storage, ...databaseOptions } = options;
  for (const name of databaseNames) await new Dexie(name, databaseOptions).delete();
  for (const key of Object.keys(snapshotPreferences(storage))) storage.removeItem(key);
}
