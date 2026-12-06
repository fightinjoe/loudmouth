import { afterEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import {
  BREAKDOWN_CACHE_MAX_ENTRIES,
  createBreakdownCache,
} from "../js/breakdown-cache";

const caches = [];
function cache(indexedDB = new IDBFactory()) {
  const created = createBreakdownCache({ indexedDB, IDBKeyRange });
  caches.push(created);
  return created;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (caches.length) caches.pop().db.close();
});

describe("device breakdown cache", () => {
  it("returns copies, so a caller cannot change a cached analysis", async () => {
    const store = cache();
    await store.put("a", { chunks: ["one"] });
    const read = await store.get("a");
    read.chunks.push("two");
    expect(await store.get("a")).toEqual({ chunks: ["one"] });
  });

  it("serves a later session from IndexedDB", async () => {
    const indexedDB = new IDBFactory();
    await cache(indexedDB).put("a", { text: "kept" }, "deck-a");
    expect(await cache(indexedDB).get("a")).toEqual({ text: "kept" });
  });

  it("evicts the least recently used entries above the limit", async () => {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => ++now);
    const indexedDB = new IDBFactory();
    const store = cache(indexedDB);
    for (let index = 0; index < BREAKDOWN_CACHE_MAX_ENTRIES; index += 1) {
      await store.put(`key-${index}`, { index });
    }
    const lastPut = (await store.db.entries.get(`key-${BREAKDOWN_CACHE_MAX_ENTRIES - 1}`)).usedAt;
    await store.get("key-0");
    await vi.waitFor(async () => expect((await store.db.entries.get("key-0")).usedAt).toBeGreaterThan(lastPut));
    await store.put("key-new", { index: "new" });

    expect(await store.db.entries.count()).toBe(BREAKDOWN_CACHE_MAX_ENTRIES);
    expect(await store.db.entries.get("key-1")).toBeUndefined();
    const later = cache(indexedDB);
    expect(await later.get("key-0")).toEqual({ index: 0 });
    expect(await later.get("key-new")).toEqual({ index: "new" });
  });

  it("removes every analysis of a deleted phrasebook, in memory and on the device", async () => {
    const indexedDB = new IDBFactory();
    const store = cache(indexedDB);
    await store.put("a", { text: "a" }, "deck-a");
    await store.put("b", { text: "b" }, "deck-b");
    await store.put("c", { text: "c" });
    await store.deleteDeck("deck-a");

    expect(await store.get("a")).toBeUndefined();
    const later = cache(indexedDB);
    expect(await later.get("a")).toBeUndefined();
    expect(await later.get("b")).toEqual({ text: "b" });
    expect(await later.get("c")).toEqual({ text: "c" });
  });

  it("treats unavailable IndexedDB as a miss and keeps same-session entries in memory", async () => {
    const store = createBreakdownCache({ indexedDB: undefined, IDBKeyRange: undefined });
    store.db.close = () => undefined;
    expect(await store.get("missing")).toBeUndefined();
    await store.put("a", { text: "memory" });
    expect(await store.get("a")).toEqual({ text: "memory" });
  });

  it("stops waiting on IndexedDB for the session after a stalled call", async () => {
    vi.useFakeTimers();
    const store = cache();
    const get = vi.spyOn(store.db.entries, "get").mockReturnValue(new Promise(() => {}));
    const read = store.get("a");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await read).toBeUndefined();
    expect(await store.get("b")).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(1);
  });
});
