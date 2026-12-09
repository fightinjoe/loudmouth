// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { entryContextLabel, entryTab, getDeckTabs, getTopics, resolveTab } from "../js/phrasebook-tabs";
import { renderDeckBody } from "../panes/content-pane-render";
import { STAMP_ARTWORK, STAMP_PLAN } from "../stories/support/stamp-artwork";

const deck = {
  id: "d1",
  name: "Dinner phrasebook",
  lang: "ja",
  createdAt: "2026-01-01T00:00:00.000Z",
  mode: "study",
  order: "default",
  readingDisplay: "reading",
};

const starredAt = "2026-02-01T00:00:00.000Z";

const membership = (cardId, position, starred = null) => ({
  deckId: deck.id,
  cardId,
  createdAt: "2026-01-01T00:00:00.000Z",
  position,
  starredAt: starred,
});

const phrase = (key, cardId, translation, occurrence = {}) => ({
  key,
  cardId,
  card: {
    type: "phrase",
    lang: "ja",
    text: "どうぞ",
    translation,
  },
  membership: membership(cardId, 0),
  occurrence: {
    id: key,
    deckId: deck.id,
    cardId,
    position: occurrence.position ?? 0,
    translation,
    ...(occurrence.groupId ? { groupId: occurrence.groupId, section: occurrence.section ?? "exampleConversation" } : {}),
    ...(occurrence.speaker ? { speaker: occurrence.speaker } : {}),
    ...(occurrence.exchangeId ? { exchangeId: occurrence.exchangeId, turnIndex: occurrence.turnIndex } : {}),
  },
  sources: [],
});

const word = {
  key: '["d1","word-1"]',
  cardId: "word-1",
  card: {
    type: "word",
    lang: "ja",
    text: "水",
    translation: "water",
    partOfSpeech: "noun",
    senseKey: "water",
  },
  membership: membership("word-1", 0),
  sources: [],
};

const chunk = {
  key: '["d1","chunk-1"]',
  cardId: "chunk-1",
  card: {
    type: "chunk",
    lang: "ja",
    text: "肉も",
    translation: "meat too",
    role: "topic phrase",
    explanation: "Adds meat to the list.",
    source: {
      snapshot: {
        lang: "ja",
        text: "肉も魚も食べません。",
        translation: "I don't eat meat or fish.",
      },
      span: { start: 0, end: 2 },
    },
  },
  membership: membership("chunk-1", 0),
  sources: [],
};

const star = (entry) => ({ ...entry, membership: membership(entry.cardId, entry.membership.position, starredAt) });

/** A word placed in a topic's word family. */
const placed = (key, groupId, familyId, translation, position = 0, starred = null) => ({
  ...word, key, cardId: key, card: { ...word.card, translation, senseKey: translation },
  membership: membership(key, position, starred),
  wordPlacement: { id: key, deckId: deck.id, groupId, familyId, cardId: key, position },
});

/** Two topics titled "Ordering", stored out of position order. */
const groups = [
  { id: "group-later", deckId: deck.id, title: "Ordering", position: 1, exchanges: [], wordFamilies: [] },
  { id: "group-first", deckId: deck.id, title: "Ordering", position: 0,
    exchanges: [{ id: "exchange-first", title: "An invitation", position: 0 }],
    wordFamilies: [{ id: "family-first", title: "Drinks", position: 0 }] },
];

/** Three topics: Ordering and Paying with content (one family and one exchange left empty), Small talk without any. */
const restaurant = [
  { id: "g-order", deckId: deck.id, title: "Ordering", position: 0,
    exchanges: [{ id: "x-table", title: "Getting a table", position: 0 }, { id: "x-empty", title: "Unused", position: 1 }],
    wordFamilies: [{ id: "f-drinks", title: "Drinks", position: 0 }, { id: "f-empty", title: "Cutlery", position: 1 }] },
  { id: "g-pay", deckId: deck.id, title: "Paying", position: 1,
    exchanges: [{ id: "x-bill", title: "Asking for the bill", position: 0 }],
    wordFamilies: [{ id: "f-money", title: "Money", position: 0 }] },
  { id: "g-quiet", deckId: deck.id, title: "Small talk", position: 2, exchanges: [], wordFamilies: [] },
];

const restaurantEntries = () => [
  placed("w-water", "g-order", "f-drinks", "water", 0),
  placed("w-tea", "g-order", "f-drinks", "tea", 1),
  placed("w-yen", "g-pay", "f-money", "yen", 0),
  phrase("say-menu", "say-menu", "The menu, please", { groupId: "g-order", section: "thingsToSay", position: 0 }),
  phrase("say-water", "say-water", "Water, please", { groupId: "g-order", section: "thingsToSay", position: 1 }),
  phrase("say-card", "say-card", "By card, please", { groupId: "g-pay", section: "thingsToSay", position: 0 }),
  phrase("table-ask", "table-ask", "A table for two", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 0, speaker: "you" }),
  phrase("table-reply", "table-reply", "This way", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 1, speaker: "partner" }),
  phrase("bill-ask", "bill-ask", "The bill, please", { groupId: "g-pay", section: "likelyExchanges", exchangeId: "x-bill", turnIndex: 0, speaker: "you" }),
  phrase("loose", "loose", "Imported"),
];

const conversationLines = (groupId, count) => Array.from({ length: count }, (_, index) =>
  phrase(`${groupId}-line-${index}`, `${groupId}-line-${index}`, `Line ${index}`, {
    groupId, section: "exampleConversation", position: index, speaker: index % 2 ? "partner" : "you",
  }));

function render(entries, deckGroups, tab = "words", targetDeck = deck) {
  const root = document.createElement("div");
  root.innerHTML = renderDeckBody(targetDeck, entries, deckGroups, tab);
  return root;
}

const tabKeys = (tabs) => tabs.map((tab) => tab.key);

/** Each section of a tab as its key, title, and entry keys (exchanges: per turn). */
const tabSections = (tabs, key) => tabs.find((tab) => tab.key === key).sections.map((section) => [
  section.key, section.title,
  section.kind === "exchange"
    ? section.turns.map((turn) => turn.map((entry) => entry.key))
    : section.entries.map((entry) => entry.key),
]);

/** Each rendered section of a page as its key, heading, and row entry keys. */
const pageSections = (root, tab) => [...root.querySelectorAll(`.book-page[data-tab="${tab}"] .book-group`)].map((group) => [
  group.dataset.sectionKey,
  group.querySelector('[data-region="section-title"]').textContent,
  [...group.querySelectorAll(".card-row-wrapper")].map((row) => row.dataset.entryKey),
]);

const rowKeys = (container) => [...container.querySelectorAll(".card-row-wrapper")].map((row) => row.dataset.entryKey);

describe("phrasebook tabs", () => {
  it("always offers the four categories, adding Starred only while something is starred or it is kept open", () => {
    const categories = ["words", "phrases", "exchanges", "conversation"];
    expect(tabKeys(getDeckTabs([], []))).toEqual(categories);
    expect(tabKeys(getDeckTabs(restaurantEntries(), restaurant))).toEqual(categories);

    const entries = restaurantEntries();
    entries[3] = star(entries[3]);
    expect(tabKeys(getDeckTabs(entries, restaurant))).toEqual([...categories, "starred"]);

    const kept = getDeckTabs(restaurantEntries(), restaurant, { keepStarred: true });
    expect(tabKeys(kept)).toEqual([...categories, "starred"]);
    expect(kept.at(-1).sections).toEqual([]);
  });

  it("resolves a missing Starred tab to Words and keeps any tab the phrasebook has", () => {
    const tabs = getDeckTabs(restaurantEntries(), restaurant);
    expect(resolveTab(tabs, "starred")).toBe("words");
    expect(resolveTab(tabs, "conversation")).toBe("conversation");
  });

  it("composes each category from every topic in stored order, omitting empty sections and ending with collections", () => {
    const entries = [...restaurantEntries(), ...conversationLines("g-pay", 2), word, chunk];
    const tabs = getDeckTabs(entries, restaurant);

    expect(tabSections(tabs, "words")).toEqual([
      ["family:f-drinks", "Drinks", ["w-water", "w-tea"]],
      ["family:f-money", "Money", ["w-yen"]],
      ["words", "Saved words", [word.key]],
      ["chunks", "Saved chunks", [chunk.key]],
    ]);
    expect(tabSections(tabs, "phrases")).toEqual([
      ["topic:g-order", "Ordering", ["say-menu", "say-water"]],
      ["topic:g-pay", "Paying", ["say-card"]],
      ["translations", "Translations", ["loose"]],
    ]);
    expect(tabSections(tabs, "exchanges")).toEqual([
      ["exchange:x-table", "Getting a table", [["table-ask"], ["table-reply"]]],
      ["exchange:x-bill", "Asking for the bill", [["bill-ask"]]],
    ]);
    expect(tabSections(tabs, "conversation")).toEqual([
      ["conversation:g-pay", "Paying", ["g-pay-line-0", "g-pay-line-1"]],
    ]);
  });

  it("keeps duplicate-title topics distinct by group ID", () => {
    const entries = [
      phrase("later-row", "phrase-c", "later group", { groupId: "group-later" }),
      phrase("first-row", "phrase-d", "first group", { groupId: "group-first" }),
      phrase("later-say", "phrase-e", "later say", { groupId: "group-later", section: "thingsToSay" }),
      phrase("first-say", "phrase-f", "first say", { groupId: "group-first", section: "thingsToSay" }),
    ];
    const tabs = getDeckTabs(entries, groups);
    expect(tabSections(tabs, "conversation")).toEqual([
      ["conversation:group-first", "Ordering", ["first-row"]],
      ["conversation:group-later", "Ordering", ["later-row"]],
    ]);
    expect(tabSections(tabs, "phrases")).toEqual([
      ["topic:group-first", "Ordering", ["first-say"]],
      ["topic:group-later", "Ordering", ["later-say"]],
    ]);
  });

  it.each([
    ["a placed word", placed("w", "g-order", "f-drinks", "water"), "words"],
    ["a key phrase", phrase("p", "p", "please", { groupId: "g-order", section: "thingsToSay" }), "phrases"],
    ["an exchange line", phrase("x", "x", "hello", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 0 }), "exchanges"],
    ["a conversation line", phrase("c", "c", "hi", { groupId: "g-order", section: "exampleConversation" }), "conversation"],
    ["an unplaced phrase", phrase("t", "t", "imported"), "phrases"],
    ["an unplaced word", word, "words"],
    ["a chunk", chunk, "words"],
  ])("shows %s in context on its category tab", (_name, entry, tab) => {
    expect(entryTab(entry)).toBe(tab);
  });

  it.each([
    ["a placed word", placed("w", "g-order", "f-drinks", "water"), "Ordering · Drinks"],
    ["a key phrase", phrase("p", "p", "please", { groupId: "g-pay", section: "thingsToSay" }), "Paying"],
    ["an unplaced phrase", phrase("t", "t", "imported"), "Translations"],
    ["an unplaced word", word, "Saved words"],
    ["a chunk", chunk, "Saved chunks"],
  ])("labels %s with its context", (_name, entry, label) => {
    expect(entryContextLabel(entry, getTopics([entry], restaurant))).toBe(label);
  });
});

describe("phrasebook tab rendering", () => {
  it("renders every category page behind a tablist with the requested tab selected", () => {
    const root = render([...restaurantEntries(), ...conversationLines("g-order", 2)], restaurant, "exchanges");

    const reader = root.querySelector('.phrasebook-reader[data-region="textbook-reader"]');
    expect(reader.dataset.activeTab).toBe("exchanges");
    expect(root.querySelector('.book-tabs[role="tablist"][data-region="deck-tabs"]')).not.toBeNull();
    expect([...root.querySelectorAll('.book-tab[role="tab"]')].map((tab) => [
      tab.dataset.tab, tab.textContent.trim(), tab.getAttribute("aria-selected"), tab.getAttribute("tabindex"), tab.dataset.action,
    ])).toEqual([
      ["words", "Words", "false", "-1", "content/set-tab"],
      ["phrases", "Phrases", "false", "-1", "content/set-tab"],
      ["exchanges", "Exchanges", "true", "0", "content/set-tab"],
      ["conversation", "Conversation", "false", "-1", "content/set-tab"],
    ]);
    expect([...root.querySelectorAll(".book-page")].map((page) => page.dataset.tab))
      .toEqual(["words", "phrases", "exchanges", "conversation"]);
    expect(root.querySelector(".book-review")).toBeNull();
  });

  it("selects a requested category tab without adding an empty Starred tab", () => {
    const root = render(restaurantEntries(), restaurant, "phrases");
    expect(root.querySelector(".phrasebook-reader").dataset.activeTab).toBe("phrases");
    expect(root.querySelector('.book-tab[data-tab="starred"]')).toBeNull();
  });

  it("keeps an open Starred tab after its last star, with Review disabled and an empty note", () => {
    const root = render(restaurantEntries(), restaurant, "starred");
    expect(root.querySelector(".phrasebook-reader").dataset.activeTab).toBe("starred");
    const tab = root.querySelector('.book-tab[data-tab="starred"]');
    expect([tab.getAttribute("aria-selected"), tab.getAttribute("aria-label")]).toEqual(["true", "Starred, 0 cards"]);
    const page = root.querySelector('.book-page[data-tab="starred"]');
    expect(page.querySelector('.book-review [data-action="content/review"]').disabled).toBe(true);
    expect(page.querySelector(".book-group")).toBeNull();
    expect(page.querySelector(".book-page-empty").textContent).toBe("No starred cards.");
  });

  it("renders sections as collapsible groups with section-local reorder regions", () => {
    const entries = [...restaurantEntries(), ...conversationLines("g-pay", 2), word, chunk];
    const root = render(entries, restaurant);

    expect(pageSections(root, "words")).toEqual([
      ["family:f-drinks", "Drinks", ["w-water", "w-tea"]],
      ["family:f-money", "Money", ["w-yen"]],
      ["words", "Saved words", [word.key]],
      ["chunks", "Saved chunks", [chunk.key]],
    ]);
    expect(pageSections(root, "phrases")).toEqual([
      ["topic:g-order", "Ordering", ["say-menu", "say-water"]],
      ["topic:g-pay", "Paying", ["say-card"]],
      ["translations", "Translations", ["loose"]],
    ]);
    expect(pageSections(root, "exchanges")).toEqual([
      ["exchange:x-table", "Getting a table", ["table-ask", "table-reply"]],
      ["exchange:x-bill", "Asking for the bill", ["bill-ask"]],
    ]);
    expect(pageSections(root, "conversation")).toEqual([["conversation:g-pay", "Paying", ["g-pay-line-0", "g-pay-line-1"]]]);

    const label = root.querySelector('[data-section-key="family:f-drinks"] .book-group-label');
    expect([label.dataset.action, label.getAttribute("aria-expanded")]).toEqual(["content/toggle-section", "true"]);
    expect(root.querySelector(`#${label.getAttribute("aria-controls").replace(/[:%]/g, "\\$&")}`).dataset.region).toBe("section-cards");
    expect([...root.querySelectorAll('.book-page:not([data-tab="exchanges"]) [data-region="section-cards"]')]
      .map((stack) => stack.dataset.reorderRegion)).toEqual([
      "family:f-drinks", "family:f-money", "words", "chunks",
      "thingsToSay:g-order", "thingsToSay:g-pay", "translations",
      "exampleConversation:g-pay",
    ]);
    expect(root.querySelector(".book-group-speak")).toBe(root.querySelector('.book-page[data-tab="exchanges"] .book-group-speak'));
  });

  it("renders all 18 Words of a topic with three families", () => {
    const families = ["Food", "Drinks", "Table"].map((title, position) => ({ id: `family-${position}`, title, position }));
    const wordy = [{ id: "g-wordy", deckId: deck.id, title: "At the table", position: 0, exchanges: [], wordFamilies: families }];
    const keys = (family) => Array.from({ length: 6 }, (_, position) => `${family.id}-word-${position}`);
    const entries = families.flatMap((family) => keys(family).map((key, position) =>
      placed(key, "g-wordy", family.id, `${family.title} ${position}`, position)));
    expect(entries).toHaveLength(18);

    const root = render(entries, wordy);
    expect(pageSections(root, "words")).toEqual(families.map((family) => [`family:${family.id}`, family.title, keys(family)]));
    for (const family of families) {
      expect(rowKeys(root.querySelector(`[data-reorder-region="family:${family.id}"]`))).toEqual(keys(family));
    }
    expect(root.querySelectorAll('.book-page[data-tab="words"] .card-row-wrapper')).toHaveLength(18);
  });

  it("renders repeated interpretations as options within their exchange turn, announcing later ones as \"or\"", () => {
    const entries = [
      phrase("occ-you", "shared", "please go ahead", {
        groupId: "group-first", section: "likelyExchanges", exchangeId: "exchange-first", turnIndex: 0, position: 0, speaker: "you",
      }),
      phrase("occ-alternative", "shared", "after you", {
        groupId: "group-first", section: "likelyExchanges", exchangeId: "exchange-first", turnIndex: 0, position: 1, speaker: "you",
      }),
      phrase("occ-partner", "reply", "Thank you", {
        groupId: "group-first", section: "likelyExchanges", exchangeId: "exchange-first", turnIndex: 1, position: 0, speaker: "partner",
      }),
    ];
    const root = render(entries, groups, "exchanges");
    const section = root.querySelector('.book-page[data-tab="exchanges"] [data-section-key="exchange:exchange-first"]');

    expect(section.querySelector('[data-region="section-title"]').textContent).toBe("An invitation");
    const speak = section.querySelector(".book-group-speak");
    expect([speak.dataset.action, speak.dataset.sectionKey, speak.getAttribute("aria-label")])
      .toEqual(["content/speak-section", "exchange:exchange-first", "Play exchange: An invitation"]);
    const rows = [...section.querySelectorAll(".card-row-wrapper")];
    expect(rows.map((row) => [row.dataset.entryKey, row.dataset.speaker, row.querySelector(".card-term-english").textContent]))
      .toEqual([["occ-you", "you", "please go ahead"], ["occ-alternative", "you", "after you"], ["occ-partner", "partner", "Thank you"]]);
    expect(rows.map((row) => row.querySelector(".card-option-separator")?.textContent ?? null)).toEqual([null, "or", null]);
    expect(rows.map((row) => row.closest("[data-reorder-region]").dataset.reorderRegion))
      .toEqual(["exchange:exchange-first:0", "exchange:exchange-first:0", "exchange:exchange-first:1"]);
    expect(section.querySelector('[data-region="section-cards"]').hasAttribute("data-reorder-region")).toBe(false);
  });

  it("renders consecutive same-speaker turns as separate turn groups, never as alternatives", () => {
    const turn = (key, translation, speaker, turnIndex, position = 0) => phrase(key, key, translation, {
      groupId: "group-first", section: "likelyExchanges", exchangeId: "exchange-first", turnIndex, position, speaker,
    });
    const entries = [
      turn("ask", "Is there a table?", "you", 0),
      turn("wait", "One moment", "partner", 1),
      turn("ready", "This way", "partner", 2),
      turn("follow", "Follow me", "partner", 2, 1),
    ];
    const root = render(entries, groups, "exchanges");

    expect([...root.querySelectorAll('[data-section-key="exchange:exchange-first"] .card-turn')].map((group) => [
      group.dataset.speaker, group.getAttribute("role"), group.getAttribute("aria-label"), group.dataset.reorderRegion, rowKeys(group),
    ])).toEqual([
      ["you", "group", "You", "exchange:exchange-first:0", ["ask"]],
      ["partner", "group", "Partner", "exchange:exchange-first:1", ["wait"]],
      ["partner", "group", "Partner, 2 alternatives", "exchange:exchange-first:2", ["ready", "follow"]],
    ]);
    // Only the explicit alternative inside the last turn is an option; the two partner turns are not.
    expect([...root.querySelectorAll(".card-option-separator")]
      .map((separator) => separator.closest(".card-row-wrapper").dataset.entryKey)).toEqual(["follow"]);
  });

  it("marks conversation lines with their speakers, keeping consecutive same-speaker lines separate, and leaves key phrases unmarked", () => {
    const speakers = ["you", "you", "partner", "partner"];
    const entries = [
      ...speakers.map((speaker, index) => phrase(`line-${index}`, `line-${index}`, `Line ${index}`, {
        groupId: "group-first", section: "exampleConversation", position: index, speaker,
      })),
      phrase("say", "say", "please", { groupId: "group-first", section: "thingsToSay", speaker: "you" }),
    ];
    const root = render(entries, groups, "conversation");

    const rows = [...root.querySelectorAll('[data-reorder-region="exampleConversation:group-first"] .card-row-wrapper')];
    expect(rows.map((row) => [row.dataset.entryKey, row.dataset.speaker]))
      .toEqual(speakers.map((speaker, index) => [`line-${index}`, speaker]));
    expect(root.querySelector('.book-page[data-tab="conversation"] .card-option-separator')).toBeNull();
    expect(root.querySelector('[data-reorder-region="thingsToSay:group-first"] .card-row-wrapper').hasAttribute("data-speaker")).toBe(false);
  });

  it("splits Starred into words and phrases with each entry's context and an in-context link", () => {
    const entries = [
      placed("placed-word", "group-first", "family-first", "water", 0, starredAt),
      star(phrase("said", "said-card", "please", { groupId: "group-first", section: "thingsToSay" })),
      star(phrase("line", "line-card", "hi", { groupId: "group-later", section: "exampleConversation", speaker: "partner" })),
      star(word),
      star(chunk),
      phrase("unstarred", "unstarred", "not starred", { groupId: "group-first", section: "thingsToSay" }),
    ];
    const root = render(entries, groups, "starred");

    const tab = root.querySelector('.book-tab[data-tab="starred"]');
    expect([tab.getAttribute("aria-selected"), tab.getAttribute("aria-label")]).toEqual(["true", "Starred, 5 cards"]);
    const page = root.querySelector('.book-page[data-tab="starred"]');
    expect(page.querySelector('.book-review [data-action="content/review"]').disabled).toBe(false);
    const items = (key) => [...page.querySelectorAll(`[data-section-key="${key}"] .starred-item`)].map((item) => [
      item.dataset.entryKey,
      item.querySelector(".starred-context").textContent,
      item.querySelector('.starred-in-context[data-action="content/open-in-context"]').dataset.entryKey,
    ]);
    expect([...page.querySelectorAll(".book-group")].map((group) => [
      group.dataset.sectionKey, group.querySelector('[data-region="section-title"]').textContent,
    ])).toEqual([["starred:words", "Words"], ["starred:phrases", "Phrases"]]);
    expect(items("starred:words")).toEqual([
      ["placed-word", "Ordering · Drinks", "placed-word"],
      [word.key, "Saved words", word.key],
    ]);
    expect(items("starred:phrases")).toEqual([
      ["said", "Ordering", "said"],
      ["line", "Ordering", "line"],
      [chunk.key, "Saved chunks", chunk.key],
    ]);
    // Starred is a review list: no reorder buckets and no conversation speakers.
    expect(page.querySelector("[data-reorder-region]")).toBeNull();
    expect(page.querySelector(".card-row-wrapper[data-speaker]")).toBeNull();
  });

  it("uses decorative ready artwork and neutral patterned fallback without adding a flow image", () => {
    const stamps = { kind: "stamps", requestId: "art-1", ...STAMP_PLAN, state: "pending" };
    const watercolor = { requestId: "art-0", prompt: "Pattern", state: "pending" };
    const art = (deckIllustration) => render([], [], "words", { ...deck, illustration: deckIllustration }).querySelector(".phrasebook-art");
    for (const missing of [undefined, stamps, { ...stamps, state: "failed" }, watercolor, { ...watercolor, state: "failed" }]) {
      const pattern = art(missing).querySelector(".textbook-pattern");
      expect(pattern.style.backgroundImage).toContain("/textbook/frogs.png");
      expect(pattern.classList.contains("textbook-cover")).toBe(false);
      expect(pattern.querySelector("svg")).toBeNull();
    }
    const cover = art({
      ...watercolor, state: "ready",
      image: { dataUrl: "data:image/png;base64,aGVsbG8=", mediaType: "image/png", width: 1600, height: 900 },
    }).querySelector(".textbook-pattern");
    expect(cover.classList.contains("textbook-cover")).toBe(true);
    expect(cover.style.backgroundImage).toContain("data:image/png;base64,aGVsbG8=");
    const stamped = art({ ...stamps, state: "ready", artwork: STAMP_ARTWORK }).querySelector(".textbook-pattern");
    expect(stamped.classList.contains("textbook-stamps")).toBe(true);
    expect(stamped.getAttribute("style")).toBeNull();
    expect(stamped.querySelector("svg.stamp-tile image").getAttribute("href")).toBe(STAMP_ARTWORK.sprite.dataUrl);
    const fill = stamped.querySelector("svg.stamp-tile > rect").getAttribute("fill");
    expect(stamped.querySelector(`pattern[id="${fill.slice("url(#".length, -1)}"]`)).not.toBeNull();
    expect(render([], [], "words", { ...deck, illustration: stamps }).querySelector("img")).toBeNull();
  });

  it("renders saved chunks in full highlighted source context", () => {
    const stack = render([chunk], []).querySelector('.book-page[data-tab="words"] [data-reorder-region="chunks"]');
    expect(stack.querySelector(".source-context").textContent).toBe("肉も魚も食べません。");
    expect(stack.querySelector("mark").textContent).toBe("肉も");
    expect(rowKeys(stack)).toEqual([chunk.key]);
  });

  it("shows every saved card type in a language-library list without tabs or star controls", () => {
    const systemDeck = {
      id: "lang:ja", name: "All Japanese Cards", lang: "ja", mode: "study", order: "default", readingDisplay: "reading", system: true,
    };
    const libraryPhrase = { ...phrase("phrase-record", "phrase-record", "come in"), membership: undefined, occurrence: undefined };
    const root = render([libraryPhrase, { ...chunk, membership: undefined }, { ...word, membership: undefined }], [], "starred", systemDeck);

    expect(rowKeys(root.querySelector('.deck-view-list[data-region="card-list"]'))).toEqual(["phrase-record", word.key, chunk.key]);
    expect(root.querySelector(".book-tabs, .book-page, .card-star, .card-row-tray")).toBeNull();
    expect(root.querySelector(".phrasebook-reader").hasAttribute("data-active-tab")).toBe(false);
    expect(root.querySelector(".phrasebook-settings")).toBeNull();
    expect(root.querySelectorAll(".card-speak")).toHaveLength(3);
  });
});

describe("card row controls", () => {
  const row = (root, key) => [...root.querySelectorAll(".card-row-wrapper")].find((wrapper) => wrapper.dataset.entryKey === key);

  it("pairs every row with a trailing speak button and a tray star reflecting its membership", () => {
    const entries = [placed("w-water", "g-order", "f-drinks", "water", 0, starredAt), placed("w-tea", "g-order", "f-drinks", "tea", 1)];
    const root = render(entries, restaurant);

    const water = row(root, "w-water");
    const speak = water.querySelector(".card-row .card-speak");
    expect([speak.dataset.action, speak.dataset.entryKey, speak.getAttribute("aria-label")])
      .toEqual(["content/speak-card", "w-water", "Play pronunciation: water"]);
    expect(water.querySelector(".card-row").lastElementChild.previousElementSibling).toBe(speak);
    expect([...root.querySelectorAll('.book-page[data-tab="words"] .card-row-tray .card-star')].map((button) => [
      button.dataset.action, button.dataset.entryKey, button.dataset.cardId, button.getAttribute("aria-label"), button.getAttribute("aria-pressed"),
    ])).toEqual([
      ["content/star-card", "w-water", "w-water", "Unstar: water", "true"],
      ["content/star-card", "w-tea", "w-tea", "Star: tea", "false"],
    ]);
  });

  it("opens phrase details from the term button and leaves other card types as plain speakable rows", () => {
    const root = render([phrase("say", "say", "please", { groupId: "g-order", section: "thingsToSay" }), word, chunk], restaurant);

    const say = row(root, "say");
    expect(say.querySelector(".card-row").dataset.action).toBe("content/open-card");
    const term = say.querySelector(".card-term");
    expect([term.tagName, term.getAttribute("aria-label")]).toEqual(["BUTTON", "Phrase details: please"]);
    for (const key of [word.key, chunk.key]) {
      expect(row(root, key).querySelector(".card-row").dataset.action).toBe("content/open-card");
      expect(row(root, key).querySelector(".card-term").tagName).toBe("DIV");
    }
  });
});

describe("content rendering safety", () => {
  it("renders deck, group, entry, and card strings literally while preserving safe ruby", () => {
    const injected = '<img src=x onerror="window.__injected=true">';
    const hostileKey = 'entry" onmouseover="window.__injected=true';
    const hostileCardId = 'card" onmouseover="window.__injected=true';
    const entry = star({
      ...phrase(hostileKey, hostileCardId, injected, { groupId: "hostile-group" }),
      card: {
        type: "phrase",
        lang: "ja",
        text: injected,
        translation: injected,
        reading: [[injected, 'reading"><img src=x onerror=alert(1)>']],
      },
    });
    const hostileGroups = [{ id: "hostile-group", deckId: deck.id, title: injected, position: 0, exchanges: [], wordFamilies: [] }];
    const root = render([entry], hostileGroups, "conversation", { ...deck, name: injected });

    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector(".phrasebook-title").textContent).toBe(injected);
    expect(root.querySelector(".phrasebook-minibar").textContent).toBe(injected);
    expect(root.querySelector(".phrasebook-reader").getAttribute("aria-label")).toBe(injected);
    expect(root.querySelector('[data-section-key="conversation:hostile-group"] [data-region="section-title"]').textContent).toBe(injected);
    expect(root.querySelector('.starred-item .starred-context').textContent).toBe(injected);
    expect(root.querySelector(".starred-in-context").dataset.entryKey).toBe(hostileKey);
    const rows = [...root.querySelectorAll(".card-row-wrapper")];
    expect(rows).toHaveLength(2);
    for (const wrapper of rows) {
      expect(wrapper.dataset.entryKey).toBe(hostileKey);
      expect(wrapper.hasAttribute("onmouseover")).toBe(false);
      expect(wrapper.querySelector(".card-term-english").textContent).toBe(injected);
      expect(wrapper.querySelector(".card-star").dataset.cardId).toBe(hostileCardId);
      expect(wrapper.querySelector(".card-speak").getAttribute("aria-label")).toBe(`Play pronunciation: ${injected}`);
      expect(wrapper.querySelector(".card-term-target ruby").childNodes[0].textContent).toBe(injected);
      expect(wrapper.querySelector(".card-term-target rt").textContent).toBe('reading"><img src=x onerror=alert(1)>');
    }
  });
});
