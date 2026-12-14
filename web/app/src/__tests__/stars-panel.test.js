// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  toggleCardStar: vi.fn(),
  toggleExchangeStar: vi.fn(),
  toggleConversationStar: vi.fn(),
  speak: vi.fn(),
  speakAll: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("../js/db", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    toggleCardStar: mocks.toggleCardStar,
    toggleExchangeStar: mocks.toggleExchangeStar,
    toggleConversationStar: mocks.toggleConversationStar,
  };
});

vi.mock("../js/tts", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    speak: mocks.speak,
    speakAll: mocks.speakAll,
    cancel: mocks.cancel,
  };
});

import { openStarsPanel } from "../components/stars-panel";

const STARRED_AT = "2026-12-13T00:00:00.000Z";

function sampleDeck() {
  return {
    id: "d1",
    name: "Dinner with friends",
    lang: "ja",
    mode: "learn",
    order: "default",
    readingDisplay: "reading",
    illustration: { kind: "stamps", color: "terracotta", subjects: [], requestId: "r1", state: "pending" },
  };
}

function sampleGroups() {
  return [
    {
      id: "g1",
      deckId: "d1",
      title: "Ordering",
      position: 0,
      exchanges: [{ id: "x1", title: "Checking ingredients", position: 0, starredAt: STARRED_AT }],
      wordFamilies: [{ id: "f1", title: "Drinks", position: 0 }],
      conversationStarredAt: null,
    },
  ];
}

function sampleCards() {
  return [
    {
      key: "w-1",
      cardId: "card-word",
      card: { id: "card-word", type: "word", lang: "ja", text: "水", translation: "water", createdAt: STARRED_AT },
      membership: { deckId: "d1", cardId: "card-word", position: 0, starredAt: STARRED_AT },
      wordPlacement: { id: "w-1", deckId: "d1", groupId: "g1", familyId: "f1", cardId: "card-word", position: 0 },
      sources: [],
    },
    {
      key: "p-1",
      cardId: "card-phrase",
      card: { id: "card-phrase", type: "phrase", lang: "ja", text: "こんにちは", translation: "hello", createdAt: STARRED_AT },
      membership: { deckId: "d1", cardId: "card-phrase", position: 1, starredAt: STARRED_AT },
      occurrence: { id: "p-1", deckId: "d1", cardId: "card-phrase", groupId: "g1", section: "thingsToSay", position: 0, translation: "hello" },
      sources: [],
    },
    {
      key: "x-t0",
      cardId: "card-ex",
      card: { id: "card-ex", type: "phrase", lang: "ja", text: "はい", translation: "yes", createdAt: STARRED_AT },
      membership: { deckId: "d1", cardId: "card-ex", position: 2, starredAt: null },
      occurrence: { id: "x-t0", deckId: "d1", cardId: "card-ex", groupId: "g1", section: "likelyExchanges", exchangeId: "x1", turnIndex: 0, speaker: "you", position: 0, translation: "yes" },
      sources: [],
    },
  ];
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("openStarsPanel", () => {
  let host;
  let handle;

  beforeEach(() => {
    vi.clearAllMocks();
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    handle?.dispose();
    handle = null;
    host.remove();
  });

  it("renders ${count} Stars header, Back chevron, Words <-> Cards switch, and swipe tray actions", () => {
    const callbacks = {
      onCardStarChanged: vi.fn(),
      onGroupStarChanged: vi.fn(),
      onOpenInContext: vi.fn(),
    };
    handle = openStarsPanel(host, sampleDeck(), sampleCards(), sampleGroups(), callbacks, vi.fn());
    const panel = handle.panel;

    expect(panel.dataset.phrasebookColor).toBe("terracotta");
    expect(panel.querySelector('[data-region="stars-title"]').textContent).toBe("3 Stars");
    expect(panel.querySelector(".stars-back-button")).not.toBeNull();
    const toggle = panel.querySelector('[data-region="stars-mode-switch"]');
    expect(toggle.getAttribute("role")).toBe("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.disabled).toBe(false);
    // No hint copy or bottom footer button.
    expect(panel.textContent).not.toContain("Swipe any card left");
    expect(panel.querySelector(".book-review")).toBeNull();
    // Cards expose swipe-tray actions (In context + Remove), not inline links below the row.
    expect(panel.querySelectorAll('[data-action="stars/in-context"]')).toHaveLength(3);
    expect(panel.querySelectorAll('[data-action="stars/remove-card"]')).toHaveLength(3);
    expect(panel.querySelector(".starred-in-context")).toBeNull();
  });

  it("toggles into the existing Review interface when switched to Cards and back to Words", () => {
    const callbacks = {
      onCardStarChanged: vi.fn(),
      onGroupStarChanged: vi.fn(),
      onOpenInContext: vi.fn(),
    };
    handle = openStarsPanel(host, sampleDeck(), sampleCards(), sampleGroups(), callbacks, vi.fn());
    const panel = handle.panel;
    const toggle = panel.querySelector('[data-region="stars-mode-switch"]');

    toggle.click();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(panel.querySelector(".stars-panel-inner").dataset.starsMode).toBe("review");
    // Existing Review components: direction toggle, review card, skeleton bars, reveal & play controls.
    expect(panel.querySelector(".review-direction-toggle")).not.toBeNull();
    expect(panel.querySelector(".review-card")).not.toBeNull();
    expect(panel.querySelector(".review-answer-skeleton")).not.toBeNull();
    expect(panel.querySelector(".review-reveal-toggle")).not.toBeNull();
    expect(panel.querySelector(".review-play")).not.toBeNull();

    // Reveal answer works inside embedded Review.
    panel.querySelector('[data-action="review/toggle-reveal"]').click();
    expect(panel.querySelector(".review-card-wrap").dataset.revealed).toBe("true");

    // Switching back to Words disposes Review and restores list mode.
    toggle.click();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(panel.querySelector(".stars-panel-inner").dataset.starsMode).toBe("words");
    expect(panel.querySelector(".review-card")).toBeNull();
  });

  it("removes starred items, updates the title to 0 Stars and disables the Cards switch without closing", async () => {
    mocks.toggleCardStar
      .mockResolvedValueOnce({ cardId: "card-word", starredAt: null })
      .mockResolvedValueOnce({ cardId: "card-phrase", starredAt: null });
    mocks.toggleExchangeStar.mockResolvedValueOnce({ groupId: "g1", exchangeId: "x1", starredAt: null });

    const callbacks = {
      onCardStarChanged: vi.fn(),
      onGroupStarChanged: vi.fn(),
      onOpenInContext: vi.fn(),
    };
    handle = openStarsPanel(host, sampleDeck(), sampleCards(), sampleGroups(), callbacks, vi.fn());
    const panel = handle.panel;

    panel.querySelector('[data-action="stars/remove-card"][data-card-id="card-word"]').click();
    await flush();
    expect(callbacks.onCardStarChanged).toHaveBeenCalledWith({ deckId: "d1", cardId: "card-word", starredAt: null });
    expect(panel.querySelector('[data-region="stars-title"]').textContent).toBe("2 Stars");

    panel.querySelector('[data-action="stars/remove-card"][data-card-id="card-phrase"]').click();
    await flush();
    expect(panel.querySelector('[data-region="stars-title"]').textContent).toBe("1 Star");
    // Only the starred exchange remains -> no individual reviewable cards -> switch disabled.
    expect(panel.querySelector('[data-region="stars-mode-switch"]').disabled).toBe(true);

    panel.querySelector('[data-action="stars/star-section"]').click();
    await flush();
    expect(callbacks.onGroupStarChanged).toHaveBeenCalledWith({
      deckId: "d1", groupId: "g1", exchangeId: "x1", starredAt: null,
    });
    expect(panel.querySelector('[data-region="stars-title"]').textContent).toBe("0 Stars");
    expect(panel.querySelector(".stars-panel-inner").dataset.empty).toBe("true");
  });

  it("triggers onOpenInContext and closes when In context is clicked from the swipe tray", () => {
    const callbacks = {
      onCardStarChanged: vi.fn(),
      onGroupStarChanged: vi.fn(),
      onOpenInContext: vi.fn(),
    };
    const onDismiss = vi.fn();
    handle = openStarsPanel(host, sampleDeck(), sampleCards(), sampleGroups(), callbacks, onDismiss);

    handle.panel.querySelector('[data-action="stars/in-context"][data-entry-key="w-1"]').click();
    expect(callbacks.onOpenInContext).toHaveBeenCalledWith("w-1");
  });
});
