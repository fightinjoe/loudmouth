// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { createDb, getDecks, initializeLibrary } from "../js/db";
import { devLibraryNames, EMPTY_LIBRARY, loadDevLibrary } from "../js/dev-library";
import { snapshotDatabase, snapshotPreferences } from "../js/library-snapshot";
import { getLastDeckId, setLastAbility } from "../js/preferences";
import { createBreakdownCache } from "../js/breakdown-cache";
import sample from "../../dev-libraries/sample.json";

let indexedDB;
const opened = [];

function options() {
  return { indexedDB, IDBKeyRange, storage: localStorage };
}

async function openLibrary() {
  const store = createDb({ indexedDB, IDBKeyRange });
  opened.push(store);
  await initializeLibrary(store);
  return store;
}

beforeEach(() => {
  indexedDB = new IDBFactory();
  localStorage.clear();
});

afterEach(() => {
  while (opened.length) opened.pop().close();
});

describe("developer test libraries", () => {
  it("lists the libraries in dev-libraries", () => {
    expect(devLibraryNames()).toContain("sample");
  });

  it("replaces the library, breakdown cache and preferences with a test library", async () => {
    const before = await openLibrary();
    await before.decks.add({
      id: "6f1c1f0e-0000-4000-8000-000000000009", name: "Mine", lang: "es",
      createdAt: "2026-12-01T00:00:00.000Z", mode: "study", order: "default", readingDisplay: "reading",
    });
    setLastAbility("cs", "basics");
    before.close();
    opened.pop();

    await loadDevLibrary("sample", options());

    const store = await openLibrary();
    expect((await getDecks(null, store)).map((deck) => deck.name).sort())
      .toEqual(["Dinner with the in-laws", "Pharmacy", "Surf in Costa Rica", "Train to Kyoto"]);
    expect(snapshotPreferences(localStorage)).toEqual(sample.localStorage);
    expect(getLastDeckId()).toBe(sample.localStorage["loudmouth-topic-v4.lastDeckId"]);
    const cache = createBreakdownCache({ indexedDB, IDBKeyRange });
    try {
      expect((await snapshotDatabase(cache.db)).rows).toEqual(
        sample.databases.find((database) => database.name === cache.db.name).rows,
      );
    } finally {
      cache.db.close();
    }
  });

  it("writes the rows exactly as the test library holds them", async () => {
    await loadDevLibrary("sample", options());
    const store = createDb({ indexedDB, IDBKeyRange });
    opened.push(store);
    expect(await snapshotDatabase(store)).toEqual(sample.databases.find((database) => database.name === store.name));
  });

  it("clears everything for the empty library", async () => {
    await loadDevLibrary("sample", options());
    await loadDevLibrary(EMPTY_LIBRARY, options());
    const store = await openLibrary();
    expect(await getDecks(null, store)).toEqual([]);
    expect(snapshotPreferences(localStorage)).toEqual({});
  });

  it("names the available libraries when one is missing", async () => {
    await expect(loadDevLibrary("missing", options())).rejects.toThrow(/Available: empty, .*sample/);
  });
});
