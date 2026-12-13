// @vitest-environment happy-dom
//
// Library compatibility: every library a frozen build saved must open in this
// build exactly as it was saved. Each fixture in library-compat/fixtures/
// holds the raw IndexedDB rows and preferences one frozen build wrote
// (`npm run library-fixture:capture`); see
// docs/web/library-test-data.md#library-compatibility-test.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { createBreakdownCache } from "../js/breakdown-cache";
import {
  commitPhrasebook,
  createDb,
  deleteDeck,
  exportAllData,
  getCards,
  getDecks,
  getReviewCards,
  initializeLibrary,
  restoreAllData,
  toggleCardStar,
} from "../js/db";
import { BREAKDOWN_CACHE_DATABASE_NAME, DATABASE_NAME } from "../js/storage-config";
import { loadFixture, readPreferences, summarizeLibrary } from "./library-compat/fixture";

const fixtures = Object.entries(import.meta.glob("./library-compat/fixtures/*.json", {
  eager: true,
  import: "default",
}));

// No build is frozen during the alpha (owner, 2026-12-10), so the folder can be empty; the beta
// captures the first fixture (docs/todo/busy-beetle/library-guarantees.md).
it("names each frozen library fixture after its build label", () => {
  for (const [path, fixture] of fixtures) expect(path.endsWith(`/${fixture.build.label}.json`)).toBe(true);
});

for (const [path, fixture] of fixtures) {
  describe(`library saved by the ${fixture.build.label} build (${path.split("/").pop()})`, () => {
    let indexedDB;
    const opened = [];

    async function openLibrary() {
      const store = createDb({ indexedDB, IDBKeyRange });
      opened.push(store);
      await initializeLibrary(store);
      return store;
    }

    beforeEach(async () => {
      indexedDB = new IDBFactory();
      localStorage.clear();
      await loadFixture(fixture, { indexedDB, IDBKeyRange, storage: localStorage });
    });

    afterEach(() => {
      while (opened.length) opened.pop().close();
    });

    it("opens every phrasebook, card, star and cover as the frozen build read them", async () => {
      const store = await openLibrary();
      expect(await summarizeLibrary(store)).toEqual(fixture.expected.library);
    });

    it("opens again after a second start without changing anything", async () => {
      (await openLibrary()).close();
      opened.pop();
      const store = await openLibrary();
      expect(await summarizeLibrary(store)).toEqual(fixture.expected.library);
    });

    it("keeps a library graph that this build's backup validates and restores", async () => {
      const store = await openLibrary();
      const backup = await exportAllData(store);
      const restored = createDb({ indexedDB: new IDBFactory(), IDBKeyRange });
      opened.push(restored);
      await restored.open();
      await restoreAllData(backup, restored);
      expect(await summarizeLibrary(restored)).toEqual(fixture.expected.library);
    });

    it("accepts new stars, phrasebooks and deletions", async () => {
      const store = await openLibrary();
      const [deck] = (await getDecks(null, store))
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
      const entry = (await getCards(deck.id, store)).find((candidate) => !candidate.membership?.starredAt);
      await toggleCardStar(deck.id, { cardId: entry.cardId }, store);
      expect((await getReviewCards(deck.id, store)).map((candidate) => candidate.cardId)).toContain(entry.cardId);

      const added = await commitPhrasebook({
        name: "Added after the update",
        lang: "es",
        groups: [{
          id: "6f1c1f0e-0000-4000-8000-000000000001",
          title: "Greetings",
          thingsToSay: [{
            id: "6f1c1f0e-0000-4000-8000-000000000002",
            card: { type: "phrase", lang: "es", text: "Hola.", translation: "Hello." },
          }],
          likelyExchanges: [],
          words: [],
          exampleConversation: [],
        }],
        selectedIndexes: [0],
      }, { store });
      expect((await getCards(added.id, store)).map((candidate) => candidate.card.text)).toEqual(["Hola."]);

      await deleteDeck(deck.id, store);
      expect((await getDecks(null, store)).map((candidate) => candidate.id)).not.toContain(deck.id);
    });

    it("keeps the remembered phrasebook, creation language and abilities", () => {
      expect(readPreferences()).toEqual(fixture.expected.preferences);
    });

    it("opens the phrase-breakdown cache and serves its stored entries", async () => {
      const cacheDatabase = fixture.databases.find((database) => database.name === BREAKDOWN_CACHE_DATABASE_NAME);
      expect(fixture.databases.map((database) => database.name)).toContain(DATABASE_NAME);
      const cache = createBreakdownCache({ indexedDB, IDBKeyRange });
      try {
        for (const entry of cacheDatabase?.rows.entries ?? []) {
          expect(await cache.get(entry.key)).toEqual(entry.value);
        }
      } finally {
        cache.db.close();
      }
    });
  });
}
