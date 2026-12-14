// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ARTWORK_COLORS, ARTWORK_PALETTE, STAMP_PALETTE, STAMP_PALETTE_COLORS } from "@catchphrase/card-schema";
import { entryContextLabel, entryTab, getDeckTabs, getLanguageStarredTabs, getStarredCollection, getTopics, resolveTab, starsLabel } from "../js/phrasebook-tabs";
import { peekMoreLabel, phrasebookColor, renderDeckBody } from "../panes/content-pane-render";
import { renderCardRow } from "../components/card";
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
    const categories = ["phrases", "words", "exchanges", "conversation"];
    expect(tabKeys(getDeckTabs([], []))).toEqual(categories);
    expect(tabKeys(getDeckTabs(restaurantEntries(), restaurant))).toEqual(categories);

    const entries = restaurantEntries();
    entries[3] = star(entries[3]);
    expect(tabKeys(getDeckTabs(entries, restaurant))).toEqual(categories);

    const collection = getStarredCollection(entries, restaurant);
    expect(collection.count).toBe(1);
    expect(collection.reviewableCards).toHaveLength(1);
    expect(starsLabel(0)).toBe("0 Stars");
    expect(starsLabel(1)).toBe("1 Star");
    expect(starsLabel(4)).toBe("4 Stars");
  });

  it("resolves a missing or legacy Starred tab to Phrases and keeps any category tab the phrasebook has", () => {
    const tabs = getDeckTabs(restaurantEntries(), restaurant);
    expect(resolveTab(tabs, "starred")).toBe("phrases");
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
      ["phrases", "Phrases", "false", "-1", "content/set-tab"],
      ["words", "Words", "false", "-1", "content/set-tab"],
      ["exchanges", "Exchanges", "true", "0", "content/set-tab"],
      ["conversation", "Conversation", "false", "-1", "content/set-tab"],
    ]);
    expect([...root.querySelectorAll(".book-page")].map((page) => page.dataset.tab))
      .toEqual(["phrases", "words", "exchanges", "conversation"]);
    expect(root.querySelector(".book-review")).toBeNull();
  });

  it("renders a hidden Star FAB at zero stars and shows the phrasebook-accent count FAB once starred", () => {
    const emptyRoot = render(restaurantEntries(), restaurant, "phrases");
    expect(emptyRoot.querySelector(".phrasebook-reader").dataset.activeTab).toBe("phrases");
    expect(emptyRoot.querySelector('.book-tab[data-tab="starred"]')).toBeNull();
    const emptyFab = emptyRoot.querySelector('[data-region="stars-fab"]');
    expect(emptyFab.dataset.empty).toBe("true");
    expect(emptyFab.getAttribute("aria-label")).toBe("Open 0 Stars");

    const entries = restaurantEntries();
    entries[0] = star(entries[0]);
    const starredRoot = render(entries, restaurant, "phrases");
    const fab = starredRoot.querySelector('[data-region="stars-fab"]');
    expect(fab.dataset.empty).toBe("false");
    expect(fab.getAttribute("aria-label")).toBe("Open 1 Star");
    expect(fab.querySelector('[data-region="stars-fab-count"]').textContent).toBe("1");
    expect(starredRoot.querySelector(".phrasebook-reader").dataset.hasStars).toBe("true");
    const starredWrapper = starredRoot.querySelector('.card-row-wrapper[data-entry-key="w-water"]');
    expect(starredWrapper.dataset.starred).toBe("true");
    expect(starredWrapper.querySelector(".card-corner-star")).not.toBeNull();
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
    expect([label.dataset.action, label.getAttribute("aria-expanded"), label.getAttribute("aria-label")])
      .toEqual(["content/toggle-section", "true", "Drinks, peek"]);
    expect(label.querySelector(".book-group-chevron")).not.toBeNull();
    expect(label.querySelector(".book-group-unfold")).toBeNull();
    expect(root.querySelector(`#${label.getAttribute("aria-controls").replace(/[:%]/g, "\\$&")}`).dataset.region).toBe("section-cards");
    expect(root.querySelector('[data-section-key="family:f-drinks"] .book-group-body .book-group-more')?.dataset.action)
      .toBe("content/expand-section");
    const states = (tab) => [...root.querySelectorAll(`.book-page[data-tab="${tab}"] .book-group`)]
      .map((group) => [group.dataset.groupState, group.querySelector(".book-group-label").getAttribute("aria-expanded")]);
    expect(states("words")).toEqual([["peek", "true"], ["collapsed", "false"], ["collapsed", "false"], ["collapsed", "false"]]);
    expect(states("phrases")).toEqual([["peek", "true"], ["collapsed", "false"], ["collapsed", "false"]]);
    expect(states("exchanges")).toEqual([["peek", "true"], ["collapsed", "false"]]);
    expect(states("conversation")).toEqual([["peek", "true"]]);
    expect([...root.querySelectorAll('.book-page:not([data-tab="exchanges"]) [data-region="section-cards"]')]
      .map((stack) => stack.dataset.reorderRegion)).toEqual([
      "thingsToSay:g-order", "thingsToSay:g-pay", "translations",
      "family:f-drinks", "family:f-money", "words", "chunks",
      "exampleConversation:g-pay",
    ]);
    expect(root.querySelector(".book-group-speak")).toBe(root.querySelector('.book-page[data-tab="exchanges"] .book-group-speak'));
    const bubble = root.querySelector(".phrasebook-lead .phrasebook-bubble");
    expect(bubble?.getAttribute("viewBox")).toBe("0 0 397.389 247.611");
    expect(bubble?.getAttribute("overflow")).toBe("visible");
    expect(bubble?.getAttribute("fill")).toBe("none");
    expect(bubble?.querySelector("#phrasebook-bubble-shadow")).not.toBeNull();
    expect(bubble?.querySelector("#phrasebook-bubble-fill")).not.toBeNull();
    expect(bubble?.querySelector("#phrasebook-bubble-clip")).not.toBeNull();
    expect(bubble?.querySelector("#phrasebook-bubble-shape")).not.toBeNull();
    expect(root.querySelector(".phrasebook-titlebar .phrasebook-bubble-wrap")).toBeNull();
    // Exchanges and conversations both render a group star button to the left of the speaker button.
    const exchangeActions = root.querySelector('.book-page[data-tab="exchanges"] .book-group-actions');
    expect([...exchangeActions.children].map((el) => el.dataset.action)).toEqual(["content/star-section", "content/speak-section"]);
    expect(exchangeActions?.querySelector(".book-group-speak")?.getAttribute("aria-label")).toBe("Play exchange: Getting a table");
    expect(exchangeActions?.querySelector(".book-group-star")?.getAttribute("aria-label")).toBe("Star exchange: Getting a table");
    const conversationActions = root.querySelector('.book-page[data-tab="conversation"] .book-group-actions');
    expect([...conversationActions.children].map((el) => el.dataset.action)).toEqual(["content/star-section", "content/speak-section"]);
    expect(conversationActions?.querySelector(".book-group-speak")?.getAttribute("aria-label")).toBe("Play conversation: Paying");
    expect(conversationActions?.querySelector(".book-group-star")?.getAttribute("aria-label")).toBe("Star conversation: Paying");
  });

  it("marks cards beyond the first two as peek overflow and formats the + N more footer by section type", () => {
    const entries = [
      placed("w-1", "g-order", "f-drinks", "water", 0),
      placed("w-2", "g-order", "f-drinks", "tea", 1),
      placed("w-3", "g-order", "f-drinks", "coffee", 2),
      placed("w-4", "g-order", "f-drinks", "juice", 3),
      phrase("p-1", "p-1", "one", { groupId: "g-order", section: "thingsToSay", position: 0 }),
      phrase("p-2", "p-2", "two", { groupId: "g-order", section: "thingsToSay", position: 1 }),
      phrase("p-3", "p-3", "three", { groupId: "g-order", section: "thingsToSay", position: 2 }),
      phrase("x-0", "x-0", "turn 0", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 0, speaker: "partner", position: 0 }),
      phrase("x-1a", "x-1a", "turn 1a", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 1, speaker: "you", position: 0 }),
      phrase("x-1b", "x-1b", "turn 1b", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 1, speaker: "you", position: 1 }),
      phrase("x-2", "x-2", "turn 2", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 2, speaker: "partner", position: 0 }),
      ...conversationLines("g-pay", 4),
    ];
    const root = render(entries, restaurant);

    const drinks = root.querySelector('[data-section-key="family:f-drinks"]');
    expect(drinks.hasAttribute("data-peek-more")).toBe(true);
    expect(drinks.querySelector(".book-group-more").textContent).toBe("+ 2 more words");
    expect(drinks.querySelector(".book-group-more").getAttribute("aria-label")).toBe("+ 2 more words in Drinks");
    expect([...drinks.querySelectorAll(".card-row-wrapper")].map((row) => row.hasAttribute("data-peek-overflow")))
      .toEqual([false, false, true, true]);

    const ordering = root.querySelector('[data-section-key="topic:g-order"]');
    expect(ordering.hasAttribute("data-peek-more")).toBe(true);
    expect(ordering.querySelector(".book-group-more").textContent).toBe("+ 1 more phrase");
    expect([...ordering.querySelectorAll(".card-row-wrapper")].map((row) => row.hasAttribute("data-peek-overflow")))
      .toEqual([false, false, true]);

    // Exchanges count cards across turns: turn 1 stays visible for its first option, hides its second option, and hides turn 2 wholly.
    const exchange = root.querySelector('[data-section-key="exchange:x-table"]');
    expect(exchange.hasAttribute("data-peek-more")).toBe(true);
    expect(exchange.querySelector(".book-group-more").textContent).toBe("+ 2 more exchanges");
    expect([...exchange.querySelectorAll(".card-turn")].map((turn) => turn.hasAttribute("data-peek-overflow")))
      .toEqual([false, false, true]);
    expect([...exchange.querySelectorAll(".card-row-wrapper")].map((row) => row.hasAttribute("data-peek-overflow")))
      .toEqual([false, false, true, true]);

    const conversation = root.querySelector('[data-section-key="conversation:g-pay"]');
    expect(conversation.hasAttribute("data-peek-more")).toBe(true);
    expect(conversation.querySelector(".book-group-more").textContent).toBe("+ 2 more lines");
    expect([...conversation.querySelectorAll(".card-row-wrapper")].map((row) => row.hasAttribute("data-peek-overflow")))
      .toEqual([false, false, true, true]);

    // Sections with <= 2 cards omit data-peek-more and mark no overflow rows.
    const small = render(restaurantEntries(), restaurant);
    const smallDrinks = small.querySelector('[data-section-key="family:f-drinks"]');
    expect(smallDrinks.hasAttribute("data-peek-more")).toBe(false);
    expect(smallDrinks.querySelector(".book-group-more").textContent).toBe("");
    expect(smallDrinks.querySelectorAll("[data-peek-overflow]").length).toBe(0);

    // Chunk sections use their own noun.
    expect(peekMoreLabel({ kind: "list", key: "chunks", title: "Saved chunks", entries: [chunk, chunk, chunk] }, "words"))
      .toBe("+ 1 more chunk");
    expect(peekMoreLabel({ kind: "list", key: "words", title: "Saved words", entries: [word, word, word, word] }, "words"))
      .toBe("+ 2 more words");
    expect(peekMoreLabel({ kind: "list", key: "translations", title: "Translations", entries: [chunk, chunk, chunk] }, "phrases"))
      .toBe("+ 1 more phrase");
  });

  it("derives data-phrasebook-color from the stamp artwork plan and matches 800-level UI tokens in textbook.css", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/textbook.css"), "utf8");
    for (const color of ARTWORK_COLORS) {
      const coloredDeck = { ...deck, illustration: { kind: "stamps", requestId: `art-${color}`, ...STAMP_PLAN, color, state: "pending" } };
      expect(phrasebookColor(coloredDeck)).toBe(color);
      const root = render([], [], "words", coloredDeck);
      expect(root.querySelector(".phrasebook-reader").dataset.phrasebookColor).toBe(color);
      const { l, c, h } = ARTWORK_PALETTE[color].ui;
      expect(css).toContain(`[data-phrasebook-color="${color}"]`);
      expect(css).toContain(`oklch(${l} ${c} ${h})`);
    }
    for (const color of STAMP_PALETTE_COLORS) {
      const { l, c, h } = STAMP_PALETTE[color].ui;
      expect(css).toContain(`[data-phrasebook-color="${color}"]`);
      expect(css).toContain(`oklch(${l} ${c} ${h})`);
    }
    expect(phrasebookColor(deck)).toBe("green");
    expect(render([], [], "words", deck).querySelector(".phrasebook-reader").dataset.phrasebookColor).toBe("green");
  });

  it("collects starred exchanges and conversations with count while keeping reviewableCards empty when no individual cards are starred", () => {
    const starredGroups = [
      {
        ...restaurant[0],
        exchanges: [{ ...restaurant[0].exchanges[0], starredAt }, restaurant[0].exchanges[1]],
        conversationStarredAt: starredAt,
      },
    ];
    const entries = [...restaurantEntries(), ...conversationLines("g-order", 2)];
    const collection = getStarredCollection(entries, starredGroups);
    expect(collection.count).toBe(2);
    expect(collection.reviewableCards).toEqual([]);
    expect(collection.sections.map((section) => section.key)).toEqual([
      "starred:exchange:x-table",
      "starred:conversation:g-order",
    ]);
    const root = render(entries, starredGroups, "exchanges");
    expect(root.querySelector('[data-region="stars-fab"]').getAttribute("aria-label")).toBe("Open 2 Stars");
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

  it("splits getStarredCollection into words and phrases sections with context labels", () => {
    const entries = [
      placed("placed-word", "group-first", "family-first", "water", 0, starredAt),
      star(phrase("said", "said-card", "please", { groupId: "group-first", section: "thingsToSay" })),
      star(phrase("line", "line-card", "hi", { groupId: "group-later", section: "exampleConversation", speaker: "partner" })),
      star(word),
      star(chunk),
      phrase("unstarred", "unstarred", "not starred", { groupId: "group-first", section: "thingsToSay" }),
    ];
    const collection = getStarredCollection(entries, groups);
    const topics = getTopics(entries, groups);
    expect(collection.count).toBe(5);
    expect(collection.sections.map((section) => [section.key, section.title])).toEqual([
      ["starred:words", "Words"],
      ["starred:phrases", "Phrases"],
    ]);
    expect(collection.sections[0].entries.map((entry) => [entry.key, entryContextLabel(entry, topics)])).toEqual([
      ["placed-word", "Ordering · Drinks"],
      [word.key, "Saved words"],
    ]);
    expect(collection.sections[1].entries.map((entry) => [entry.key, entryContextLabel(entry, topics)])).toEqual([
      ["said", "Ordering"],
      ["line", "Ordering"],
      [chunk.key, "Saved chunks"],
    ]);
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

  it("shows only starred items for a language under Words, Phrases, Exchanges and Conversations without star controls", () => {
    const systemDeck = {
      id: "lang:ja", name: "Starred cards", lang: "ja", mode: "study", order: "default", readingDisplay: "reading", system: true,
    };
    const starredGroups = [
      {
        ...restaurant[0],
        exchanges: [{ ...restaurant[0].exchanges[0], starredAt }, restaurant[0].exchanges[1]],
        conversationStarredAt: starredAt,
      },
      restaurant[1],
    ];
    const entries = [
      placed("w-water", "g-order", "f-drinks", "water", 0, starredAt),
      placed("w-tea", "g-order", "f-drinks", "tea", 1, null),
      placed("w-coffee", "g-order", "f-drinks", "coffee", 2, starredAt),
      placed("w-juice", "g-order", "f-drinks", "juice", 3, starredAt),
      star(phrase("say-menu", "say-menu", "The menu, please", { groupId: "g-order", section: "thingsToSay", position: 0 })),
      phrase("say-water", "say-water", "Water, please", { groupId: "g-order", section: "thingsToSay", position: 1 }),
      phrase("table-ask", "table-ask", "A table for two", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 0, speaker: "you" }),
      phrase("table-reply", "table-reply", "This way", { groupId: "g-order", section: "likelyExchanges", exchangeId: "x-table", turnIndex: 1, speaker: "partner" }),
      phrase("bill-ask", "bill-ask", "The bill, please", { groupId: "g-pay", section: "likelyExchanges", exchangeId: "x-bill", turnIndex: 0, speaker: "you" }),
      ...conversationLines("g-order", 2),
      star(chunk),
    ];
    const tabs = getLanguageStarredTabs(entries, starredGroups);
    expect(tabs.map((tab) => [tab.key, tab.title])).toEqual([
      ["phrases", "Phrases"],
      ["words", "Words"],
      ["exchanges", "Exchanges"],
      ["conversation", "Conversations"],
    ]);

    const root = render(entries, starredGroups, "starred", systemDeck);
    expect(root.querySelector(".phrasebook-reader").dataset.activeTab).toBe("phrases");
    expect([...root.querySelectorAll('.book-tab[role="tab"]')].map((tab) => tab.textContent.trim()))
      .toEqual(["Phrases", "Words", "Exchanges", "Conversations"]);
    expect(pageSections(root, "words")).toEqual([
      ["family:f-drinks", "Drinks", ["w-water", "w-coffee", "w-juice"]],
      ["chunks", "Saved chunks", [chunk.key]],
    ]);
    expect(pageSections(root, "phrases")).toEqual([
      ["topic:g-order", "Ordering", ["say-menu"]],
    ]);
    expect(pageSections(root, "exchanges")).toEqual([
      ["exchange:x-table", "Getting a table", ["table-ask", "table-reply"]],
    ]);
    expect(pageSections(root, "conversation")).toEqual([
      ["conversation:g-order", "Ordering", ["g-order-line-0", "g-order-line-1"]],
    ]);
    expect(root.querySelector(".card-star, .card-row-tray, .book-group-star, .book-review, .phrasebook-settings, [data-reorder-region]")).toBeNull();
    expect(root.querySelector('.book-page[data-tab="exchanges"] .book-group-speak')).not.toBeNull();
    expect(root.querySelector('.book-page[data-tab="conversation"] .book-group-speak')).not.toBeNull();
    const groupStates = [...root.querySelectorAll(".book-group")].map((group) => [
      group.dataset.sectionKey,
      group.dataset.groupState,
      group.querySelector(".book-group-label").getAttribute("aria-expanded"),
    ]);
    expect(groupStates).toEqual([
      ["topic:g-order", "expanded", "true"],
      ["family:f-drinks", "expanded", "true"],
      ["chunks", "expanded", "true"],
      ["exchange:x-table", "expanded", "true"],
      ["conversation:g-order", "expanded", "true"],
    ]);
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

describe("reading warnings", () => {
  const entry = (card) => ({ key: "k", cardId: "c", card, sources: [] });
  const glad = { type: "phrase", lang: "zh", text: "很高兴。", translation: "Very glad.", reading: [["很高", "hěn"], ["兴", "xìng"], ["。", null]] };

  it("marks a Chinese card whose shown reading misses a syllable and keeps the card", () => {
    const html = document.createElement("div");
    html.innerHTML = renderCardRow(entry(glad));
    expect(html.querySelector(".card-term-warning").textContent).toBe("Pronunciation may be incomplete");
    expect([...html.querySelectorAll("ruby[data-reading-mismatch] rt")].map((rt) => rt.textContent)).toEqual(["hěn"]);
    expect(html.querySelector(".card-term-english").textContent).toBe("Very glad.");
  });

  it("shows no warning for a correct reading, a saved Chunk from a correct phrase, or readings off screen", () => {
    const good = { ...glad, reading: [["很", "hěn"], ["高兴", "gāoxìng"], ["。", null]] };
    const chunkCard = { type: "chunk", lang: "zh", text: "很高兴", translation: "very glad", role: "feeling", explanation: "Says how you feel.",
      source: { snapshot: { lang: "zh", text: good.text, translation: good.translation, reading: good.reading }, span: { start: 0, end: 3 } } };
    for (const html of [renderCardRow(entry(good)), renderCardRow(entry(chunkCard)), renderCardRow(entry(glad), "romanization")]) {
      const root = document.createElement("div");
      root.innerHTML = html;
      expect(root.querySelector(".card-term-warning, [data-reading-mismatch]")).toBeNull();
    }
    const badChunk = document.createElement("div");
    badChunk.innerHTML = renderCardRow(entry({ ...chunkCard, source: { ...chunkCard.source, snapshot: { ...chunkCard.source.snapshot, reading: glad.reading } } }));
    expect(badChunk.querySelector(".card-term-warning")).not.toBeNull();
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
    const rows = [...root.querySelectorAll(".card-row-wrapper")];
    expect(rows).toHaveLength(1);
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

  it("replaces Ukrainian Cyrillic with romanization on phrases, words, and saved chunks when readingDisplay is romanization", () => {
    const ukDeck = { ...deck, id: "uk-deck", lang: "uk", readingDisplay: "romanization" };
    const storedEntry = {
      ...phrase("uk-1", "uk-card-1", "Tea, please.", { groupId: "g-order", section: "thingsToSay", position: 0 }),
      card: { type: "phrase", lang: "uk", text: "Чай, будь ласка.", translation: "Tea, please.", romanization: "Chai, bud laska." },
    };
    const legacyEntry = {
      ...phrase("uk-2", "uk-card-2", "Thank you very much!", { groupId: "g-order", section: "thingsToSay", position: 1 }),
      card: { type: "phrase", lang: "uk", text: "Щиро дякую!", translation: "Thank you very much!" },
    };
    const savedChunk = {
      key: "uk-chunk-1",
      cardId: "uk-chunk-card-1",
      card: {
        type: "chunk",
        lang: "uk",
        text: "теплою.",
        translation: "warm",
        role: "adjective",
        explanation: "Instrumental adjective.",
        source: {
          snapshot: { lang: "uk", text: "Учора вода була теплою.", translation: "The water was warm yesterday." },
          span: { start: 16, end: 23 },
        },
      },
      membership: { deckId: "uk-deck", cardId: "uk-chunk-card-1", position: 0, createdAt: "2026-01-01T00:00:00.000Z", starredAt: null },
      sources: [],
    };

    const romanized = render([storedEntry, legacyEntry, savedChunk], restaurant, "phrases", ukDeck);
    expect([...romanized.querySelectorAll('.book-page[data-tab="phrases"] .card-term-target')].map((el) => el.textContent))
      .toEqual(["Chai, bud laska.", "Shchyro diakuiu!"]);
    expect(romanized.querySelectorAll('.book-page[data-tab="phrases"] .card-term-reading')).toHaveLength(0);

    const romanizedWords = render([storedEntry, legacyEntry, savedChunk], restaurant, "words", ukDeck);
    const chunkEl = romanizedWords.querySelector('.book-page[data-tab="words"] .source-context');
    expect(chunkEl.textContent).toBe("Uchora voda bula teploiu.");
    expect(chunkEl.querySelector("mark").textContent).toBe("teploiu.");
    expect(romanizedWords.querySelectorAll('.book-page[data-tab="words"] .card-term-reading')).toHaveLength(0);

    const native = render([storedEntry, legacyEntry], restaurant, "phrases", { ...ukDeck, readingDisplay: "reading" });
    expect([...native.querySelectorAll('.book-page[data-tab="phrases"] .card-term-target')].map((el) => el.textContent))
      .toEqual(["Чай, будь ласка.", "Щиро дякую!"]);
    expect(native.querySelectorAll('.book-page[data-tab="phrases"] .card-term-reading')).toHaveLength(0);
  });
});
