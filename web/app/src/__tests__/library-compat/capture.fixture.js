// @vitest-environment happy-dom
//
// Captures, or checks, the library compatibility fixture: a representative
// library written by this build's own storage code, stored as the raw
// IndexedDB rows and preferences that a learner's browser would hold.
//
//   npm run library-fixture:capture   write src/__tests__/library-compat/fixtures/<label>.json
//   npm run library-fixture:check     fail when this build writes something different
//   npm run dev-library:sample        write the same library as the test library dev-libraries/sample.json
//
// LIBRARY_FIXTURE_LABEL names the frozen build (default 2026-12-13). The run
// is deterministic: IDs come from a seeded generator and the clock is fixed,
// so the same build always writes the same fixture. Read
// docs/web/library-test-data.md#library-compatibility-test before capturing.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { createBreakdownCache } from "../../js/breakdown-cache";
import {
  commitPhrasebook,
  createDb,
  deleteDeck,
  getCards,
  getGroups,
  importCards,
  initializeLibrary,
  removeCardFromDeck,
  setDeckIllustration,
  toggleCardStar,
  updateDeckAccessTime,
  updateDeckEntryOrder,
  updateDeckMode,
  updateDeckName,
  updateDeckOrder,
  updateDeckReadingDisplay,
} from "../../js/db";
import { LIBRARY_SCHEMA_VERSION } from "../../js/library-types";
import { cardRequest, writeCache } from "../../js/phrase-breakdown";
import {
  setLastAbility,
  setLastCreationLanguage,
  setLastDeckId,
} from "../../js/preferences";
import { snapshotDatabase, snapshotPreferences } from "../../js/library-snapshot";
import { STAMP_ARTWORK, STAMP_PLAN } from "../../stories/support/stamp-artwork";
import { FIXTURE_FORMAT, loadFixture, readPreferences, summarizeLibrary } from "./fixture";

const MODE = process.env.LIBRARY_FIXTURE_MODE;
const LABEL = process.env.LIBRARY_FIXTURE_LABEL || "2026-12-13";
const FIXTURE_PATH = resolve(process.cwd(), `src/__tests__/library-compat/fixtures/${LABEL}.json`);
const SAMPLE_PATH = resolve(process.cwd(), "dev-libraries/sample.json");

const PNG_16_BY_9 = {
  dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAYAAAA7KqwyAAAAFklEQVR4nGP4sGVaAyWYYdSAUQOAGAAeWIiwsY03XwAAAABJRU5ErkJggg==",
  mediaType: "image/png",
  width: 16,
  height: 9,
};

const BREAKDOWN_USAGE = {
  model: "fixture", inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: null, durationMs: 1,
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Deterministic UUID for draft IDs, from a label. */
function draftId(label) {
  const hex = createHash("sha256").update(label).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Replaces random IDs with a seeded sequence, so every capture is identical. */
function seedRandom(seed) {
  let state = seed >>> 0;
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((array) => {
    for (let index = 0; index < array.length; index += 1) {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
      array[index] = ((value ^ (value >>> 14)) >>> 0) & 0xff;
    }
    return array;
  });
}

let clock = Date.parse("2026-12-13T09:00:00.000Z");
function tick(minutes = 1) {
  clock += minutes * 60_000;
  vi.setSystemTime(clock);
}

function phrase(id, lang, text, translation, extra = {}) {
  const { speaker, ...form } = extra;
  return {
    id: draftId(id),
    card: { type: "phrase", lang, text, translation, ...form },
    ...(speaker ? { speaker } : {}),
  };
}

function evidence(lang, text, translation, start, end, occurrenceLabel, form = {}) {
  return {
    snapshot: { lang, text, translation, ...form },
    ...(occurrenceLabel ? { ref: { occurrenceId: draftId(occurrenceLabel) } } : {}),
    span: { start, end },
  };
}

function word(lang, text, translation, partOfSpeech, senseKey, sources, form = {}) {
  return {
    card: { type: "word", lang, text, translation, partOfSpeech, senseKey, ...form },
    ...(sources ? { sources } : {}),
  };
}

const es = (id, text, translation, extra) => phrase(id, "es", text, translation, extra);

function dinnerTopics() {
  return [
    {
      id: draftId("dinner-ordering"),
      title: "Ordering",
      thingsToSay: [
        es("no-nuts", "Sin nueces, por favor.", "No nuts, please."),
        es("recommend", "¿Qué nos recomienda?", "What do you recommend?"),
        es("allergic", "Soy alérgico a los frutos secos.", "I'm allergic to nuts."),
      ],
      likelyExchanges: [{
        id: draftId("dinner-ordering-exchange"),
        title: "Ordering food",
        lines: [
          { speaker: "partner", responses: [es("what-to-have", "¿Qué van a tomar?", "What will you have?")] },
          { speaker: "you", responses: [
            es("paella", "La paella, por favor.", "The paella, please."),
            es("same", "Lo mismo, por favor.", "The same, please."),
          ] },
        ],
      }],
      words: [{
        id: draftId("dinner-ordering-family"),
        title: "At the table",
        items: [
          word("es", "nuez", "nut", "noun", "nut", [
            evidence("es", "Sin nueces, por favor.", "No nuts, please.", 4, 10, "no-nuts"),
          ]),
          word("es", "alérgico", "allergic", "adjective", "allergic", [
            evidence("es", "Soy alérgico a los frutos secos.", "I'm allergic to nuts.", 4, 12, "allergic"),
          ]),
        ],
      }],
      exampleConversation: [
        es("good-evening", "Buenas noches.", "Good evening.", { speaker: "you" }),
        es("welcome", "Bienvenidos.", "Welcome.", { speaker: "partner" }),
      ],
    },
    {
      id: draftId("dinner-small-talk"),
      title: "Small talk",
      thingsToSay: [es("nice-to-meet", "Encantado de conocerle.", "Nice to meet you.")],
      likelyExchanges: [{
        id: draftId("dinner-small-talk-exchange"),
        title: "Introductions",
        lines: [
          { speaker: "partner", responses: [es("you-are", "Tú debes de ser Alex.", "You must be Alex.")] },
          { speaker: "you", responses: [es("yes-i-am", "Sí, encantado.", "Yes, pleased to meet you.")] },
        ],
      }],
      words: [{
        id: draftId("dinner-small-talk-family"),
        title: "Family",
        items: [
          word("es", "suegra", "mother-in-law", "noun", "mother-in-law"),
          word("es", "suegro", "father-in-law", "noun", "father-in-law"),
        ],
      }],
      exampleConversation: [
        es("how-was-trip", "¿Qué tal el viaje?", "How was the trip?", { speaker: "partner" }),
        es("trip-fine", "Muy bien, gracias.", "Very good, thanks.", { speaker: "you" }),
      ],
    },
    {
      id: draftId("dinner-paying"),
      title: "Paying",
      thingsToSay: [es("the-bill", "La cuenta, por favor.", "The bill, please.")],
      likelyExchanges: [],
      words: [],
      exampleConversation: [],
    },
  ];
}

function kyotoTopics() {
  const ticket = "京都までの切符をください。";
  const ticketForm = {
    reading: [["京都", "きょうと"], ["までの", null], ["切符", "きっぷ"], ["をください。", null]],
    romanization: "Kyōto made no kippu o kudasai.",
  };
  return [{
    id: draftId("kyoto-tickets"),
    title: "Tickets",
    thingsToSay: [phrase("kyoto-ticket", "ja", ticket, "A ticket to Kyoto, please.", ticketForm)],
    likelyExchanges: [{
      id: draftId("kyoto-tickets-exchange"),
      title: "At the counter",
      lines: [
        { speaker: "partner", responses: [phrase("kyoto-how-many", "ja", "何枚ですか。", "How many tickets?")] },
        { speaker: "you", responses: [phrase("kyoto-one", "ja", "一枚です。", "One, please.")] },
      ],
    }],
    words: [{
      id: draftId("kyoto-tickets-family"),
      title: "Travel",
      items: [word("ja", "切符", "ticket", "noun", "ticket", [
        evidence("ja", ticket, "A ticket to Kyoto, please.", 5, 7, "kyoto-ticket", ticketForm),
      ], { reading: [["切符", "きっぷ"]], romanization: "kippu" }),
      word("ja", "京都", "Kyoto", "noun", "kyoto", [
        evidence("ja", ticket, "A ticket to Kyoto, please.", 0, 2, "kyoto-ticket", ticketForm),
      ], { reading: [["京都", "きょうと"]], romanization: "Kyōto" })],
    }],
    exampleConversation: [
      phrase("kyoto-excuse-me", "ja", "すみません。", "Excuse me.", { speaker: "you" }),
      phrase("kyoto-yes", "ja", "はい。", "Yes.", { speaker: "partner" }),
    ],
  }];
}

function pharmacyTopics() {
  return [{
    id: draftId("pharmacy-symptoms"),
    title: "Symptoms",
    thingsToSay: [
      es("pharmacy-antihistamine", "Necesito un antihistamínico.", "I need an antihistamine."),
      es("pharmacy-pollen", "Soy alérgico al polen.", "I'm allergic to pollen."),
    ],
    likelyExchanges: [],
    words: [{
      id: draftId("pharmacy-family"),
      title: "Health",
      items: [
        word("es", "alérgico", "allergic", "adjective", "allergic", [
          evidence("es", "Soy alérgico al polen.", "I'm allergic to pollen.", 4, 12, "pharmacy-pollen"),
        ]),
        word("es", "antihistamínico", "antihistamine", "noun", "antihistamine", [
          evidence("es", "Necesito un antihistamínico.", "I need an antihistamine.", 12, 27, "pharmacy-antihistamine"),
        ]),
      ],
    }],
    exampleConversation: [],
  }];
}

function scratchTopics() {
  return [{
    id: draftId("scratch-topic"),
    title: "Scratch",
    thingsToSay: [es("scratch-water", "Agua, por favor.", "Water, please.")],
    likelyExchanges: [],
    words: [{
      id: draftId("scratch-family"),
      title: "Drinks",
      items: [
        word("es", "agua", "water", "noun", "water", [
          evidence("es", "Agua, por favor.", "Water, please.", 0, 4, "scratch-water"),
        ]),
        word("es", "vaso", "glass", "noun", "drinking-glass"),
      ],
    }],
    exampleConversation: [],
  }];
}

function surfTopics() {
  return [{
    id: draftId("surf-lessons"),
    title: "Surf lessons",
    thingsToSay: [
      es("surf-board", "Quiero alquilar una tabla.", "I want to rent a board."),
      es("surf-first", "Es mi primera vez.", "It's my first time."),
    ],
    likelyExchanges: [],
    words: [{
      id: draftId("surf-family"),
      title: "At the beach",
      items: [
        word("es", "tabla", "board", "noun", "surfboard", [
          evidence("es", "Quiero alquilar una tabla.", "I want to rent a board.", 20, 25, "surf-board"),
        ]),
        word("es", "ola", "wave", "noun", "wave"),
      ],
    }],
    exampleConversation: [],
  }];
}

function findEntry(entries, text, predicate = () => true) {
  const entry = entries.find((candidate) => candidate.card.text === text && predicate(candidate));
  if (!entry) throw new Error(`No entry for ${text}`);
  return entry;
}

/** Writes the representative library with this build's own storage code. */
async function buildLibrary(env) {
  const store = createDb(env);
  await initializeLibrary(store);
  const cache = createBreakdownCache(env);

  tick();
  const dinnerIllustration = { requestId: "dinner-cover", prompt: "A family dinner table in Madrid at night" };
  const dinner = await commitPhrasebook({
    name: "Dinner in Madrid",
    lang: "es",
    generation: {
      seed: "Dinner with my partner's family in Madrid. I am allergic to nuts.",
      ability: "basics",
      answers: { "Who will you talk to?": "My partner's parents", Other: "They do not speak English" },
    },
    illustration: { ...dinnerIllustration, state: "pending" },
    groups: dinnerTopics(),
    selectedIndexes: [1, 0],
  }, { store });
  tick();
  await setDeckIllustration(dinner.id, dinnerIllustration.requestId,
    { ...dinnerIllustration, state: "ready", image: PNG_16_BY_9 }, store);

  tick();
  // Stamp-sheet artwork that failed.
  const kyotoIllustration = { kind: "stamps", requestId: "kyoto-cover", ...structuredClone(STAMP_PLAN) };
  const kyoto = await commitPhrasebook({
    name: "Train to Kyoto",
    lang: "ja",
    generation: { seed: "Buying a train ticket to Kyoto", ability: "none", answers: {} },
    illustration: { ...kyotoIllustration, state: "pending" },
    groups: kyotoTopics(),
    selectedIndexes: [0],
  }, { store });
  tick();
  await setDeckIllustration(kyoto.id, kyotoIllustration.requestId,
    { ...kyotoIllustration, state: "failed" }, store);

  tick();
  // A watercolor cover left pending, as when the app closes before the cover arrives.
  await commitPhrasebook({
    name: "Pharmacy",
    lang: "es",
    generation: { seed: "Buying antihistamines at a pharmacy", ability: "conversational", answers: {} },
    illustration: { requestId: "pharmacy-cover", prompt: "A Spanish pharmacy counter", state: "pending" },
    groups: pharmacyTopics(),
    selectedIndexes: [0],
  }, { store });

  tick();
  // Stamp-sheet artwork that arrived.
  const surfIllustration = { kind: "stamps", requestId: "surf-cover", ...structuredClone(STAMP_PLAN) };
  const surf = await commitPhrasebook({
    name: "Surf in Costa Rica",
    lang: "es",
    generation: { seed: "Surf lessons in Costa Rica", ability: "basics", answers: {} },
    illustration: { ...surfIllustration, state: "pending" },
    groups: surfTopics(),
    selectedIndexes: [0],
  }, { store });
  tick();
  await setDeckIllustration(surf.id, surfIllustration.requestId,
    { ...surfIllustration, state: "ready", artwork: structuredClone(STAMP_ARTWORK) }, store);

  tick();
  const scratch = await commitPhrasebook({
    name: "Scratch", lang: "es", groups: scratchTopics(), selectedIndexes: [0],
  }, { store });

  // Stars on a Thing to say, an exchange option, a shared Word and a Japanese phrase.
  tick();
  let dinnerEntries = await getCards(dinner.id, store);
  for (const [text, type] of [["Sin nueces, por favor.", "phrase"], ["La paella, por favor.", "phrase"], ["alérgico", "word"]]) {
    tick();
    await toggleCardStar(dinner.id, { cardId: findEntry(dinnerEntries, text, (entry) => entry.card.type === type).cardId }, store);
  }
  tick();
  await toggleCardStar(kyoto.id, { cardId: findEntry(await getCards(kyoto.id, store), "京都までの切符をください。").cardId }, store);
  tick();
  await toggleCardStar(scratch.id, { cardId: findEntry(await getCards(scratch.id, store), "agua").cardId }, store);

  // A Chunk starred from a phrase breakdown, and standalone imports.
  tick();
  await toggleCardStar(dinner.id, {
    card: {
      type: "chunk", lang: "es", text: "por favor", translation: "please",
      role: "politeness marker", explanation: "Softens a request.",
      source: evidence("es", "Sin nueces, por favor.", "No nuts, please.", 12, 21),
    },
  }, store);
  tick();
  await importCards([
    { card: { type: "phrase", lang: "es", text: "Otra botella de agua.", translation: "Another bottle of water." } },
    { card: { type: "phrase", lang: "es", text: "¿Está incluido el servicio?", translation: "Is service included?" } },
  ], dinner.id, store);
  tick();
  await importCards([word("es", "servilleta", "napkin", "noun", "napkin")], null, store);

  // Reorder the standalone phrases, remove one card and change settings.
  tick();
  dinnerEntries = await getCards(dinner.id, store);
  const keys = dinnerEntries.map((entry) => entry.key);
  const standalone = dinnerEntries
    .map((entry, index) => (entry.occurrence && !entry.occurrence.groupId ? index : -1))
    .filter((index) => index >= 0);
  const reversed = standalone.map((index) => keys[index]).reverse();
  standalone.forEach((index, position) => { keys[index] = reversed[position]; });
  await updateDeckEntryOrder(dinner.id, keys, store);
  tick();
  await removeCardFromDeck(findEntry(dinnerEntries, "¿Qué nos recomienda?").cardId, dinner.id, store);
  tick();
  await updateDeckName(dinner.id, "Dinner with the in-laws", store);
  await updateDeckOrder(dinner.id, "random", store);
  await updateDeckMode(kyoto.id, "review", store);
  await updateDeckReadingDisplay(kyoto.id, "romanization", store);
  tick();
  await updateDeckAccessTime(dinner.id, store);

  // A deleted phrasebook leaves its shared cards and their evidence behind.
  tick();
  await deleteDeck(scratch.id, store);

  // A cached phrase breakdown, opened in the dinner phrasebook.
  tick();
  dinnerEntries = await getCards(dinner.id, store);
  const noNuts = findEntry(dinnerEntries, "Sin nueces, por favor.", (entry) => entry.occurrence?.section === "thingsToSay");
  const group = (await getGroups(dinner.id, store)).find((candidate) => candidate.id === noNuts.occurrence.groupId);
  const deck = (await store.decks.get(dinner.id));
  const request = cardRequest(noNuts, deck, group);
  const snapshot = request.source.snapshot;
  const text = snapshot.text.replace(/\.$/u, "");
  await writeCache(request, {
    schemaVersion: 2,
    flags: [],
    chunks: [{
      start: 0,
      end: text.length,
      text,
      gloss: snapshot.translation,
      role: "request",
      explanation: "Asks for a dish without nuts.",
      words: [{
        card: {
          type: "word", lang: "es", text, translation: snapshot.translation,
          partOfSpeech: "expression", senseKey: "no-nuts-request",
        },
        sources: [{ snapshot, ref: request.source.ref, span: { start: 0, end: text.length } }],
      }],
      target: { kind: "word", index: 0 },
    }],
    usage: BREAKDOWN_USAGE,
  }, dinner.id, cache);

  tick();
  setLastDeckId(dinner.id);
  setLastAbility("es", "basics");
  setLastAbility("ja", "none");
  setLastCreationLanguage("ja");

  return { store, cache };
}

function currentCommit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

async function generateFixture() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
  seedRandom(20261213);
  localStorage.clear();

  const { store, cache } = await buildLibrary({ indexedDB: new IDBFactory(), IDBKeyRange });
  const fixture = {
    format: FIXTURE_FORMAT,
    build: { label: LABEL, commit: currentCommit(), librarySchemaVersion: LIBRARY_SCHEMA_VERSION },
    databases: [await snapshotDatabase(store), await snapshotDatabase(cache.db)],
    localStorage: snapshotPreferences(localStorage),
  };
  store.close();
  cache.db.close();

  // What the same build reads back after a restart.
  localStorage.clear();
  const indexedDB = new IDBFactory();
  await loadFixture(fixture, { indexedDB, IDBKeyRange, storage: localStorage });
  const reopened = createDb({ indexedDB, IDBKeyRange });
  await initializeLibrary(reopened);
  fixture.expected = { library: await summarizeLibrary(reopened), preferences: readPreferences() };
  reopened.close();
  return fixture;
}

function withoutCommit(fixture) {
  return { ...fixture, build: { ...fixture.build, commit: undefined } };
}

it.runIf(MODE === "sample")("write the sample test library", async () => {
  const { format, databases, localStorage: preferences } = await generateFixture();
  writeFileSync(SAMPLE_PATH, `${JSON.stringify({ format, databases, localStorage: preferences }, null, 2)}\n`);
});

it.runIf(MODE === "capture" || MODE === "check")(`${MODE} the ${LABEL} library fixture`, async () => {
  const fixture = await generateFixture();
  if (MODE === "capture") {
    mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
    writeFileSync(FIXTURE_PATH, `${JSON.stringify(fixture, null, 2)}\n`);
    return;
  }
  expect(existsSync(FIXTURE_PATH), `${FIXTURE_PATH} does not exist`).toBe(true);
  const committed = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
  expect(withoutCommit(fixture), "this build writes a different library than the fixture")
    .toEqual(withoutCommit(committed));
});
