// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardIdentity } from "@catchphrase/card-schema";
import {
  renderExplanations,
  renderReadyBody,
  renderSource,
} from "../components/phrase-breakdown";
import {
  breakdownCandidates,
  cacheKey,
  cardRequest,
  readCache,
  writeCache,
} from "../js/phrase-breakdown";
import { breakdownCache, createBreakdownCache } from "../js/breakdown-cache";
import { commitPhrasebook, db, deleteDeck, exportAllData, getCards, getGroups, toggleCardStar } from "../js/db";
import detailsPane from "../panes/details-pane";
import { createUIState, createHost } from "../js/uiState";
import { createDelegate } from "../js/delegate";
import contentPane from "../panes/content-pane";

vi.mock("../js/db", async (importOriginal) => {
  const actual = await importOriginal();
  const { IDBFactory, IDBKeyRange } = await import("fake-indexeddb");
  const store = actual.createDb({indexedDB:new IDBFactory(),IDBKeyRange});
  return {...actual,db:store,
    getCards:deckId=>actual.getCards(deckId,store),
    getGroups:deckId=>actual.getGroups(deckId,store),
    toggleCardStar:(deckId,target)=>actual.toggleCardStar(deckId,target,store),
  };
});

vi.mock("../js/breakdown-cache", async (importOriginal) => {
  const actual = await importOriginal();
  const { IDBFactory, IDBKeyRange } = await import("fake-indexeddb");
  return {...actual,breakdownCache:actual.createBreakdownCache({indexedDB:new IDBFactory(),IDBKeyRange})};
});

const api = vi.hoisted(() => ({
  getPhraseBreakdown: vi.fn(() => new Promise(() => {})),
  speak: vi.fn(),
}));

vi.mock("../js/tts", async (importOriginal) => ({
  ...(await importOriginal()),
  speak: api.speak,
}));

vi.mock("../js/phrasebook-api", () => ({
  getPhraseBreakdown: api.getPhraseBreakdown,
}));

const usage = {
  model: "test",
  inputTokens: 1,
  outputTokens: 1,
  totalTokens: 2,
  costUsd: null,
  durationMs: 1,
};

function root(html) {
  const element = document.createElement("div");
  element.innerHTML = html;
  return element;
}

function phraseEntry(snapshot, {
  cardId = "phrase-card",
  occurrenceId = "phrase-occurrence",
  deckId = "deck-a",
  groupId = "group-a",
  speaker = "partner",
} = {}) {
  return {
    key: occurrenceId,
    cardId,
    card: { type: "phrase", ...snapshot },
    occurrence: {
      id: occurrenceId,
      deckId,
      groupId,
      section: "exampleConversation",
      cardId,
      position: 0,
      translation: snapshot.translation,
      speaker,
    },
    sources: [],
  };
}

function wordCandidate(snapshot, {
  text = snapshot.text,
  translation = snapshot.translation,
  partOfSpeech = "adjective",
  senseKey = "high-temperature",
  span = { start: 0, end: snapshot.text.length },
  reading,
  ref,
} = {}) {
  return {
    card: {
      type: "word",
      lang: snapshot.lang,
      text,
      translation,
      partOfSpeech,
      senseKey,
      ...(reading ? { reading } : {}),
    },
    sources: [{ snapshot, ...(ref ? { ref } : {}), span }],
  };
}

function wordTargetBreakdown(snapshot, ref) {
  const word = wordCandidate(snapshot, { ref });
  return {
    schemaVersion: 2,
    flags: [],
    chunks: [{
      start: 0,
      end: snapshot.text.length,
      text: snapshot.text,
      gloss: snapshot.translation,
      role: "adjective",
      explanation: "Describes the subject.",
      words: [word],
      target: { kind: "word", index: 0 },
    }],
    usage,
  };
}

function chunkTargetBreakdown(snapshot, explanation = "Adds the topic particle.", ref) {
  const word = wordCandidate(snapshot, {
    text: "肉",
    translation: "meat",
    partOfSpeech: "noun",
    senseKey: "animal-flesh-food",
    span: { start: 0, end: 1 },
    reading: [["肉", "にく"]],
    ref,
  });
  return {
    schemaVersion: 2,
    flags: [],
    chunks: [{
      start: 0,
      end: snapshot.text.length,
      text: snapshot.text,
      gloss: "meat too",
      role: "topic phrase",
      explanation,
      words: [word],
      target: {
        kind: "chunk",
        card: {
          type: "chunk",
          lang: snapshot.lang,
          text: snapshot.text,
          translation: "meat too",
          source: { snapshot, ...(ref ? {ref} : {}), span: { start: 0, end: snapshot.text.length } },
          role: "topic phrase",
          explanation,
        },
      },
    }],
    usage,
  };
}

function readyState(entry, breakdown, { deck, targets = {} } = {}) {
  return {
    entry,
    ...(deck ? { deck } : {}),
    opener: document.createElement("button"),
    readingDisplay: "reading",
    showReadings: true,
    showEnglish: true,
    status: "ready",
    breakdown,
    error: null,
    selectedIndex: 0,
    requestId: 1,
    targets,
  };
}

let disposeModal;
beforeEach(async () => {
  sessionStorage.clear();
  await breakdownCache.clear();
  vi.stubGlobal("matchMedia", () => ({matches:true}));
  api.getPhraseBreakdown.mockReset();
  api.speak.mockReset();
  api.getPhraseBreakdown.mockImplementation(async ({source}) => source.snapshot.lang === "es"
    ? wordTargetBreakdown(source.snapshot,source.ref)
    : chunkTargetBreakdown(source.snapshot,undefined,source.ref));
  await db.open();
  await db.transaction("rw",db.tables,()=>Promise.all(db.tables.map(table=>table.clear())));
});
afterEach(() => {
  disposeModal?.();
  disposeModal = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mountSavedPhrase(snapshot) {
  const deck = await commitPhrasebook({
    name:"Source context",lang:snapshot.lang,selectedIndexes:[0],
    groups:[{id:crypto.randomUUID(),title:"Conversation",
      thingsToSay:[{id:crypto.randomUUID(),card:{type:"phrase",...snapshot}}],
      likelyExchanges:[{id:crypto.randomUUID(),title:"Options",lines:[
        {speaker:"you",responses:[{id:crypto.randomUUID(),card:{type:"phrase",...snapshot}}]},
        {speaker:"partner",responses:[{id:crypto.randomUUID(),card:{type:"phrase",...snapshot}}]},
      ]}],
      exampleConversation:[
        {id:crypto.randomUUID(),card:{type:"phrase",...snapshot},speaker:"you"},
        {id:crypto.randomUUID(),card:{type:"phrase",...snapshot},speaker:"partner"},
      ],words:[]}],
  },{store:db});
  const [entry] = await getCards(deck.id);
  document.body.innerHTML = `<main id="app"><div id="app-shell"><button id="source">Source</button></div>${detailsPane.render()}</main>`;
  const ui = createUIState({details:null,action:null,shell:{exposed:"foreground"},content:contentPane.initialState});
  ui.registerTransitions(contentPane.transitions);
  ui.registerTransitions(detailsPane.transitions);
  ui.transition("content/loaded",{deck,cards:[entry],groups:await getGroups(deck.id)});
  const stageEl = document.querySelector("#app");
  const layer = document.querySelector("#details-layer");
  disposeModal = detailsPane.bindEvents(layer,createHost({ui,stageEl,delegate:createDelegate(layer)}));
  const payload = {entry,deck,opener:document.querySelector("#source")};
  const before = await exportAllData(db);
  ui.transition("details/open",payload);
  await vi.waitFor(()=>expect(layer.querySelector(".details-target-star")?.disabled).toBe(false));
  return {ui,layer,payload,before,deck};
}

function touch(element, type, x, y) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = { length: 1, item: () => ({ clientX: x, clientY: y }) };
  Object.defineProperties(event, { touches: { value: point }, changedTouches: { value: point } });
  element.dispatchEvent(event);
}

describe("phrase breakdown request and cache", () => {
  it("uses the exact active occurrence and only its saved phrasebook context", () => {
    const snapshot = {
      lang: "ja",
      text: "食べません",
      translation: "I do not eat.",
      reading: [["食", "た"], ["べません", null]],
      romanization: "tabemasen",
    };
    const entry = phraseEntry(snapshot);
    entry.card.translation = "Canonical translation";
    const deck = {
      id: "deck-a",
      name: "Dinner",
      lang: "ja",
      createdAt: "2026-01-01T00:00:00.000Z",
      mode: "study",
      order: "default",
      readingDisplay: "reading",
      generation: {
        seed: "dinner",
        ability: "basics",
        answers: { Audience: "family" },
      },
    };
    const group = { id: "group-a", deckId: "deck-a", title: "At the table", position: 0 };

    expect(cardRequest(entry, deck, group)).toEqual({
      schemaVersion: 2,
      source: {
        snapshot,
        ref: { cardId: "phrase-card", occurrenceId: "phrase-occurrence" },
      },
      context: {
        generation: deck.generation,
        groupTitle: "At the table",
        speaker: "partner",
      },
    });
    expect(cardRequest(entry, undefined, group)).not.toHaveProperty("context");
  });

  it("analyzes an essential's exact meaning and topic without inventing a speaker", () => {
    const snapshot = {lang:"es",text:"Sin leche.",translation:"No milk."};
    const entry = phraseEntry(snapshot);
    entry.occurrence.section = "thingsToSay";
    delete entry.occurrence.speaker;
    const deck = {id:"deck-a",lang:"es",name:"Dinner",generation:{seed:"dinner",ability:"basics",answers:{}}};
    const group = {id:"group-a",deckId:deck.id,title:"Dietary needs",position:0,exchanges:[],wordFamilies:[]};
    const request = cardRequest(entry,deck,group);
    expect(request.source).toEqual({snapshot,ref:{cardId:entry.cardId,occurrenceId:entry.key}});
    expect(request.context).toEqual({generation:deck.generation,groupTitle:"Dietary needs"});
  });

  it("keys validated content by the exact request and removes invalid cache entries", async () => {
    const snapshot = { lang: "es", text: "caluroso", translation: "hot" };
    const request = cardRequest(phraseEntry(snapshot));
    const response = wordTargetBreakdown(snapshot, request.source.ref);
    await writeCache(request, response);
    expect(await readCache(request)).toEqual(response);

    const edited = cardRequest(phraseEntry({ ...snapshot, translation: "warm" }));
    expect(await readCache(edited)).toBeNull();

    const key = cacheKey(request);
    await breakdownCache.put(key, { ...response, schemaVersion: 1 });
    expect(await readCache(request)).toBeNull();
    expect(await breakdownCache.db.entries.get(key)).toBeUndefined();
    await expect(writeCache(request, { ...response, schemaVersion: 1 })).rejects.toThrow();
  });

  it("keeps validated analyses on the device for a later session", async () => {
    const { IDBFactory, IDBKeyRange } = await import("fake-indexeddb");
    const indexedDB = new IDBFactory();
    const snapshot = { lang: "es", text: "caluroso", translation: "hot" };
    const request = cardRequest(phraseEntry(snapshot));
    const response = wordTargetBreakdown(snapshot, request.source.ref);
    const first = createBreakdownCache({ indexedDB, IDBKeyRange });
    await writeCache(request, response, "deck-a", first);
    first.db.close();

    const later = createBreakdownCache({ indexedDB, IDBKeyRange });
    expect(await readCache(request, later)).toEqual(response);
    later.db.close();
  });

});

describe("target-discriminated rendering", () => {
  it("renders one control for an equivalent Word and distinct Chunk and Word controls otherwise", () => {
    const spanish = { lang: "es", text: "caluroso", translation: "hot" };
    const spanishBreakdown = wordTargetBreakdown(spanish);
    const spanishWord = spanishBreakdown.chunks[0].words[0];
    const spanishState = readyState(
      phraseEntry(spanish),
      spanishBreakdown,
      {
        deck: { id: "deck-a" },
        targets: {
          [cardIdentity(spanishWord.card)]: {
            cardId: "word-card",
            starredAt: null,
            pending: false,
          },
        },
      },
    );
    const equivalent = root(renderExplanations(spanishState, spanishBreakdown.chunks));
    expect(equivalent.querySelectorAll(".details-target-star")).toHaveLength(1);
    expect(equivalent.querySelector(".details-target-star").dataset.targetKind).toBe("word");

    const japanese = {
      lang: "ja",
      text: "肉も",
      translation: "meat too",
      reading: [["肉", "にく"], ["も", null]],
    };
    const japaneseBreakdown = chunkTargetBreakdown(japanese);
    const locations = breakdownCandidates(japaneseBreakdown);
    const targets = Object.fromEntries(locations.map(({ identity }, index) => [
      identity,
      {
        cardId: `card-${index}`,
        starredAt: index === 0 ? "2026-01-01T00:00:00.000Z" : null,
        pending: false,
      },
    ]));
    const distinct = root(renderExplanations(
      readyState(phraseEntry(japanese), japaneseBreakdown, {
        deck: { id: "deck-a" },
        targets,
      }),
      japaneseBreakdown.chunks,
    ));
    expect([...distinct.querySelectorAll(".details-target-star")]
      .map((button) => button.dataset.targetKind)).toEqual(["chunk", "word"]);
    expect(distinct.querySelector('[data-target-kind="chunk"]').getAttribute("aria-pressed")).toBe("true");
  });

  it("shares resolved pending, star, and error state by identity across repeated controls", () => {
    const snapshot = { lang: "es", text: "caluroso", translation: "hot" };
    const response = wordTargetBreakdown(snapshot);
    response.chunks.push({
      ...response.chunks[0],
      start: 8,
      end: 16,
    });
    const candidate = response.chunks[0].words[0];
    const identity = cardIdentity(candidate.card);
    const state = readyState(phraseEntry(snapshot), response, {
      deck: { id: "deck-a" },
      targets: {
        [identity]: {
          cardId: "word-card",
          starredAt: "2026-01-01T00:00:00.000Z",
          pending: true,
          error: "Still saving",
        },
      },
    });
    const content = root(renderExplanations(state, response.chunks));
    const controls = [...content.querySelectorAll(".details-target-star")];
    expect(controls).toHaveLength(2);
    expect(controls.every((button) =>
      button.disabled && button.getAttribute("aria-pressed") === "true")).toBe(true);
    expect([...content.querySelectorAll(".details-target-error")]
      .map((element) => element.textContent)).toEqual(["Still saving", "Still saving"]);
  });

  it("keeps stars unavailable without a phrasebook and renders hostile teaching literally", () => {
    const attack = '<img src=x onerror="alert(1)">';
    const snapshot = { lang: "es", text: "caluroso", translation: attack };
    const response = wordTargetBreakdown(snapshot);
    response.chunks[0].role = attack;
    response.chunks[0].explanation = attack;
    const state = readyState(phraseEntry(snapshot), response);
    const content = root(
      renderSource(state)
      + renderReadyBody(state)
      + renderExplanations(state, response.chunks),
    );
    expect(content.querySelector("img, [onerror]")).toBeNull();
    expect(content.querySelector(".details-word .card-term-definition").textContent)
      .toBe(`${attack} — ${attack}`);
    expect(content.querySelectorAll(".details-target-star")).toHaveLength(0);
    expect(content.querySelector('[data-action="details/regenerate"]')).toBeNull();
    expect(content.querySelector(".details-regenerate-error")).toBeNull();
    expect(content.querySelector('.details-tools, [data-region="details-count"], [data-action="details/toggle-all"]')).toBeNull();
    expect(content.querySelector(".details-save-unavailable").textContent)
      .toContain("Open a phrasebook");
  });

  it("renders an optional grammar point and example sentences, each with its own sound", () => {
    const attack = '<img src=x onerror="alert(1)">';
    const snapshot = {
      lang: "ja",
      text: "肉も",
      translation: "meat too",
      reading: [["肉", "にく"], ["も", null]],
    };
    const plain = chunkTargetBreakdown(snapshot);
    const bare = root(renderExplanations(readyState(phraseEntry(snapshot), plain), plain.chunks));
    expect(bare.querySelector(".details-grammar, .details-example")).toBeNull();
    expect(bare.querySelectorAll(".card-stack")).toHaveLength(1);

    const taught = chunkTargetBreakdown(snapshot);
    taught.chunks[0].grammar = { name: attack, note: attack };
    taught.chunks[0].examples = [
      { text: "魚も", translation: "fish too", reading: [["魚", "さかな"], ["も", null]], romanization: "sakana mo" },
      { text: attack, translation: attack, reading: [[attack, null]] },
    ];
    const content = root(renderExplanations(readyState(phraseEntry(snapshot), taught), taught.chunks));
    expect(content.querySelector("img, [onerror]")).toBeNull();
    expect(content.querySelector(".details-grammar summary").textContent).toBe(`Grammar: ${attack}`);
    expect(content.querySelector(".details-grammar p").textContent).toBe(attack);
    const examples = [...content.querySelectorAll(".details-example")];
    expect(examples.map((card) => card.querySelector(".card-term-english").textContent)).toEqual(["fish too", attack]);
    expect(examples[0].querySelector("rt").textContent).toBe("さかな");
    expect(examples.map((card) => card.querySelector(".card-speak").dataset))
      .toEqual([
        expect.objectContaining({ speakKind: "example", chunkIndex: "0", itemIndex: "0" }),
        expect.objectContaining({ speakKind: "example", chunkIndex: "0", itemIndex: "1" }),
      ]);
    // The chunk and its dictionary Word are spoken separately from the source phrase.
    expect([...content.querySelectorAll(".card-stack")[0].querySelectorAll(".card-speak")]
      .map((button) => button.dataset.speakKind)).toEqual(["chunk", "word"]);
  });

  it("marks a Chinese reading that misses a syllable wherever it is shown, and only then", () => {
    const snapshot = {
      lang: "zh",
      text: "很高兴。",
      translation: "Very glad.",
      reading: [["很高", "hěn"], ["兴", "xìng"], ["。", null]],
    };
    const response = chunkTargetBreakdown(snapshot);
    response.chunks[0].words = [
      wordCandidate(snapshot, { text: "高兴", translation: "happy", span: { start: 1, end: 3 }, reading: [["高", "gāo"], ["兴", "xìng"]] }),
      wordCandidate(snapshot, { text: "很", translation: "very", span: { start: 0, end: 1 }, reading: [["很", "hěnhěn"]] }),
    ];
    response.chunks[0].examples = [{ text: "谢谢。", translation: "Thanks.", reading: [["谢谢", "xiè"], ["。", null]] }];
    const state = readyState(phraseEntry(snapshot), response);
    const content = root(renderSource(state) + renderExplanations(state, response.chunks));
    const warned = (selector) => [...content.querySelectorAll(selector)]
      .map((card) => card.querySelector(".card-term-warning")?.textContent ?? null);
    expect(warned(".details-source-card")).toEqual(["Pronunciation may be incomplete"]);
    expect(warned(".details-chunk-target")).toEqual(["Pronunciation may be incomplete"]);
    expect(warned(".details-word")).toEqual([null, "Pronunciation may be incomplete"]);
    expect(warned(".details-example")).toEqual(["Pronunciation may be incomplete"]);
    expect([...content.querySelector(".details-source-card").querySelectorAll("ruby[data-reading-mismatch] rt")]
      .map((rt) => rt.textContent)).toEqual(["hěn"]);

    // Without readings on screen there is nothing to warn about.
    const hidden = root(renderSource({ ...state, showReadings: false })
      + renderExplanations({ ...state, showReadings: false }, response.chunks));
    expect(hidden.querySelector(".card-term-warning, [data-reading-mismatch]")).toBeNull();
  });

  it("keeps the same Chunk identity when regeneration changes explanation only", () => {
    const snapshot = {
      lang: "ja",
      text: "肉も",
      translation: "meat too",
      reading: [["肉", "にく"], ["も", null]],
    };
    const first = chunkTargetBreakdown(snapshot, "First explanation.");
    const regenerated = chunkTargetBreakdown(snapshot, "A clearer explanation.");
    expect(breakdownCandidates(first)[0].identity)
      .toBe(breakdownCandidates(regenerated)[0].identity);
  });
});

it("retries a failed initial load while keeping keyboard focus in the dialog and renders no regenerate button", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  document.body.innerHTML = `<main id="app"><div id="app-shell"><button id="source">Source</button></div>${detailsPane.render()}</main>`;
  const initial = {
    details: null,
    action: null,
    shell: { exposed: "foreground" },
    content: {
      deckId: null,
      deck: null,
      cards: [],
      groups: [],
      browse: null,
      tab: "words",
      editMode: false,
    },
  };
  const ui = createUIState(initial);
  ui.registerTransitions(detailsPane.transitions);
  const stageEl = document.querySelector("#app");
  const layer = document.querySelector("#details-layer");
  const cleanup = detailsPane.bindEvents(
    layer,
    createHost({ ui, stageEl, delegate: createDelegate(layer) }),
  );
  try {
    const snapshot = { lang: "es", text: "caluroso", translation: "hot" };
    ui.transition("details/open", {
      entry: phraseEntry(snapshot),
      opener: document.querySelector("#source"),
    });
    const requestId = ui.get("details").requestId;
    ui.transition("details/failed", {
      requestId,
      error: "Provider unavailable",
    });
    expect(ui.get("details").status).toBe("error");
    expect(layer.querySelector(".details-error").textContent)
      .toContain("Provider unavailable");

    const retry = layer.querySelector('[data-action="details/retry"]');
    retry.focus();
    retry.click();
    expect(ui.get("details").status).toBe("loading");
    expect(layer.querySelector('[role="dialog"]').contains(document.activeElement)).toBe(true);

    const retryRequestId = ui.get("details").requestId;
    const breakdown = wordTargetBreakdown(snapshot);
    ui.transition("details/loaded", { requestId: retryRequestId, breakdown });
    expect(ui.get("details").status).toBe("ready");
    expect(layer.querySelector('[data-action="details/regenerate"]')).toBeNull();
    expect(layer.querySelector(".details-regenerate-error")).toBeNull();
    expect(layer.querySelector('.details-tools, [data-region="details-count"], [data-action="details/toggle-all"]')).toBeNull();
  } finally {
    cleanup();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  }
});

describe("durable modal lifecycle", () => {
  it("writes nothing on open or close and re-resolves cached stars from the library", async () => {
    const {ui,layer,payload,before} = await mountSavedPhrase({lang:"es",text:"caluroso",translation:"hot"});
    expect(await exportAllData(db)).toEqual(before);
    const candidate = ui.get("details").breakdown.chunks[0].words[0];
    ui.transition("details/close");
    expect(await exportAllData(db)).toEqual(before);
    const saved = await toggleCardStar(payload.deck.id,candidate);
    ui.transition("details/open",payload);
    await vi.waitFor(()=>expect(layer.querySelector(".details-target-star")?.getAttribute("aria-pressed")).toBe("true"));
    expect(api.getPhraseBreakdown).toHaveBeenCalledTimes(1);
    layer.querySelector(".details-target-star").click();
    await vi.waitFor(()=>expect(layer.querySelector(".details-target-star").getAttribute("aria-pressed")).toBe("false"));
    expect(await db.cards.get(saved.cardId)).toBeDefined();
    expect(await db.memberships.get([payload.deck.id,saved.cardId])).toMatchObject({starredAt:null});
    expect(await db.provenance.where("cardId").equals(saved.cardId).count()).toBe(1);
  });

  it("caches and stars a dictionary Word without inventing source evidence", async () => {
    api.getPhraseBreakdown.mockImplementation(async ({source}) => {
      const response = chunkTargetBreakdown(source.snapshot,undefined,source.ref);
      delete response.chunks[0].words[0].sources;
      response.flags = [{code:"word-source-missing",chunkIndex:0,wordIndex:0,reason:"unresolved"}];
      return response;
    });
    const {ui,layer,payload,deck} = await mountSavedPhrase({
      lang:"ja",text:"肉も",translation:"meat too",reading:[["肉","にく"],["も",null]],
    });
    layer.querySelector('[data-target-kind="word"]').click();
    await vi.waitFor(() => expect(
      layer.querySelector('[data-target-kind="word"]').getAttribute("aria-pressed"),
    ).toBe("true"));
    const saved = (await getCards(deck.id)).find(entry => entry.card.type === "word");
    expect(saved.card.text).toBe("肉");
    expect(saved.membership.starredAt).not.toBeNull();
    expect(saved.sources).toEqual([]);
    expect(await db.provenance.where("cardId").equals(saved.cardId).count()).toBe(0);
    ui.transition("details/close");
    ui.transition("details/open",payload);
    await vi.waitFor(() => expect(
      layer.querySelector('[data-target-kind="word"]')?.getAttribute("aria-pressed"),
    ).toBe("true"));
    expect(api.getPhraseBreakdown).toHaveBeenCalledTimes(1);
  });

  it("rolls back a failed candidate insert and leaves the star and inline error intact", async () => {
    const {layer,before} = await mountSavedPhrase({lang:"es",text:"caluroso",translation:"hot"});
    const fail = () => { throw new Error("Membership write failed"); };
    db.memberships.hook("creating",fail);
    try {
      const button = layer.querySelector(".details-target-star");
      button.click();
      expect(button.disabled).toBe(true);
      await vi.waitFor(()=>expect(layer.querySelector(".details-target-error").textContent).toContain("Membership write failed"));
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(await exportAllData(db)).toEqual(before);
    } finally {
      db.memberships.hook("creating").unsubscribe(fail);
    }
  });

  it("keeps modal scroll position when starring Chunk and Word targets and omits Regenerate", async () => {
    const snapshot = {lang:"ja",text:"肉も",translation:"meat too",reading:[["肉","にく"],["も",null]]};
    const {ui,layer,deck} = await mountSavedPhrase(snapshot);
    const scroll = layer.querySelector(".details-scroll");
    scroll.scrollTop = 73;
    layer.querySelector('[data-target-kind="chunk"]').click();
    await vi.waitFor(()=>expect(layer.querySelector('[data-target-kind="chunk"]').getAttribute("aria-pressed")).toBe("true"));
    layer.querySelector('[data-target-kind="word"]').click();
    await vi.waitFor(()=>expect(layer.querySelector('[data-target-kind="word"]').getAttribute("aria-pressed")).toBe("true"));
    expect(ui.get("details").status).toBe("ready");
    expect(ui.get("details").selectedIndex).toBe(0);
    expect(scroll.scrollTop).toBe(73);
    expect(layer.querySelector('[data-action="details/regenerate"]')).toBeNull();
    const saved = (await getCards(deck.id)).find(entry=>entry.card.type==="chunk");
    expect((await db.cards.get(saved.cardId)).content.explanation).toBe("Adds the topic particle.");
    expect(await db.cards.count()).toBe(3);
  });

  it("slides up from the bottom via double-rAF CSS transition without hiding the clicked card, and slides down from a swipe release offset", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const frames = new Map();
    let nextFrameId = 1;
    vi.stubGlobal("requestAnimationFrame", (cb) => {
      const id = nextFrameId++;
      frames.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id) => {
      frames.delete(id);
    });
    const flushFrame = () => {
      const pending = [...frames.entries()];
      frames.clear();
      pending.forEach(([, cb]) => cb(0));
    };
    const dispatchTransitionEnd = (target, propertyName) => {
      const event = new Event("transitionend", { bubbles: true });
      Object.defineProperty(event, "propertyName", { value: propertyName });
      target.dispatchEvent(event);
    };

    const snapshot = { lang: "es", text: "caluroso", translation: "hot" };
    document.body.innerHTML = `<main id="app"><div id="app-shell"><div class="card-row"><button id="source">Source</button></div></div>${detailsPane.render()}</main>`;
    const ui = createUIState({ details: null, action: null, shell: { exposed: "foreground" }, content: contentPane.initialState });
    ui.registerTransitions(detailsPane.transitions);
    const stageEl = document.querySelector("#app");
    const layer = document.querySelector("#details-layer");
    const surface = layer.querySelector(".details-surface");
    const closeButton = layer.querySelector(".details-close");
    const cardRow = document.querySelector(".card-row");
    const opener = document.querySelector("#source");

    disposeModal = detailsPane.bindEvents(layer, createHost({ ui, stageEl, delegate: createDelegate(layer) }));
    const payload = { entry: phraseEntry(snapshot), opener };

    ui.transition("details/open", payload);
    expect(cardRow.hasAttribute("data-details-origin")).toBe(false);
    expect(opener.hasAttribute("data-details-origin")).toBe(false);
    expect(layer.dataset.detailsState).toBe("opening");
    expect(frames.size).toBe(1);

    flushFrame();
    expect(layer.dataset.detailsState).toBe("opening");
    expect(frames.size).toBe(1);

    flushFrame();
    expect(layer.dataset.detailsState).toBe("open");
    expect(document.activeElement).toBe(closeButton);

    ui.transition("details/close");
    expect(layer.dataset.detailsState).toBe("closing");
    dispatchTransitionEnd(surface, "opacity");
    expect(layer.dataset.detailsState).toBe("closing");

    dispatchTransitionEnd(surface, "transform");
    expect(layer.dataset.detailsState).toBe("closed");
    expect(cardRow.hasAttribute("data-details-origin")).toBe(false);
    expect(document.activeElement).toBe(opener);

    ui.transition("details/open", payload);
    flushFrame();
    flushFrame();
    expect(layer.dataset.detailsState).toBe("open");

    touch(surface, "touchstart", 100, 100);
    touch(surface, "touchmove", 100, 220);
    expect(surface.hasAttribute("data-dragging")).toBe(true);
    expect(surface.style.transform).toBe("translateY(120px)");
    touch(surface, "touchend", 100, 220);

    expect(surface.hasAttribute("data-dragging")).toBe(false);
    expect(layer.dataset.detailsState).toBe("closing");
    expect(surface.style.transform).toBe("");

    dispatchTransitionEnd(surface, "transform");
    expect(layer.dataset.detailsState).toBe("closed");
    expect(surface.style.transform).toBe("");
    expect(document.activeElement).toBe(opener);

    // Closing while still in the pre-transition "opening" frame settles immediately.
    ui.transition("details/open", payload);
    expect(layer.dataset.detailsState).toBe("opening");
    ui.transition("details/close");
    expect(layer.dataset.detailsState).toBe("closed");
    expect(frames.size).toBe(0);
    expect(document.activeElement).toBe(opener);
  });

  it("speaks the chunk, its Word, and an example by their own readings", async () => {
    const snapshot = {lang:"ja",text:"肉も",translation:"meat too",reading:[["肉","にく"],["も",null]]};
    api.getPhraseBreakdown.mockImplementationOnce(async ({source}) => {
      const breakdown = chunkTargetBreakdown(source.snapshot,undefined,source.ref);
      breakdown.chunks[0].examples = [{text:"魚も",translation:"fish too",reading:[["魚","さかな"],["も",null]]}];
      return breakdown;
    });
    const {layer} = await mountSavedPhrase(snapshot);
    for (const kind of ["chunk","word","example"]) layer.querySelector(`[data-speak-kind="${kind}"]`).click();
    expect(api.speak.mock.calls).toEqual([["肉も","ja"],["にく","ja"],["さかなも","ja"]]);
  });

  it("dismisses like Close on a downward swipe from the top, but not on a short swipe or while scrolled", async () => {
    const {ui,layer} = await mountSavedPhrase({lang:"es",text:"caluroso",translation:"hot"});
    const surface = layer.querySelector(".details-surface");
    const scroll = layer.querySelector(".details-scroll");
    const swipe = (fromY,toY) => {
      touch(surface,"touchstart",100,fromY);
      touch(surface,"touchmove",100,toY);
      touch(surface,"touchend",100,toY);
    };
    swipe(100,160);
    expect(ui.get("details")).not.toBeNull();
    expect(surface.style.transform).toBe("");
    scroll.scrollTop = 50;
    swipe(100,400);
    expect(ui.get("details")).not.toBeNull();
    scroll.scrollTop = 0;
    touch(surface,"touchstart",100,100);
    touch(surface,"touchmove",100,150);
    expect(surface.style.transform).toBe("translateY(50px)");
    touch(surface,"touchmove",100,200);
    touch(surface,"touchend",100,200);
    expect(ui.get("details")).toBeNull();
    expect(layer.dataset.detailsState).toBe("closed");
    expect(surface.style.transform).toBe("");
    expect(document.activeElement).toBe(document.querySelector("#source"));
  });

  it("retains an explicit star committed after navigation without reopening or patching the new view", async () => {
    const {ui,layer,deck} = await mountSavedPhrase({lang:"es",text:"caluroso",translation:"hot"});
    const leaveDuringWrite = () => { ui.transition("content/select-deck",{id:"another-book"}); };
    db.memberships.hook("creating",leaveDuringWrite);
    try {
      layer.querySelector(".details-target-star").click();
      await vi.waitFor(()=>expect(ui.get("details")).toBeNull());
      await vi.waitFor(async ()=>expect(await db.cards.where("type").equals("word").count()).toBe(1));
      const saved = await db.cards.where("type").equals("word").first();
      expect((await db.memberships.get([deck.id,saved.id])).starredAt).not.toBeNull();
      expect(ui.get("content").deckId).toBe("another-book");
      expect(ui.get("content").cards).toEqual([]);
    } finally {
      db.memberships.hook("creating").unsubscribe(leaveDuringWrite);
    }
  });

  it("fails atomically if the active phrasebook was deleted before saving", async () => {
    const {layer,deck} = await mountSavedPhrase({lang:"es",text:"caluroso",translation:"hot"});
    await deleteDeck(deck.id,db);
    const before = await exportAllData(db);
    layer.querySelector(".details-target-star").click();
    await vi.waitFor(()=>expect(layer.querySelector(".details-target-error").hidden).toBe(false));
    expect(layer.querySelector(".details-target-star").getAttribute("aria-pressed")).toBe("false");
    expect(await exportAllData(db)).toEqual(before);
  });
});
