// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_STATE_KEY, getSessionState, saveSessionState } from "../js/preferences";

const { loadDeckData, getDecks, getLangs, getCards, getCardsByLang } = vi.hoisted(() => ({
  loadDeckData: vi.fn(),
  getDecks: vi.fn(),
  getLangs: vi.fn(),
  getCards: vi.fn(),
  getCardsByLang: vi.fn(),
}));

vi.mock("../panes/content-pane-load", () => ({
  loadDeckData,
}));

vi.mock("../js/db", () => ({
  getDecks,
  getLangs,
  getCards,
  getCardsByLang,
  getStarredByLang: vi.fn(async () => ({ cards: [], starredCount: 0 })),
  getReviewCards: vi.fn(async () => []),
  updateDeckAccessTime: vi.fn(async () => {}),
  updateDeckEntryOrder: vi.fn(async () => {}),
  updateDeckName: vi.fn(async () => {}),
  updateDeckOrder: vi.fn(async () => {}),
  updateDeckReadingDisplay: vi.fn(async () => {}),
  deleteDeck: vi.fn(async () => {}),
  exportAllData: vi.fn(async () => ({})),
  toggleCardStar: vi.fn(async () => null),
  toggleGroupStar: vi.fn(async () => null),
}));

import { mountApp } from "../panes/app";

const deck = {
  id: "deck-surf",
  name: "Surf trip",
  lang: "es",
  createdAt: "2026-12-01T00:00:00.000Z",
  mode: "study",
  order: "default",
  readingDisplay: "reading",
};

const groups = [
  {
    id: "g1",
    deckId: "deck-surf",
    title: "Renting a board",
    position: 0,
    wordFamilies: [{ id: "wf1", title: "Board gear", position: 0 }],
    exchanges: [],
  },
  {
    id: "g2",
    deckId: "deck-surf",
    title: "At the break",
    position: 1,
    wordFamilies: [{ id: "wf2", title: "Waves", position: 0 }],
    exchanges: [],
  },
];

const cards = [
  {
    key: "occ-1",
    cardId: "c1",
    card: { id: "c1", type: "word", lang: "es", text: "tabla", translation: "board", partOfSpeech: "noun", senseKey: "board" },
    membership: { deckId: "deck-surf", cardId: "c1", starredAt: "2026-12-02T00:00:00.000Z" },
    wordPlacement: { id: "wp-1", deckId: "deck-surf", cardId: "c1", groupId: "g1", familyId: "wf1", position: 0 },
  },
  {
    key: "occ-2",
    cardId: "c2",
    card: { id: "c2", type: "phrase", lang: "es", text: "¿Cuánto cuesta?", translation: "How much is it?" },
    membership: { deckId: "deck-surf", cardId: "c2", starredAt: "2026-12-02T00:00:00.000Z" },
    occurrence: { id: "occ-2", deckId: "deck-surf", cardId: "c2", groupId: "g1", section: "thingsToSay", position: 0 },
  },
  {
    key: "occ-3",
    cardId: "c3",
    card: { id: "c3", type: "phrase", lang: "es", text: "¿Dónde está el pico?", translation: "Where is the peak?" },
    membership: { deckId: "deck-surf", cardId: "c3", starredAt: null },
    occurrence: { id: "occ-3", deckId: "deck-surf", cardId: "c3", groupId: "g2", section: "thingsToSay", position: 0 },
  },
];

describe("session state preferences", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips valid session state and ignores corrupt or out-of-range fields", () => {
    saveSessionState({
      shell: "foreground",
      navTab: "languages",
      navScrollTop: 142.4,
      reading: {
        deckId: "deck-surf",
        tab: "phrases",
        scrollTop: 512.7,
        groupStates: { "topic:g2": "expanded" },
      },
    });
    expect(getSessionState()).toEqual({
      shell: "foreground",
      navTab: "languages",
      navScrollTop: 142,
      reading: {
        deckId: "deck-surf",
        tab: "phrases",
        scrollTop: 513,
        groupStates: { "topic:g2": "expanded" },
      },
    });

    localStorage.setItem(SESSION_STATE_KEY, "{not-json");
    expect(getSessionState()).toBeNull();

    localStorage.setItem(SESSION_STATE_KEY, JSON.stringify({
      shell: "invalid",
      navScrollTop: -50,
      reading: { deckId: "d1", tab: "unknown", scrollTop: 99 },
    }));
    expect(getSessionState()).toBeNull();
  });
});

describe("remembered phrasebook state across app relaunch", () => {
  let root;
  let mount;

  beforeEach(() => {
    localStorage.clear();
    root = document.createElement("div");
    root.id = "app";
    document.body.appendChild(root);
    loadDeckData.mockResolvedValue({ deck, cards, groups });
    getDecks.mockResolvedValue([deck]);
    getLangs.mockResolvedValue(["es"]);
    getCards.mockResolvedValue(cards);
    getCardsByLang.mockResolvedValue(cards);
  });

  afterEach(() => {
    mount?.dispose();
    mount = null;
    root?.remove();
    vi.clearAllMocks();
  });

  it("restores the active tab, expanded section state, and scroll position on reopen", async () => {
    mount = mountApp(root);
    mount.ui.transition("content/select-deck", { id: "deck-surf" });
    await vi.waitFor(() => expect(root.querySelector(".phrasebook-reader")).not.toBeNull());

    // Switch to Phrases tab, expand second collapsed group, scroll down, and simulate PWA exit (pagehide).
    mount.ui.transition("content/set-tab", { tab: "phrases" });
    const phrasesPage = root.querySelector('.book-page[data-tab="phrases"]');
    const secondGroupToggle = phrasesPage.querySelectorAll('[data-action="content/toggle-section"]')[1];
    secondGroupToggle.click();
    expect(secondGroupToggle.closest(".book-group").dataset.groupState).toBe("expanded");

    const pages = root.querySelector('[data-region="deck-pages"]');
    pages.scrollTop = 420;
    pages.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("pagehide"));

    // Dispose and remount (simulating cold PWA reopen with no URL params).
    mount.dispose();
    mount = mountApp(root);
    await vi.waitFor(() => expect(root.querySelector(".phrasebook-reader")).not.toBeNull());

    const reopenedReader = root.querySelector(".phrasebook-reader");
    const reopenedPages = reopenedReader.querySelector('[data-region="deck-pages"]');
    expect(reopenedReader.dataset.activeTab).toBe("phrases");
    expect(reopenedReader.dataset.headerState).toBe("collapsed");
    expect(reopenedPages.scrollTop).toBe(420);
    const reopenedSecondGroup = reopenedReader.querySelectorAll('.book-page[data-tab="phrases"] .book-group')[1];
    expect(reopenedSecondGroup.dataset.groupState).toBe("expanded");
  });

  it("restores the Starred tab on cold reopen without resetting it to Words", async () => {
    mount = mountApp(root);
    mount.ui.transition("content/select-deck", { id: "deck-surf" });
    await vi.waitFor(() => expect(root.querySelector(".phrasebook-reader")).not.toBeNull());

    mount.ui.transition("content/set-tab", { tab: "starred" });
    const pages = root.querySelector('[data-region="deck-pages"]');
    pages.scrollTop = 260;
    pages.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("pagehide"));

    mount.dispose();
    mount = mountApp(root);
    await vi.waitFor(() => expect(root.querySelector(".phrasebook-reader")).not.toBeNull());

    const reopenedReader = root.querySelector(".phrasebook-reader");
    const reopenedPages = reopenedReader.querySelector('[data-region="deck-pages"]');
    expect(reopenedReader.dataset.activeTab).toBe("starred");
    expect(reopenedReader.dataset.headerState).toBe("collapsed");
    expect(reopenedPages.scrollTop).toBe(260);
  });

  it("remembers when the learner exited on the home library screen (background shell)", async () => {
    mount = mountApp(root);
    mount.ui.transition("shell/close");
    mount.ui.transition("content/select-deck", { id: "deck-surf" });
    await vi.waitFor(() => expect(root.querySelector(".phrasebook-reader")).not.toBeNull());

    mount.ui.transition("shell/open");
    expect(root.dataset.shell).toBe("background");

    mount.dispose();
    mount = mountApp(root);
    expect(root.dataset.shell).toBe("background");
  });
});
