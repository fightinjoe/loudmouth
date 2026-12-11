// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const deckStore = {
    d1: {
      id: "d1",
      name: "Japanese",
      lang: "ja",
      createdAt: "2026-01-01T00:00:00.000Z",
      mode: "study",
      order: "default",
      readingDisplay: "reading",
    },
    d2: {
      id: "d2",
      name: "Other",
      lang: "ja",
      createdAt: "2026-01-02T00:00:00.000Z",
      mode: "reverse",
      order: "default",
      readingDisplay: "reading",
    },
  };
  const repeatedEntries = () => [
    {
      key: "occ-1",
      cardId: "shared-card",
      card: { type: "phrase", lang: "ja", text: "どうぞ", translation: "go ahead" },
      membership: {
        deckId: "d1",
        cardId: "shared-card",
        createdAt: "2026-01-01T00:00:00.000Z",
        position: 0,
        starredAt: null,
      },
      occurrence: {
        id: "occ-1",
        deckId: "d1",
        groupId: "group-1",
        section: "exampleConversation",
        cardId: "shared-card",
        position: 0,
        translation: "go ahead",
        speaker: "you",
      },
      sources: [],
    },
    {
      key: "occ-2",
      cardId: "shared-card",
      card: { type: "phrase", lang: "ja", text: "どうぞ", translation: "after you" },
      membership: {
        deckId: "d1",
        cardId: "shared-card",
        createdAt: "2026-01-01T00:00:00.000Z",
        position: 0,
        starredAt: null,
      },
      occurrence: {
        id: "occ-2",
        deckId: "d1",
        groupId: "group-1",
        section: "exampleConversation",
        cardId: "shared-card",
        position: 1,
        translation: "after you",
        speaker: "partner",
      },
      sources: [],
    },
  ];
  const groups = [{ id: "group-1", deckId: "d1", title: "Ordering", position: 0, exchanges: [], wordFamilies: [] }];
  return {
    deckStore,
    repeatedEntries,
    groups,
    loadDeckData: vi.fn(),
    getReviewCards: vi.fn(),
    toggleCardStar: vi.fn(),
    toggleExchangeStar: vi.fn(),
    toggleConversationStar: vi.fn(),
    updateDeckAccessTime: vi.fn(),
    updateDeckEntryOrder: vi.fn(),
    speak: vi.fn(),
    speakAll: vi.fn(),
  };
});

vi.mock("../panes/content-pane-load", () => ({
  loadDeckData: mocks.loadDeckData,
}));

vi.mock("../js/db", () => ({
  getReviewCards: mocks.getReviewCards,
  toggleCardStar: mocks.toggleCardStar,
  toggleExchangeStar: mocks.toggleExchangeStar,
  toggleConversationStar: mocks.toggleConversationStar,
  updateDeckAccessTime: mocks.updateDeckAccessTime,
  updateDeckEntryOrder: mocks.updateDeckEntryOrder,
}));

vi.mock("../js/tts", async (importOriginal) => ({
  ...(await importOriginal()),
  speak: mocks.speak,
  speakAll: mocks.speakAll,
}));

import contentPane from "../panes/content-pane";
import { createDelegate } from "../js/delegate";
import { createHost, createUIState } from "../js/uiState";

const mounted = [];

function mountPane() {
  const ui = createUIState({
    content: contentPane.initialState,
    shell: { exposed: "foreground" },
    action: null,
    details: null,
    nav: {},
  });
  ui.registerTransitions(contentPane.transitions);
  ui.registerTransitions({
    "shell/toggle": (slice) => slice,
    "action/open": (_slice, payload) => payload,
    "nav/reload": (slice) => slice,
    "details/open": (_slice, payload) => payload,
  });

  const rootEl = document.createElement("div");
  rootEl.innerHTML = contentPane.render(contentPane.initialState);
  document.body.appendChild(rootEl);
  const stageEl = document.createElement("div");
  stageEl.innerHTML = '<div class="shell-swipe-handle"></div>';
  const delegate = createDelegate(rootEl);
  const host = createHost({ ui, delegate, stageEl });
  const cleanup = contentPane.bindEvents(rootEl, host);
  const unbind = () => { cleanup(); delegate.dispose(); };
  const result = { ui, stageEl, rootEl, unbind };
  mounted.push(result);
  return result;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = (view, selector) => view.rootEl.querySelector(selector);
const $$ = (view, selector) => [...view.rootEl.querySelectorAll(selector)];
const keydown = (element, key) => element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const touch = (element, type, x, y) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = { item: () => ({ clientX: x, clientY: y }) };
  Object.defineProperties(event, { touches: { value: point }, changedTouches: { value: point } });
  element.dispatchEvent(event);
};

async function openBook(view) {
  view.ui.transition("content/select-deck", { id: "d1" });
  await flush();
}

const CATEGORY_TABS = ["words", "phrases", "exchanges", "conversation"];
const STARRED_AT = "2026-03-01T00:00:00.000Z";

const tabButton = (view, key) => $(view, `.book-tab[data-tab="${key}"]`);
const tabKeys = (view) => $$(view, '[data-region="deck-tabs"] [role="tab"]').map((button) => button.dataset.tab);
const activeTab = (view) => $(view, '[data-region="textbook-reader"]').dataset.activeTab;
const page = (view, key) => $(view, `.book-page[data-tab="${key}"]`);
const rowKeys = (view, key) => [...page(view, key).querySelectorAll(".card-row-wrapper")].map((row) => row.dataset.entryKey);
const review = (view) => $(view, '.book-review [data-action="content/review"]');
const twoTopics = () => [...mocks.groups, { ...mocks.groups[0], id: "group-2", title: "Paying", position: 1 }];
const starShared = (view, starredAt = STARRED_AT) =>
  view.ui.transition("content/card-star-changed", { deckId: "d1", cardId: "shared-card", starredAt });

/** A speakerless phrase in a topic section of d1, keyed and translated by `key`. */
function phraseAt(key, occurrence, card = {}) {
  const [base] = mocks.repeatedEntries();
  const { speaker: _speaker, ...rest } = base.occurrence;
  return {
    ...base, key, cardId: key,
    card: { ...base.card, translation: key, ...card },
    membership: { ...base.membership, cardId: key },
    occurrence: { ...rest, id: key, cardId: key, translation: key, ...occurrence },
  };
}

/** A saved word with no topic placement: it lists under Words' "Saved words". */
function looseWord(cardId, text, starredAt = null) {
  return {
    key: `${cardId}-entry`,
    cardId,
    card: { type: "word", lang: "ja", text, translation: cardId, partOfSpeech: "noun", senseKey: cardId },
    membership: { deckId: "d1", cardId, position: 1, starredAt },
    sources: [],
  };
}

/** Adds a Group-1 key phrase so Phrases and Conversation both have content. */
function addKeyPhrase(view, groups) {
  view.ui.transition("content/cards-changed", {
    cards: [...view.ui.get("content").cards, phraseAt("say-1", { section: "thingsToSay", position: 0 })],
    ...(groups ? { groups } : {}),
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mocks.deckStore.d1.mode = "study";
  for (const mock of [
    mocks.loadDeckData,
    mocks.getReviewCards,
    mocks.toggleCardStar,
    mocks.toggleExchangeStar,
    mocks.toggleConversationStar,
    mocks.updateDeckAccessTime,
    mocks.updateDeckEntryOrder,
    mocks.speak,
    mocks.speakAll,
  ]) mock.mockReset();
  mocks.loadDeckData.mockImplementation(async (deckId) => {
    const deck = mocks.deckStore[deckId];
    if (!deck) return { deck: null, cards: [], groups: [] };
    return {
      deck: { ...deck },
      cards: deckId === "d1" ? mocks.repeatedEntries() : [],
      groups: deckId === "d1" ? mocks.groups.map((group) => ({ ...group })) : [],
    };
  });
  mocks.toggleCardStar.mockResolvedValue({
    cardId: "shared-card",
    starredAt: STARRED_AT,
  });
  mocks.toggleExchangeStar.mockResolvedValue({
    groupId: "group-1",
    exchangeId: "x-table",
    starredAt: STARRED_AT,
  });
  mocks.toggleConversationStar.mockResolvedValue({
    groupId: "group-1",
    starredAt: STARRED_AT,
  });
  mocks.updateDeckEntryOrder.mockResolvedValue(undefined);
  mocks.getReviewCards.mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  while (mounted.length) {
    const current = mounted.pop();
    current.unbind();
    current.rootEl.remove();
  }
});

describe("phrasebook-scoped membership stars", () => {
  it("uses the returned timestamp and patches every occurrence, the Starred tab and Review", async () => {
    const view = mountPane();
    await openBook(view);
    expect(tabKeys(view)).toEqual(CATEGORY_TABS);
    tabButton(view, "conversation").click();

    const star = $(view, '.book-page[data-tab="conversation"] .card-star[data-entry-key="occ-1"]');
    star.click();
    await flush();

    expect(mocks.toggleCardStar).toHaveBeenCalledWith("d1", { cardId: "shared-card" });
    expect(view.ui.get("content").cards.map((entry) => entry.membership.starredAt))
      .toEqual([STARRED_AT, STARRED_AT]);
    const stars = [...page(view, "conversation").querySelectorAll(".card-star")];
    expect(stars.map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "true"]);
    expect(stars.map((button) => button.getAttribute("aria-label")))
      .toEqual(["Unstar: go ahead", "Unstar: after you"]);
    expect(star.isConnected).toBe(true);
    expect(activeTab(view)).toBe("conversation");
    expect(tabKeys(view)).toEqual([...CATEGORY_TABS, "starred"]);
    expect(tabButton(view, "starred").getAttribute("aria-label")).toBe("Starred, 1 card");
    // One row per starred card, even when it occurs twice.
    expect(rowKeys(view, "starred")).toEqual(["occ-1"]);
    expect(page(view, "starred").querySelector(".card-star").getAttribute("aria-pressed")).toBe("true");
    expect(review(view).disabled).toBe(false);
  });

  it("does not patch a newly selected phrasebook after an in-flight toggle", async () => {
    const pending = deferred();
    mocks.toggleCardStar.mockReturnValue(pending.promise);
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();

    $(view, '.card-star[data-entry-key="occ-1"]').click();
    expect($$(view, ".card-star").every((button) => button.disabled)).toBe(true);
    view.ui.transition("content/select-deck", { id: "d2" });
    await flush();
    pending.resolve({ cardId: "shared-card", starredAt: STARRED_AT });
    await flush();

    expect(view.ui.get("content").deck.id).toBe("d2");
    expect(view.ui.get("content").cards).toEqual([]);
  });

  it("keeps icons unchanged and surfaces a failed toggle", async () => {
    mocks.toggleCardStar.mockRejectedValue(new Error("storage unavailable"));
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();

    $(view, '.card-star[data-entry-key="occ-1"]').click();
    await flush();

    expect($$(view, ".card-star").map((button) => button.getAttribute("aria-pressed")))
      .toEqual(["false", "false"]);
    expect($$(view, ".card-star").every((button) => !button.disabled)).toBe(true);
    expect($(view, '[data-region="content-error"]').textContent).toBe("storage unavailable");
    expect(tabKeys(view)).toEqual(CATEGORY_TABS);
  });

  it("moves focus in Starred to the same entry's star, else the star at the same index, else the page", async () => {
    const view = mountPane();
    await openBook(view);
    view.ui.transition("content/cards-changed", {
      cards: [...view.ui.get("content").cards.map((entry) => ({
        ...entry,
        membership: { ...entry.membership, starredAt: STARRED_AT },
      })), looseWord("meat", "肉", STARRED_AT), looseWord("fish", "魚", STARRED_AT)],
    });
    tabButton(view, "starred").click();
    const starredStars = () => [...page(view, "starred").querySelectorAll(".card-star")];
    expect(starredStars().map((button) => button.dataset.cardId)).toEqual(["meat", "fish", "shared-card"]);

    // Another surface unstars meat while fish's star has focus: fish keeps it.
    starredStars()[1].focus();
    view.ui.transition("content/card-star-changed", { deckId: "d1", cardId: "meat", starredAt: null });
    expect(starredStars().map((button) => button.dataset.cardId)).toEqual(["fish", "shared-card"]);
    expect(document.activeElement).toBe(starredStars()[0]);

    // Unstarring fish itself keeps focus while pending, then focuses the star now at its index.
    const pending = deferred();
    mocks.toggleCardStar.mockReturnValue(pending.promise);
    const fish = starredStars()[0];
    fish.click();
    fish.click();
    expect(document.activeElement).toBe(fish);
    expect(mocks.toggleCardStar).toHaveBeenCalledTimes(1);
    pending.resolve({ cardId: "fish", starredAt: null });
    await flush();
    expect(starredStars().map((button) => button.dataset.cardId)).toEqual(["shared-card"]);
    expect(document.activeElement).toBe(starredStars()[0]);

    mocks.toggleCardStar.mockResolvedValue({ cardId: "shared-card", starredAt: null });
    starredStars()[0].click();
    await flush();

    expect(document.activeElement).toBe(page(view, "starred"));
    expect(activeTab(view)).toBe("starred");
    expect(view.ui.get("content").cards).toHaveLength(4);
    expect(review(view).disabled).toBe(true);
    expect($$(view, ".card-star").every((button) => !button.disabled)).toBe(true);
  });

  it("keeps an emptied Starred tab while it is active and drops it once the reader leaves", async () => {
    const view = mountPane();
    await openBook(view);
    starShared(view);
    tabButton(view, "starred").click();
    starShared(view, null);

    expect(tabKeys(view)).toEqual([...CATEGORY_TABS, "starred"]);
    expect(activeTab(view)).toBe("starred");
    expect(rowKeys(view, "starred")).toEqual([]);
    expect(tabButton(view, "starred").getAttribute("aria-label")).toBe("Starred, 0 cards");
    expect(review(view).disabled).toBe(true);

    tabButton(view, "words").click();
    expect(tabKeys(view)).toEqual(CATEGORY_TABS);
    expect(activeTab(view)).toBe("words");
    expect(page(view, "starred")).toBeNull();
  });

  it("stars and unstars full exchanges and conversations via the group star next to the speaker icon", async () => {
    const view = mountPane();
    await openBook(view);
    const exchange = (key, turnIndex, speaker) =>
      phraseAt(key, { section: "likelyExchanges", exchangeId: "x-table", turnIndex, speaker, position: 0 });
    view.ui.transition("content/cards-changed", {
      cards: [...view.ui.get("content").cards, exchange("t0", 0, "you"), exchange("t1", 1, "partner")],
      groups: [{ ...mocks.groups[0], exchanges: [{ id: "x-table", title: "Getting a table", position: 0 }] }],
    });

    // Star the full exchange.
    tabButton(view, "exchanges").click();
    const exchangeStar = page(view, "exchanges").querySelector(".book-group-star");
    expect(exchangeStar.getAttribute("aria-pressed")).toBe("false");
    exchangeStar.click();
    await flush();

    expect(mocks.toggleExchangeStar).toHaveBeenCalledWith("d1", "group-1", "x-table");
    expect(exchangeStar.getAttribute("aria-pressed")).toBe("true");
    expect(tabKeys(view)).toEqual([...CATEGORY_TABS, "starred"]);
    expect(page(view, "starred").querySelector('[data-section-key="starred:exchange:x-table"]')).not.toBeNull();
    expect(review(view).disabled).toBe(true);

    // Star and play the full conversation.
    tabButton(view, "conversation").click();
    const convSpeak = page(view, "conversation").querySelector(".book-group-speak");
    convSpeak.click();
    expect(mocks.speakAll).toHaveBeenCalledWith(["どうぞ", "どうぞ"], "ja");

    const convStar = page(view, "conversation").querySelector(".book-group-star");
    convStar.click();
    await flush();
    expect(mocks.toggleConversationStar).toHaveBeenCalledWith("d1", "group-1");
    expect(convStar.getAttribute("aria-pressed")).toBe("true");
    expect(page(view, "starred").querySelector('[data-section-key="starred:conversation:group-1"]')).not.toBeNull();

    // Unstar the conversation from the Starred tab.
    mocks.toggleConversationStar.mockResolvedValueOnce({ groupId: "group-1", starredAt: null });
    tabButton(view, "starred").click();
    page(view, "starred").querySelector('[data-section-key="starred:conversation:group-1"] .book-group-star').click();
    await flush();
    expect(page(view, "starred").querySelector('[data-section-key="starred:conversation:group-1"]')).toBeNull();
    expect(page(view, "conversation").querySelector(".book-group-star").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("review entry point", () => {
  it("opens with the ordered unique entries returned by getReviewCards", async () => {
    const reviewEntries = [mocks.repeatedEntries()[1]];
    reviewEntries[0].membership.starredAt = "2026-02-01T00:00:00.000Z";
    mocks.getReviewCards.mockResolvedValue(reviewEntries);
    const view = mountPane();
    view.ui.transition("content/select-deck", { id: "d1" });
    await flush();
    view.ui.transition("content/card-star-changed", {
      deckId: "d1",
      cardId: "shared-card",
      starredAt: "2026-02-01T00:00:00.000Z",
    });

    view.rootEl.querySelector('[data-action="content/review"]').click();
    await flush();

    expect(mocks.getReviewCards).toHaveBeenCalledWith("d1");
    expect(view.ui.get("action")).toEqual({
      kind: "review",
      payload: { deck: expect.objectContaining({ id: "d1" }), cards: reviewEntries },
    });
  });

  it("ignores a completed review load after navigation", async () => {
    const pending = deferred();
    mocks.getReviewCards.mockReturnValue(pending.promise);
    const view = mountPane();
    view.ui.transition("content/select-deck", { id: "d1" });
    await flush();
    view.ui.transition("content/card-star-changed", {
      deckId: "d1",
      cardId: "shared-card",
      starredAt: "2026-02-01T00:00:00.000Z",
    });

    view.rootEl.querySelector('[data-action="content/review"]').click();
    view.ui.transition("content/select-deck", { id: "d2" });
    await flush();
    pending.resolve([mocks.repeatedEntries()[0]]);
    await flush();

    expect(view.ui.get("action")).toBeNull();
  });

  it("refreshes Review availability when analysis adds or removes a starred learning target", async () => {
    const view = mountPane();
    await openBook(view);
    starShared(view);
    tabButton(view, "starred").click();
    starShared(view, null);
    const button = review(view);
    expect(button.disabled).toBe(true);

    const cards = [...view.ui.get("content").cards, looseWord("meat", "肉", STARRED_AT)];
    view.ui.transition("content/cards-changed", { deckId: "d1", cards });
    expect(button.disabled).toBe(false);
    expect(rowKeys(view, "starred")).toEqual(["meat-entry"]);

    view.ui.transition("content/cards-changed", {
      deckId: "d1",
      cards: cards.map((entry) => ({ ...entry, membership: { ...entry.membership, starredAt: null } })),
    });
    expect(button.disabled).toBe(true);
    expect(rowKeys(view, "starred")).toEqual([]);
  });
});

describe("entry-key reordering", () => {
  it("reorders a category tab's section and persists the complete order before leaving edit mode", async () => {
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();
    view.ui.transition("content/enter-edit");
    expect(view.ui.get("content").editMode).toBe(true);
    expect(view.rootEl.hasAttribute("data-edit-mode")).toBe(true);
    $(view, '.card-row[data-entry-key="occ-1"]').click();
    $(view, '.card-speak[data-entry-key="occ-1"]').click();
    expect(view.ui.get("details")).toBeNull();
    expect(mocks.speak).not.toHaveBeenCalled();
    view.ui.transition("content/reorder", { pageOrder: ["occ-2", "occ-1"] });
    expect(rowKeys(view, "conversation")).toEqual(["occ-2", "occ-1"]);

    $(view, ".phrasebook-done").click();
    await flush();

    expect(mocks.updateDeckEntryOrder).toHaveBeenCalledWith("d1", ["occ-2", "occ-1"]);
    expect(view.ui.get("content").cards.map((entry) => entry.key)).toEqual(["occ-2", "occ-1"]);
    expect(view.ui.get("content")).toMatchObject({ editMode: false, tab: "conversation" });
    expect(view.rootEl.hasAttribute("data-edit-mode")).toBe(false);
    expect(rowKeys(view, "conversation")).toEqual(["occ-2", "occ-1"]);
  });

  it("keeps edit mode active and shows an atomic save failure", async () => {
    mocks.updateDeckEntryOrder.mockRejectedValue(new Error("write failed"));
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();
    view.ui.transition("content/enter-edit");
    view.ui.transition("content/reorder", { pageOrder: ["occ-2", "occ-1"] });

    $(view, ".phrasebook-done").click();
    await flush();

    expect(view.ui.get("content").editMode).toBe(true);
    expect($(view, '[data-region="content-error"]').textContent).toBe("write failed");
    expect(rowKeys(view, "conversation")).toEqual(["occ-2", "occ-1"]);
  });

  it("does not offer reordering inside Starred", async () => {
    const view = mountPane();
    await openBook(view);
    starShared(view);
    tabButton(view, "starred").click();
    view.ui.transition("content/enter-edit");
    expect(view.ui.get("content").editMode).toBe(false);
    expect(page(view, "starred").querySelector("[data-reorder-region]")).toBeNull();
  });

  it("Cancel leaves edit mode without saving the unsaved order", async () => {
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();
    view.ui.transition("content/enter-edit");
    view.ui.transition("content/reorder", { pageOrder: ["occ-2", "occ-1"] });

    $(view, ".phrasebook-cancel-edit").click();
    await flush();

    expect(view.ui.get("content")).toMatchObject({ editMode: false, editOrder: null });
    expect(view.rootEl.hasAttribute("data-edit-mode")).toBe(false);
    expect(mocks.updateDeckEntryOrder).not.toHaveBeenCalled();
    expect(view.ui.get("content").cards.map((entry) => entry.key)).toEqual(["occ-1", "occ-2"]);
    expect(rowKeys(view, "conversation")).toEqual(["occ-1", "occ-2"]);
  });

  it("reorders within one topic's Phrases, rejects moves across topics or sections, and persists the result", async () => {
    const view = mountPane();
    await openBook(view);
    view.ui.transition("content/cards-changed", {
      cards: [...view.ui.get("content").cards,
        phraseAt("say-a", { section: "thingsToSay", position: 0 }),
        phraseAt("say-b", { section: "thingsToSay", position: 1 }),
        phraseAt("pay-a", { groupId: "group-2", section: "thingsToSay", position: 0 })],
      groups: twoTopics(),
    });
    tabButton(view, "phrases").click();
    expect([...page(view, "phrases").querySelectorAll('[data-reorder-region="thingsToSay:group-1"] .card-row-wrapper')]
      .map((row) => row.dataset.entryKey)).toEqual(["say-a", "say-b"]);
    view.ui.transition("content/enter-edit");

    const before = view.ui.get("content").editOrder;
    view.ui.transition("content/reorder", { pageOrder: ["pay-a", "say-a"] });
    view.ui.transition("content/reorder", { pageOrder: ["occ-1", "say-a"] });
    expect(view.ui.get("content").editOrder).toBe(before);

    view.ui.transition("content/reorder", { pageOrder: ["say-b", "say-a"] });
    expect(rowKeys(view, "phrases")).toEqual(["say-b", "say-a", "pay-a"]);
    $(view, ".phrasebook-done").click();
    await flush();

    expect(mocks.updateDeckEntryOrder).toHaveBeenCalledWith("d1", ["occ-1", "occ-2", "say-b", "say-a", "pay-a"]);
    expect(view.ui.get("content")).toMatchObject({ tab: "phrases", editMode: false });
    expect(rowKeys(view, "phrases")).toEqual(["say-b", "say-a", "pay-a"]);
  });

  it("reorders response options within one exchange turn only", async () => {
    const view = mountPane();
    await openBook(view);
    const exchange = (key, turnIndex, speaker) =>
      phraseAt(key, { section: "likelyExchanges", exchangeId: "x-table", turnIndex, speaker, position: 0 });
    view.ui.transition("content/cards-changed", {
      cards: [...view.ui.get("content").cards, exchange("t0a", 0, "you"), exchange("t0b", 0, "you"), exchange("t1", 1, "partner")],
      groups: [{ ...mocks.groups[0], exchanges: [{ id: "x-table", title: "Getting a table", position: 0 }] }],
    });
    tabButton(view, "exchanges").click();
    expect([...page(view, "exchanges").querySelectorAll('[data-reorder-region="exchange:x-table:0"] .card-row-wrapper')]
      .map((row) => row.dataset.entryKey)).toEqual(["t0a", "t0b"]);
    view.ui.transition("content/enter-edit");

    const before = view.ui.get("content").editOrder;
    view.ui.transition("content/reorder", { pageOrder: ["t1", "t0a"] });
    expect(view.ui.get("content").editOrder).toBe(before);

    view.ui.transition("content/reorder", { pageOrder: ["t0b", "t0a"] });
    expect(rowKeys(view, "exchanges")).toEqual(["t0b", "t0a", "t1"]);
    $(view, ".phrasebook-done").click();
    await flush();
    expect(mocks.updateDeckEntryOrder).toHaveBeenCalledWith("d1", ["occ-1", "occ-2", "t0b", "t0a", "t1"]);
  });
});

describe("category tabs", () => {
  it("switches categories with the tab buttons and the arrow, Home and End keys", async () => {
    const view = mountPane();
    await openBook(view);
    expect(tabKeys(view)).toEqual(CATEGORY_TABS);
    expect(activeTab(view)).toBe("words");
    expect($$(view, '[role="tab"]').map((button) => [button.getAttribute("aria-selected"), button.tabIndex]))
      .toEqual([["true", 0], ["false", -1], ["false", -1], ["false", -1]]);

    tabButton(view, "conversation").click();
    expect(view.ui.get("content").tab).toBe("conversation");
    expect(activeTab(view)).toBe("conversation");
    expect($(view, '[role="tab"][aria-selected="true"]').dataset.tab).toBe("conversation");
    expect(tabButton(view, "conversation").tabIndex).toBe(0);
    expect(tabButton(view, "words").tabIndex).toBe(-1);

    tabButton(view, "conversation").focus();
    const press = (key) => {
      keydown(document.activeElement, key);
      return [view.ui.get("content").tab, activeTab(view), document.activeElement.dataset.tab];
    };
    expect(press("ArrowRight")).toEqual(["words", "words", "words"]);
    expect(press("ArrowLeft")).toEqual(["conversation", "conversation", "conversation"]);
    expect(press("ArrowLeft")).toEqual(["exchanges", "exchanges", "exchanges"]);
    expect(press("Home")).toEqual(["words", "words", "words"]);
    expect(press("End")).toEqual(["conversation", "conversation", "conversation"]);
  });

  it("starts a new tab at the top of its cards without bringing the hero back once collapsed", async () => {
    const view = mountPane();
    await openBook(view);
    const body = $(view, '[data-region="content-body"]');
    const pages = $(view, '[data-region="deck-pages"]');
    pages.scrollTop = 240;
    pages.dispatchEvent(new Event("scroll"));
    await wait(20);
    expect(body.classList.contains("phrasebook--collapsed")).toBe(true);

    tabButton(view, "conversation").click();
    expect(pages.scrollTop).toBe(0);
    expect(body.classList.contains("phrasebook--collapsed")).toBe(true);
  });

  it("keeps the tab for another phrasebook, except Starred, which resets to Words", async () => {
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();

    view.ui.transition("content/select-deck", { id: "d2" });
    await flush();
    expect(view.ui.get("content")).toMatchObject({ deckId: "d2", tab: "conversation" });
    expect(activeTab(view)).toBe("conversation");
    await openBook(view);
    expect(activeTab(view)).toBe("conversation");

    starShared(view);
    tabButton(view, "starred").click();
    view.ui.transition("content/select-deck", { id: "d2" });
    await flush();
    expect(view.ui.get("content").tab).toBe("words");
    expect(activeTab(view)).toBe("words");
    expect(tabKeys(view)).toEqual(CATEGORY_TABS);
  });

  it("shows language Starred cards grouped under Words, Phrases, Exchanges and Conversations without star controls or editing", async () => {
    const view = mountPane();
    await openBook(view);
    const starredEntries = mocks.repeatedEntries().map((entry, index) => ({
      ...entry,
      membership: { ...entry.membership, starredAt: index === 0 ? STARRED_AT : null },
    }));
    view.ui.transition("content/loaded", {
      deck: { id: "lang:ja", name: "Starred cards", lang: "ja", mode: "study", order: "default", readingDisplay: "reading", system: true },
      cards: starredEntries,
      groups: [{ ...mocks.groups[0], conversationStarredAt: STARRED_AT }],
    });
    expect(tabKeys(view)).toEqual(CATEGORY_TABS);
    expect($$(view, '[data-region="deck-tabs"] [role="tab"]').map((button) => button.textContent.trim()))
      .toEqual(["Words", "Phrases", "Exchanges", "Conversations"]);
    expect($(view, ".card-star")).toBeNull();
    expect($(view, ".book-group-star")).toBeNull();
    tabButton(view, "phrases").click();
    expect(rowKeys(view, "phrases")).toEqual(["occ-1"]);
    tabButton(view, "conversation").click();
    expect(rowKeys(view, "conversation")).toEqual(["occ-1", "occ-2"]);
    view.ui.transition("content/enter-edit");
    expect(view.ui.get("content").editMode).toBe(false);
  });

  it("resists below the detent, pops mid-gesture into collapsed with 0.5x parallax, and leaves zero residual card scroll", async () => {
    const view = mountPane();
    await openBook(view);
    const body = $(view, '[data-region="content-body"]');
    const reader = $(view, '[data-region="textbook-reader"]');
    const sheet = $(view, '[data-region="phrasebook-sheet"]');
    const pages = $(view, '[data-region="deck-pages"]');
    const lead = $(view, ".phrasebook-lead");
    const titlebar = $(view, '[data-region="book-header"]');
    const art = $(view, ".phrasebook-art");
    const minibar = $(view, ".phrasebook-minibar");
    const bubbleWrap = $(view, ".phrasebook-bubble-wrap");
    Object.defineProperty(lead, "offsetHeight", { value: 412, configurable: true });
    Object.defineProperty(titlebar, "offsetHeight", { value: 64, configurable: true });

    // Light tug below 56px resists immediately and rebounds to expanded.
    touch(pages, "touchstart", 120, 420);
    touch(pages, "touchmove", 120, 390);
    expect(sheet.style.transform).not.toBe("");
    expect(body.classList.contains("phrasebook--collapsed")).toBe(false);
    touch(pages, "touchend", 120, 390);
    await wait(200);
    expect(reader.dataset.headerState).toBe("expanded");
    expect(body.classList.contains("phrasebook--collapsed")).toBe(false);

    // Pulling past the 56px detent pops cleanly to collapsed with 0.5x parallax and 0px card scroll.
    touch(pages, "touchstart", 120, 420);
    touch(pages, "touchmove", 120, 350);
    touch(pages, "touchend", 120, 350);
    await wait(240);
    expect(reader.dataset.headerState).toBe("collapsed");
    expect(body.classList.contains("phrasebook--collapsed")).toBe(true);
    expect(sheet.style.transform).toBe("translate3d(0, -348.00px, 0)");
    expect(art.style.transform).toBe("translate3d(0, -174.00px, 0)");
    expect(minibar.style.opacity).toBe("1");
    expect(bubbleWrap.style.opacity).toBe("0");
    expect(pages.scrollTop).toBe(0);

    // Reverse detent pull down from scrollTop 0 pops back to expanded.
    touch(pages, "touchstart", 120, 220);
    touch(pages, "touchmove", 120, 290);
    touch(pages, "touchend", 120, 290);
    await wait(240);
    expect(reader.dataset.headerState).toBe("expanded");
    expect(body.classList.contains("phrasebook--collapsed")).toBe(false);
    expect(art.style.transform).toBe("");
  });

  it("keeps group collapse state, scroll and focus when cards change", async () => {
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();
    const group = $(view, '[data-section-key="conversation:group-1"]');
    const label = group.querySelector('[data-action="content/toggle-section"]');
    expect(group.dataset.groupState).toBe("peek");
    expect(label.getAttribute("aria-expanded")).toBe("true");
    // peek -> expanded -> collapsed
    label.click();
    expect(group.dataset.groupState).toBe("expanded");
    expect(label.getAttribute("aria-expanded")).toBe("true");
    label.click();
    expect(group.dataset.groupState).toBe("collapsed");
    expect(label.getAttribute("aria-expanded")).toBe("false");
    const pages = $(view, '[data-region="deck-pages"]');
    pages.scrollTop = 60;
    const speakButton = page(view, "conversation").querySelector('.card-speak[data-entry-key="occ-2"]');
    speakButton.focus();

    view.ui.transition("content/cards-changed", {
      cards: [...view.ui.get("content").cards, phraseAt("occ-3", { section: "exampleConversation", position: 2, speaker: "you" })],
    });

    expect($(view, '[data-section-key="conversation:group-1"]')).toBe(group);
    expect(group.dataset.groupState).toBe("collapsed");
    expect(label.getAttribute("aria-expanded")).toBe("false");
    expect(rowKeys(view, "conversation")).toEqual(["occ-1", "occ-2", "occ-3"]);
    expect(pages.scrollTop).toBe(60);
    expect(document.activeElement).toBe(page(view, "conversation").querySelector('.card-speak[data-entry-key="occ-2"]'));

    // collapsed -> expanded -> collapsed (peek is initial-only)
    label.click();
    expect(group.dataset.groupState).toBe("expanded");
    expect(label.getAttribute("aria-expanded")).toBe("true");
    label.click();
    expect(group.dataset.groupState).toBe("collapsed");
    expect(label.getAttribute("aria-expanded")).toBe("false");
  });

  it("defaults the first group per tab to peek and others to collapsed, toggling collapsed/peek -> expanded -> collapsed and expanding peek via the more row", async () => {
    const view = mountPane();
    await openBook(view);
    view.ui.transition("content/cards-changed", {
      cards: [
        ...view.ui.get("content").cards,
        phraseAt("say-1", { groupId: "group-1", section: "thingsToSay", position: 0 }),
        phraseAt("say-2", { groupId: "group-1", section: "thingsToSay", position: 1 }),
        phraseAt("say-3", { groupId: "group-1", section: "thingsToSay", position: 2 }),
        phraseAt("say-4", { groupId: "group-2", section: "thingsToSay", position: 0 }),
      ],
      groups: twoTopics(),
    });
    tabButton(view, "phrases").click();
    const groups = [...page(view, "phrases").querySelectorAll(".book-group")];
    expect(groups.map((group) => group.dataset.groupState)).toEqual(["peek", "collapsed"]);
    expect(groups.map((group) => group.querySelector(".book-group-label").getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    expect(groups[0].hasAttribute("data-peek-more")).toBe(true);
    expect(groups[0].querySelector(".book-group-more").textContent).toBe("+ 1 more phrase");
    expect(groups[1].hasAttribute("data-peek-more")).toBe(false);

    // Adding a card while a section is in peek updates its overflow count without changing state.
    view.ui.transition("content/cards-changed", {
      cards: [
        ...view.ui.get("content").cards,
        phraseAt("say-5", { groupId: "group-1", section: "thingsToSay", position: 3 }),
      ],
      groups: twoTopics(),
    });
    expect(groups[0].dataset.groupState).toBe("peek");
    expect(groups[0].querySelector(".book-group-more").textContent).toBe("+ 2 more phrases");

    // Tapping the peek more row expands directly to expanded.
    groups[0].querySelector('[data-action="content/expand-section"]').click();
    expect(groups[0].dataset.groupState).toBe("expanded");
    expect(groups[0].querySelector(".book-group-label").getAttribute("aria-label")).toBe("Ordering, expanded");

    // Second group starts collapsed and toggles collapsed -> expanded -> collapsed (never enters peek).
    const secondLabel = groups[1].querySelector('[data-action="content/toggle-section"]');
    secondLabel.click();
    expect(groups[1].dataset.groupState).toBe("expanded");
    expect(secondLabel.getAttribute("aria-expanded")).toBe("true");
    expect(secondLabel.getAttribute("aria-label")).toBe("Paying, expanded");
    secondLabel.click();
    expect(groups[1].dataset.groupState).toBe("collapsed");
    expect(secondLabel.getAttribute("aria-expanded")).toBe("false");
    expect(secondLabel.getAttribute("aria-label")).toBe("Paying, collapsed");
    secondLabel.click();
    expect(groups[1].dataset.groupState).toBe("expanded");
    secondLabel.click();
    expect(groups[1].dataset.groupState).toBe("collapsed");

    // A newly added third section starts collapsed while existing sections keep their state.
    view.ui.transition("content/cards-changed", {
      cards: [...view.ui.get("content").cards, phraseAt("loose-1", { groupId: undefined, section: undefined })],
      groups: twoTopics(),
    });
    expect([...page(view, "phrases").querySelectorAll(".book-group")].map((group) => group.dataset.groupState))
      .toEqual(["expanded", "collapsed", "collapsed"]);
  });
});

describe("card rows", () => {
  it("opens a phrase's details from its row, and speaks from the speak button or any other card's row", async () => {
    const view = mountPane();
    await openBook(view);
    const phrase = mocks.repeatedEntries()[0];
    delete phrase.occurrence.speaker;
    phrase.occurrence.section = "thingsToSay";
    const word = { ...looseWord("meat", "肉"), card: { ...looseWord("meat", "肉").card, reading: [["肉", "にく"]] } };
    view.ui.transition("content/cards-changed", { cards: [phrase, word] });

    page(view, "words").querySelector('.card-row[data-entry-key="meat-entry"] .card-term').click();
    expect(mocks.speak).toHaveBeenCalledWith("にく", "ja");
    expect(view.ui.get("details")).toBeNull();

    tabButton(view, "phrases").click();
    const row = page(view, "phrases").querySelector('.card-row[data-entry-key="occ-1"]');
    row.querySelector(".card-speak").click();
    expect(mocks.speak).toHaveBeenLastCalledWith("どうぞ", "ja");
    expect(view.ui.get("details")).toBeNull();

    row.querySelector(".card-term").click();
    expect(mocks.speak).toHaveBeenCalledTimes(2);
    const details = view.ui.get("details");
    expect(details.entry.occurrence).toEqual(phrase.occurrence);
    expect(details.entry.occurrence).not.toHaveProperty("speaker");
    expect(details.group.id).toBe("group-1");
    expect(details.deck.id).toBe("d1");
    expect(details.opener).toBe(row.querySelector(".card-term"));
  });

  it("closes a swiped row's star tray on the next row tap instead of opening the row", async () => {
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();
    const wrapper = page(view, "conversation").querySelector('.card-row-wrapper[data-entry-key="occ-1"]');
    const row = wrapper.querySelector(".card-row");
    touch(row, "touchstart", 200, 10);
    touch(row, "touchmove", 140, 12);
    touch(row, "touchend", 140, 12);
    expect(wrapper.classList.contains("card-row-wrapper--swiped")).toBe(true);

    row.querySelector(".card-term").click();
    expect(wrapper.classList.contains("card-row-wrapper--swiped")).toBe(false);
    expect(view.ui.get("details")).toBeNull();

    row.querySelector(".card-term").click();
    expect(view.ui.get("details").entry.key).toBe("occ-1");
  });

  it("plays an exchange turn by turn with each turn's first response, announcing later options as alternatives", async () => {
    const view = mountPane();
    await openBook(view);
    const exchange = (key, turnIndex, speaker, text) =>
      phraseAt(key, { section: "likelyExchanges", exchangeId: "x-table", turnIndex, speaker, position: 0 }, { text });
    view.ui.transition("content/cards-changed", {
      cards: [exchange("t0a", 0, "you", "はい"), exchange("t0b", 0, "you", "ええ"), exchange("t1", 1, "partner", "どうも")],
      groups: [{ ...mocks.groups[0], exchanges: [{ id: "x-table", title: "Getting a table", position: 0 }] }],
    });
    tabButton(view, "exchanges").click();

    const turns = [...page(view, "exchanges").querySelectorAll(".card-turn")];
    expect(turns.map((turn) => turn.dataset.speaker)).toEqual(["you", "partner"]);
    expect(turns.map((turn) => [...turn.querySelectorAll(".card-row-wrapper")]
      .map((wrapper) => wrapper.querySelector(".card-option-separator")?.textContent ?? null)))
      .toEqual([[null, "or"], [null]]);

    $(view, '.book-group-speak[data-section-key="exchange:x-table"]').click();
    expect(mocks.speakAll).toHaveBeenCalledWith(["はい", "どうも"], "ja");
  });
});

describe("Starred in context", () => {
  it("opens a starred entry in its category, expanding its group, scrolling it under the headings and flashing it", async () => {
    const view = mountPane();
    await openBook(view);
    const water = {
      key: "word-placement", cardId: "water",
      card: { type: "word", lang: "ja", text: "水", translation: "water", partOfSpeech: "noun", senseKey: "water" },
      membership: { deckId: "d1", cardId: "water", createdAt: "2026-01-01T00:00:00.000Z", position: 0, starredAt: STARRED_AT },
      wordPlacement: { id: "word-placement", deckId: "d1", groupId: "group-1", familyId: "drinks", cardId: "water", position: 0 },
      sources: [],
    };
    view.ui.transition("content/cards-changed", {
      cards: [...view.ui.get("content").cards.map((entry) => ({ ...entry, membership: { ...entry.membership, starredAt: STARRED_AT } })), water],
      groups: [{ ...mocks.groups[0], wordFamilies: [{ id: "drinks", title: "Drinks", position: 0 }] }],
    });
    const family = $(view, '[data-section-key="family:drinks"]');
    const familyToggle = family.querySelector('[data-action="content/toggle-section"]');
    expect(family.dataset.groupState).toBe("peek");
    // peek -> expanded -> collapsed
    familyToggle.click();
    familyToggle.click();
    expect(family.dataset.groupState).toBe("collapsed");
    tabButton(view, "starred").click();
    expect([...page(view, "starred").querySelectorAll(".starred-context")].map((label) => label.textContent))
      .toEqual(["Ordering · Drinks", "Ordering"]);

    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
      const top = this.matches(".card-row-wrapper") && !this.closest('.book-page[data-tab="starred"]')
        ? 400
        : this.matches('[data-region="deck-pages"]') ? 50 : 0;
      const bottom = this.matches(".book-tabs") ? 50 : top + 40;
      return { top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top };
    });
    const pages = $(view, '[data-region="deck-pages"]');
    page(view, "starred").querySelector('[data-action="content/open-in-context"][data-entry-key="word-placement"]').click();

    expect(view.ui.get("content").tab).toBe("words");
    expect(activeTab(view)).toBe("words");
    expect(family.dataset.groupState).toBe("expanded");
    expect(familyToggle.getAttribute("aria-expanded")).toBe("true");
    const placed = page(view, "words").querySelector('.card-row-wrapper[data-entry-key="word-placement"]');
    expect(placed.classList.contains("card-flash")).toBe(true);
    expect(pages.scrollTop).toBe(342);
    expect(document.activeElement).toBe(placed.querySelector(".card-speak"));

    // Opening in context from a group in peek state also expands it to expanded.
    const conversationGroup = $(view, '[data-section-key="conversation:group-1"]');
    expect(conversationGroup.dataset.groupState).toBe("peek");
    tabButton(view, "starred").click();
    page(view, "starred").querySelector('[data-action="content/open-in-context"][data-entry-key="occ-1"]').click();
    expect(activeTab(view)).toBe("conversation");
    expect(conversationGroup.dataset.groupState).toBe("expanded");
    const occurrence = page(view, "conversation").querySelector('.card-row-wrapper[data-entry-key="occ-1"]');
    expect(occurrence.classList.contains("card-flash")).toBe(true);
    expect(document.activeElement).toBe(occurrence.querySelector(".card-speak"));
    expect(tabKeys(view)).toEqual([...CATEGORY_TABS, "starred"]);
  });
});

describe("illustration completion ownership", () => {
  it("patches only the backdrop while preserving the tab, edit order, mounted cards, scroll and focus", async () => {
    const view = mountPane();
    await openBook(view);
    const pending = { requestId: "cover-1", prompt: "Watercolor", state: "pending" };
    const current = view.ui.get("content");
    view.ui.transition("content/loaded", { ...current, deck: { ...current.deck, illustration: pending } });
    tabButton(view, "conversation").click();
    view.ui.transition("content/enter-edit");
    view.ui.transition("content/reorder", { pageOrder: ["occ-2", "occ-1"] });
    const reader = $(view, '[data-region="textbook-reader"]');
    const conversation = page(view, "conversation");
    const speakButton = conversation.querySelector(".card-speak");
    speakButton.focus();
    reader.scrollTop = 40;
    const order = view.ui.get("content").editOrder;
    const ready = { ...pending, state: "ready", image: {
      dataUrl: "data:image/png;base64,aGVsbG8=", mediaType: "image/png", width: 1600, height: 900,
    } };
    view.ui.transition("content/illustration-updated", { deckId: "d1", illustration: ready });
    expect(view.ui.get("content")).toMatchObject({ editMode: true, editOrder: order, tab: "conversation" });
    expect(page(view, "conversation")).toBe(conversation);
    expect(activeTab(view)).toBe("conversation");
    expect(reader.scrollTop).toBe(40);
    expect(conversation.querySelector(".card-speak")).toBe(speakButton);
    expect(rowKeys(view, "conversation")).toEqual(["occ-2", "occ-1"]);
    expect(document.activeElement).toBe(speakButton);
    expect($(view, ".textbook-pattern").style.backgroundImage).toContain(ready.image.dataUrl);
    view.ui.transition("content/illustration-updated", { deckId: "d1", illustration: { ...pending, state: "failed" } });
    expect(view.ui.get("content").deck.illustration).toBe(ready);
  });

  it("ignores superseded requests and completions for a switched deck", async () => {
    const view = mountPane();
    view.ui.transition("content/select-deck", { id: "d1" });
    await flush();
    const current = view.ui.get("content");
    const pending = { requestId: "current", prompt: "Watercolor", state: "pending" };
    view.ui.transition("content/loaded", { ...current, deck: { ...current.deck, illustration: pending } });
    const before = view.ui.get("content");
    view.ui.transition("content/illustration-updated", {
      deckId: "d1", illustration: { ...pending, requestId: "superseded", state: "failed" },
    });
    expect(view.ui.get("content")).toBe(before);
    view.ui.transition("content/select-deck", { id: "d2" });
    await flush();
    const switched = view.ui.get("content");
    view.ui.transition("content/illustration-updated", { deckId: "d1", illustration: { ...pending, state: "failed" } });
    expect(view.ui.get("content")).toBe(switched);
  });
});

describe("content owner disposal", () => {
  it("ignores a deck load that finishes after unbinding", async () => {
    const pending = deferred();
    mocks.loadDeckData.mockReturnValueOnce(pending.promise);
    const view = mountPane();
    view.ui.transition("content/select-deck", { id: "d1" });
    view.unbind();
    pending.resolve({ deck: mocks.deckStore.d1, cards: mocks.repeatedEntries(), groups: mocks.groups });
    await flush();
    expect(view.ui.get("content").deck).toBeNull();
  });

  it.each(["resolve", "reject"])("ignores late star %s after unbinding", async (outcome) => {
    const pending = deferred();
    mocks.toggleCardStar.mockReturnValueOnce(pending.promise);
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();
    page(view, "conversation").querySelector(".card-star").click();
    const before = view.ui.get("content");
    view.unbind();
    if (outcome === "resolve") pending.resolve({ cardId: "shared-card", starredAt: STARRED_AT });
    else pending.reject(new Error("obsolete failure"));
    await flush();
    expect(view.ui.get("content")).toBe(before);
    expect(view.rootEl.textContent).not.toContain("obsolete failure");
  });

  it("does not open Review after its owner is unbound", async () => {
    const pending = deferred();
    mocks.getReviewCards.mockReturnValueOnce(pending.promise);
    const view = mountPane();
    view.ui.transition("content/select-deck", { id: "d1" });
    await flush();
    view.ui.transition("content/card-star-changed", {
      deckId: "d1", cardId: "shared-card", starredAt: "2026-03-01T00:00:00.000Z",
    });
    view.rootEl.querySelector('[data-action="content/review"]').click();
    view.unbind();
    pending.resolve(mocks.repeatedEntries());
    await flush();
    expect(view.ui.get("action")).toBeNull();
  });

  it("does not confirm a reorder after unbinding", async () => {
    const pending = deferred();
    mocks.updateDeckEntryOrder.mockReturnValueOnce(pending.promise);
    const view = mountPane();
    await openBook(view);
    tabButton(view, "conversation").click();
    view.ui.transition("content/enter-edit");
    $(view, ".phrasebook-done").click();
    view.unbind();
    pending.resolve();
    await flush();
    expect(view.ui.get("content").editMode).toBe(true);
  });
});

it("ignores a Review load belonging to a previous visit to the same book", async () => {
  const pending = deferred();
  mocks.getReviewCards.mockReturnValueOnce(pending.promise);
  const view = mountPane();
  view.ui.transition("content/select-deck", { id: "d1" });
  await flush();
  view.ui.transition("content/card-star-changed", {
    deckId: "d1", cardId: "shared-card", starredAt: "2026-03-01T00:00:00.000Z",
  });
  view.rootEl.querySelector('[data-action="content/review"]').click();
  view.ui.transition("content/select-deck", { id: "d2" });
  await flush();
  view.ui.transition("content/select-deck", { id: "d1" });
  await flush();
  pending.resolve(mocks.repeatedEntries());
  await flush();
  expect(view.ui.get("action")).toBeNull();
});
