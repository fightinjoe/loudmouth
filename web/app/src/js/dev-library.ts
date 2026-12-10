import type { DexieOptions } from "dexie";
import { breakdownCache } from "./breakdown-cache";
import { db } from "./db";
import {
  clearStorage,
  LIBRARY_SNAPSHOT_FORMAT,
  type LibrarySnapshot,
  snapshotDatabase,
  snapshotPreferences,
  writeSnapshot,
} from "./library-snapshot";
import { BREAKDOWN_CACHE_DATABASE_NAME, DATABASE_NAME } from "./storage-config";

/**
 * Developer-only test libraries. `main.ts` imports this module only when
 * `import.meta.env.DEV` is true, so production and staging builds contain
 * none of it. Open the app with `?devLibrary=<name>` to replace this
 * browser's library with `dev-libraries/<name>.json`, or `?devLibrary=empty`
 * to start with no library. `window.__hatchphraseDev.save()` downloads the
 * current library as a new test library. Guide:
 * docs/web/library-test-data.md#test-libraries.
 */
export const DEV_LIBRARY_PARAMETER = "devLibrary";
export const EMPTY_LIBRARY = "empty";

const libraries = import.meta.glob<LibrarySnapshot>("../../dev-libraries/*.json", { import: "default" });

function libraryName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1, -".json".length);
}

export function devLibraryNames(): string[] {
  return Object.keys(libraries).map(libraryName).sort();
}

type StorageOptions = Pick<DexieOptions, "indexedDB" | "IDBKeyRange"> & { storage: Storage };

/** Replaces the library, the breakdown cache and the preferences with a test library. */
export async function loadDevLibrary(name: string, options: StorageOptions): Promise<void> {
  const path = Object.keys(libraries).find((candidate) => libraryName(candidate) === name);
  if (name !== EMPTY_LIBRARY && !path) {
    throw new Error(`No test library "${name}". Available: ${[EMPTY_LIBRARY, ...devLibraryNames()].join(", ")}.`);
  }
  const snapshot = path ? await libraries[path]!() : undefined;
  if (snapshot && snapshot.format !== LIBRARY_SNAPSHOT_FORMAT) {
    throw new Error(`Test library "${name}" has format ${snapshot.format}; this build reads format ${LIBRARY_SNAPSHOT_FORMAT}.`);
  }
  await clearStorage([DATABASE_NAME, BREAKDOWN_CACHE_DATABASE_NAME], options);
  if (snapshot) await writeSnapshot(snapshot, options);
}

/**
 * Applies `?devLibrary=<name>` before the library opens, then removes the
 * parameter so a reload keeps the library as it is.
 */
export async function applyDevLibraryFromUrl(): Promise<void> {
  const url = new URL(window.location.href);
  const name = url.searchParams.get(DEV_LIBRARY_PARAMETER);
  if (name === null) return;
  url.searchParams.delete(DEV_LIBRARY_PARAMETER);
  window.history.replaceState(window.history.state, "", url);
  await loadDevLibrary(name, { storage: window.localStorage });
}

/** This browser's library as a test library snapshot. */
export async function snapshotCurrentLibrary(storage: Storage): Promise<LibrarySnapshot> {
  return {
    format: LIBRARY_SNAPSHOT_FORMAT,
    databases: [await snapshotDatabase(db), await snapshotDatabase(breakdownCache.db)],
    localStorage: snapshotPreferences(storage),
  };
}

async function save(name = "library"): Promise<void> {
  const snapshot = await snapshotCurrentLibrary(window.localStorage);
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(snapshot, null, 2)}\n`], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function load(name: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set(DEV_LIBRARY_PARAMETER, name);
  window.location.assign(url);
}

export function installDevTools(): void {
  window.__hatchphraseDev = { libraries: [EMPTY_LIBRARY, ...devLibraryNames()], load, save };
}
