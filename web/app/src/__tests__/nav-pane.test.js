// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { dbState } = vi.hoisted(() => ({
  dbState: { allDecks: [], cardsByDeck: {}, cardsByLang: {}, starredByLang: {} },
}));
vi.mock("../js/db", () => ({
  getCards: vi.fn(async (deckId) => dbState.cardsByDeck[deckId] ?? []),
  getCardsByLang: vi.fn(async (lang) => dbState.cardsByLang[lang] ?? []),
  getStarredByLang: vi.fn(async (lang) => dbState.starredByLang[lang] ?? { entries: [], groups: [], starredCount: 0 }),
  getLangs: vi.fn(async () => Object.keys(dbState.cardsByLang)),
  getDecks: vi.fn(async (lang) => lang ? dbState.allDecks.filter((d) => d.lang === lang) : [...dbState.allDecks]),
  updateDeckAccessTime: vi.fn(async () => {}),
}));

import navPane, { loadLangBrowse, resetNavBackgroundCache } from "../panes/nav-pane";
import { getDecks, updateDeckAccessTime } from "../js/db";
import { createUIState, createHost } from "../js/uiState";
import { createDelegate } from "../js/delegate";

let cleanups;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const deck = (id, name, lang, createdAt = "2026-01-01T00:00:00.000Z") => ({ id, name, lang, createdAt });

function mountPane({ asApp = false } = {}) {
  const ui = createUIState({ nav: navPane.initialState, shell: { exposed: "foreground" } });
  ui.registerTransitions(navPane.transitions);
  ui.registerTransitions({
    "shell/close": () => ({ exposed: "foreground" }),
    "shell/open": () => ({ exposed: "background" }),
    "action/open": (s) => s,
    "content/select-deck": (s) => s,
    "content/browse": (s) => s,
  });
  const wrapper = document.createElement("div");
  wrapper.innerHTML = navPane.render(navPane.initialState);
  document.body.appendChild(wrapper);
  const bindEl = asApp ? wrapper.querySelector("#nav-pane") : wrapper;
  const delegate = createDelegate(bindEl);
  const host = createHost({ ui, delegate, stageEl: document.createElement("div") });
  const cleanup = navPane.bindEvents(bindEl, host);
  cleanups.push(cleanup);
  const transition = vi.spyOn(ui, "transition");
  return { ui, rootEl: wrapper, cleanup, transition };
}

beforeEach(() => {
  document.body.innerHTML = "";
  dbState.allDecks = [];
  dbState.cardsByDeck = {};
  dbState.cardsByLang = {};
  dbState.starredByLang = {};
  cleanups = [];
  resetNavBackgroundCache();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanups.forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("navigation welcome", () => {
  it("offers one create button that opens creation without a situation", async () => {
    const { rootEl, transition } = mountPane();
    await flush();
    expect(rootEl.querySelector("#nav-pane").dataset.state).toBe("empty");
    expect(rootEl.querySelectorAll('[data-action="nav/open-deck"],[data-action="nav/browse-lang"]')).toHaveLength(0);
    const create = rootEl.querySelector(".nav-welcome [data-action='nav/open-new-phrasebook']");
    expect(create.textContent).toBe("Create phrasebook");
    create.click();
    expect(transition).toHaveBeenCalledWith("action/open", { kind: "creation", payload: {} });
  });
});

describe("navigation phrasebook library", () => {
  it("retains every book in recency order, including books beyond the previous three-book limit", async () => {
    dbState.allDecks = Array.from({ length: 9 }, (_, index) => deck(`d${index}`, `Book ${index}`, "ja", `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`));
    dbState.allDecks[0].lastAccessedAt = "2026-02-01T00:00:00.000Z";
    const { rootEl, transition } = mountPane({ asApp: true });
    await flush();
    const books = [...rootEl.querySelectorAll('[data-action="nav/open-deck"]')];
    expect(books.map((book) => book.dataset.deckId)).toEqual(["d0", "d8", "d7", "d6", "d5", "d4", "d3", "d2", "d1"]);
    expect(rootEl.querySelector("#nav-pane").dataset.state).toBe("populated");
    books.at(-1).click();
    await flush();
    expect(updateDeckAccessTime).toHaveBeenCalledWith("d1");
    expect(transition).toHaveBeenCalledWith("content/select-deck", { id: "d1" });
    expect(transition).toHaveBeenCalledWith("shell/close");
  });

  it("shows title and language on phrasebook cards while counting distinct saved cards for browse views", async () => {
    dbState.allDecks = [deck("d1", "Osaka dinner", "ja")];
    dbState.cardsByDeck.d1 = [{ cardId: "a" }, { cardId: "a" }, { cardId: "b" }];
    const { rootEl } = mountPane();
    await flush();
    const book = rootEl.querySelector('[data-action="nav/open-deck"]');
    expect(book.querySelector("strong").textContent).toBe("Osaka dinner");
    expect(book.textContent).toContain("Japanese");
    expect(book.textContent).not.toContain("saved cards");
    const browse = await loadLangBrowse("ja");
    const panel = document.createElement("div");
    panel.innerHTML = browse.groupsHtml;
    expect(panel.textContent).toContain("2 saved cards");
  });

  it("uses only each book's ready art and falls back when an image fails", async () => {
    const image = "data:image/png;base64,aGVsbG8=";
    dbState.allDecks = [
      { ...deck("a", "Ready", "es"), illustration: { state: "ready", image: { dataUrl: image } } },
      { ...deck("b", "Pending", "ja"), illustration: { state: "pending" } },
      { ...deck("c", "Failed", "ja"), illustration: { state: "failed" } },
      deck("d", "No art", "ja"),
    ];
    const { rootEl } = mountPane();
    await flush();
    const art = rootEl.querySelector(".nav-book-art");
    expect(rootEl.querySelectorAll(".nav-book-art")).toHaveLength(1);
    expect(art.getAttribute("src")).toBe(image);
    art.dispatchEvent(new Event("error"));
    expect(art.dataset.failed).toBe("true");
  });

  it("refreshes saved art on reveal without losing scroll position or access to creation", async () => {
    dbState.allDecks = [deck("d1", "Osaka dinner", "ja")];
    const { rootEl, ui, transition } = mountPane();
    await flush();
    const list = rootEl.querySelector(".nav-book-list");
    const scroller = rootEl.querySelector('[data-region="nav-list"]');
    scroller.scrollTop = 150;
    const image = "data:image/png;base64,aGVsbG8=";
    dbState.allDecks[0].illustration = { state: "ready", image: { dataUrl: image } };
    ui.transition("shell/open");
    await flush();
    expect(rootEl.querySelector(".nav-book-list")).toBe(list);
    expect(scroller.scrollTop).toBe(150);
    expect(list.querySelector(".nav-book-art").getAttribute("src")).toBe(image);
    rootEl.querySelector('.nav-library-actions [data-action="nav/open-new-phrasebook"]').click();
    expect(transition).toHaveBeenCalledWith("action/open", { kind: "creation", payload: {} });
  });

  it("switches between Phrasebooks and Languages tabs via click and keyboard and drives 0.5x parallax scroll", async () => {
    dbState.allDecks = [deck("d1", "Osaka dinner", "ja")];
    const { rootEl } = mountPane();
    await flush();
    const pane = rootEl.querySelector("#nav-pane");
    const booksTab = rootEl.querySelector('#nav-tab-phrasebooks');
    const langsTab = rootEl.querySelector('#nav-tab-languages');
    expect(pane.dataset.navTab).toBe("phrasebooks");
    expect(booksTab.getAttribute("aria-selected")).toBe("true");
    expect(langsTab.getAttribute("aria-selected")).toBe("false");

    langsTab.click();
    expect(pane.dataset.navTab).toBe("languages");
    expect(langsTab.getAttribute("aria-selected")).toBe("true");
    expect(booksTab.getAttribute("aria-selected")).toBe("false");

    langsTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(pane.dataset.navTab).toBe("phrasebooks");
    booksTab.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(pane.dataset.navTab).toBe("languages");
    langsTab.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(pane.dataset.navTab).toBe("phrasebooks");

    const scroller = rootEl.querySelector('[data-region="nav-list"]');
    const leadArt = rootEl.querySelector(".nav-lead-art");
    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(leadArt.style.transform).toBe("translate3d(0, 50.0px, 0)");
  });
});

describe("navigation languages", () => {
  it("lists languages with real phrasebook totals and opens their browse views", async () => {
    dbState.allDecks = [deck("d1", "Osaka dinner", "ja"), deck("d2", "Izakaya", "ja"), deck("d3", "Oaxaca", "es")];
    const { rootEl, transition } = mountPane();
    await flush();
    const languages = [...rootEl.querySelectorAll('[data-action="nav/browse-lang"]')];
    expect(languages.map((button) => button.dataset.lang)).toEqual(["es", "ja"]);
    expect(languages[0].textContent).toContain("1 phrasebook");
    expect(languages[1].textContent).toContain("2 phrasebooks");
    languages[1].click();
    await flush();
    const browse = transition.mock.calls.find(([verb]) => verb === "content/browse")[1];
    const panel = document.createElement("div");
    panel.innerHTML = browse.groupsHtml;
    expect([...panel.querySelectorAll('[data-action="content/browse-select"]')].map((button) => button.dataset.deckId)).toEqual(["lang:ja", "d2", "d1"]);
    expect(panel.querySelector('[data-deck-id="lang:ja"]').textContent).toContain("Starred cards");
  });

  it("shows Starred cards count in language browse and defaults to Languages tab when only orphaned cards exist", async () => {
    dbState.cardsByLang = { ja: [{ cardId: "orphan" }] };
    dbState.starredByLang = { ja: { entries: [], groups: [], starredCount: 3 } };
    const { rootEl } = mountPane();
    await flush();
    const pane = rootEl.querySelector("#nav-pane");
    expect(rootEl.querySelector('[data-action="nav/browse-lang"]').dataset.lang).toBe("ja");
    expect(pane.dataset.state).toBe("populated");
    expect(pane.dataset.navTab).toBe("languages");
    const browse = await loadLangBrowse("ja");
    const panel = document.createElement("div");
    panel.innerHTML = browse.groupsHtml;
    const row = panel.querySelector('[data-action="content/browse-select"]');
    expect(row.dataset.deckId).toBe("lang:ja");
    expect(row.textContent).toContain("Starred cards");
    expect(row.textContent).toContain("3 starred cards");
  });
});

describe("navigation errors and lifecycle", () => {
  it("exposes load failures and a working retry", async () => {
    getDecks.mockRejectedValueOnce(new Error("Storage unavailable"));
    const { rootEl } = mountPane();
    await flush();
    expect(rootEl.querySelector('[role="alert"]').textContent).toBe("Storage unavailable");
    expect(rootEl.querySelector("#nav-pane").dataset.error).toBe("true");
    dbState.allDecks = [deck("d1", "Osaka dinner", "ja")];
    rootEl.querySelector('[data-action="nav/retry"]').click();
    await flush();
    expect(rootEl.querySelector("#nav-pane").dataset.error).toBe("false");
    expect(rootEl.querySelector('[data-action="nav/open-deck"]').dataset.deckId).toBe("d1");
  });

  it("unregisters delegated actions when disposed", async () => {
    const { rootEl, cleanup, transition } = mountPane();
    await flush();
    cleanup();
    transition.mockClear();
    rootEl.querySelector(".nav-create").click();
    expect(transition).not.toHaveBeenCalled();
  });

  it("renders hostile persisted names and IDs literally", async () => {
    const name = '<img src=x onerror="window.__injected=true">';
    const id = 'deck" onmouseover="window.__injected=true';
    dbState.allDecks = [deck(id, name, "ja")];
    const { rootEl } = mountPane();
    await flush();
    const book = rootEl.querySelector('[data-action="nav/open-deck"]');
    expect(book.querySelector("strong").textContent).toBe(name);
    expect(book.querySelector("img")).toBeNull();
    expect(book.dataset.deckId).toBe(id);
    expect(book.hasAttribute("onmouseover")).toBe(false);
  });
});

describe("navigation background loading", () => {
  function installFakeImage({ cached = false } = {}) {
    const instances = [];
    class FakeImage {
      constructor() {
        this._src = "";
        this.complete = false;
        this.naturalWidth = 0;
        this.onload = null;
        this.onerror = null;
        this._resolveDecode = null;
        this.decode = vi.fn(() => new Promise((resolve) => {
          this._resolveDecode = resolve;
        }));
        instances.push(this);
      }
      get src() {
        return this._src;
      }
      set src(value) {
        this._src = value;
        if (cached) {
          this.complete = true;
          this.naturalWidth = 842;
        }
      }
    }
    vi.stubGlobal("Image", FakeImage);
    return instances;
  }

  it("hides the background until the image finishes loading and decoding", async () => {
    const images = installFakeImage();
    const { rootEl } = mountPane();
    const pane = rootEl.querySelector("#nav-pane");
    expect(pane.dataset.bgLoaded).toBe("false");
    expect(images).toHaveLength(1);
    expect(images[0].src).toBe("/textbook/home-background.png");

    images[0].onload();
    await flush();
    expect(images[0].decode).toHaveBeenCalledTimes(1);
    expect(pane.dataset.bgLoaded).toBe("false");

    images[0]._resolveDecode();
    await flush();
    expect(pane.dataset.bgLoaded).toBe("true");
  });

  it("stays immediately visible once decoded or already browser-cached", async () => {
    const images = installFakeImage();
    const first = mountPane();
    images[0].onload();
    images[0]._resolveDecode();
    await flush();
    expect(first.rootEl.querySelector("#nav-pane").dataset.bgLoaded).toBe("true");

    const second = mountPane();
    expect(second.rootEl.querySelector("#nav-pane").dataset.bgLoaded).toBe("true");
    expect(images).toHaveLength(1);

    resetNavBackgroundCache();
    const cachedImages = installFakeImage({ cached: true });
    const third = mountPane();
    expect(third.rootEl.querySelector("#nav-pane").dataset.bgLoaded).toBe("true");
    expect(cachedImages).toHaveLength(1);
  });

  it("shares the preloaded home background across empty and populated states without refetching", async () => {
    const images = installFakeImage();
    dbState.allDecks = [deck("d1", "Osaka dinner", "ja")];
    const { rootEl } = mountPane();
    const pane = rootEl.querySelector("#nav-pane");
    expect(images).toHaveLength(1);
    expect(images[0].src).toBe("/textbook/home-background.png");
    images[0].onload();

    await flush();
    expect(pane.dataset.state).toBe("populated");
    expect(pane.dataset.bgLoaded).toBe("false");
    expect(images).toHaveLength(1);

    images[0]._resolveDecode();
    await flush();
    expect(pane.dataset.bgLoaded).toBe("true");
  });

  it("reveals the paper layer on load error without caching the failed URL", async () => {
    const images = installFakeImage();
    const first = mountPane();
    images[0].onerror();
    expect(first.rootEl.querySelector("#nav-pane").dataset.bgLoaded).toBe("true");

    const second = mountPane();
    expect(second.rootEl.querySelector("#nav-pane").dataset.bgLoaded).toBe("false");
    expect(images).toHaveLength(2);
  });
});

function dispatchTouch(target, type, x, y) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = [{ clientX: x, clientY: y }];
  touches.item = (index) => touches[index];
  Object.assign(event, { touches, changedTouches: touches });
  target.dispatchEvent(event);
  return event;
}

describe("navigation inline bubble and empty-state parallax overscroll", () => {
  it("inlines the home speech bubble SVG with unique IDs inside .nav-title", async () => {
    const { rootEl } = mountPane();
    await flush();
    const bubble = rootEl.querySelector(".nav-title > svg.nav-title-bubble");
    expect(bubble).not.toBeNull();
    expect(bubble.getAttribute("viewBox")).toBe("0 0 397.389 247.611");
    expect(bubble.getAttribute("aria-hidden")).toBe("true");
    expect(bubble.getAttribute("focusable")).toBe("false");
    expect(bubble.querySelector("#nav-bubble-shadow")).not.toBeNull();
    expect(bubble.querySelector("#nav-bubble-fill")).not.toBeNull();
    expect(bubble.querySelector("#nav-bubble-clip")).not.toBeNull();
    expect(bubble.querySelector("#nav-bubble-shape")).not.toBeNull();
  });

  function translateYOf(el) {
    const match = /translate3d\([^,]+,\s*([-\d.]+)px,\s*0\)/.exec(el.style.transform);
    return match ? parseFloat(match[1]) : NaN;
  }

  it("tracks vertical touch drag with 1x foreground / 0.5x background rubber-band and snaps back on release", async () => {
    const { rootEl } = mountPane();
    await flush();
    const pane = rootEl.querySelector("#nav-pane");
    const paperLayer = pane.querySelector(".nav-paper-layer");
    const title = pane.querySelector(".nav-title");
    const welcome = pane.querySelector(".nav-welcome");

    dispatchTouch(pane, "touchstart", 120, 200);
    const move = dispatchTouch(pane, "touchmove", 120, 380); // raw dy = +180
    expect(move.defaultPrevented).toBe(true);
    expect(pane.dataset.dragging).toBe("");

    const fg = translateYOf(welcome);
    const bg = translateYOf(paperLayer);
    const expectedFg = (180 * 0.9 * 120) / (120 + 180 * 0.9);
    expect(fg).toBeCloseTo(expectedFg, 1);
    expect(translateYOf(title)).toBeCloseTo(fg, 1);
    expect(bg).toBeCloseTo(fg * 0.5, 1);

    dispatchTouch(pane, "touchend", 120, 380);
    expect(pane.dataset.dragging).toBeUndefined();
    expect(paperLayer.style.transform).toBe("");
    expect(title.style.transform).toBe("");
    expect(welcome.style.transform).toBe("");
  });

  it("snaps back cleanly on touchcancel and ignores horizontal swipes", async () => {
    const { rootEl } = mountPane();
    await flush();
    const pane = rootEl.querySelector("#nav-pane");
    const paperLayer = pane.querySelector(".nav-paper-layer");
    const welcome = pane.querySelector(".nav-welcome");

    dispatchTouch(pane, "touchstart", 120, 200);
    const horizontal = dispatchTouch(pane, "touchmove", 240, 210);
    expect(horizontal.defaultPrevented).toBe(false);
    expect(pane.dataset.dragging).toBeUndefined();
    expect(welcome.style.transform).toBe("");
    dispatchTouch(pane, "touchend", 240, 210);

    dispatchTouch(pane, "touchstart", 120, 300);
    dispatchTouch(pane, "touchmove", 120, 120); // raw dy = -180
    expect(pane.dataset.dragging).toBe("");
    expect(translateYOf(welcome)).toBeLessThan(0);
    expect(translateYOf(paperLayer)).toBeCloseTo(translateYOf(welcome) * 0.5, 1);

    dispatchTouch(pane, "touchcancel", 120, 120);
    expect(pane.dataset.dragging).toBeUndefined();
    expect(paperLayer.style.transform).toBe("");
    expect(welcome.style.transform).toBe("");
  });

  it("handles desktop wheel overscroll and snaps back after inactivity", async () => {
    vi.useFakeTimers();
    try {
      const { rootEl } = mountPane();
      await vi.advanceTimersByTimeAsync(0);
      const pane = rootEl.querySelector("#nav-pane");
      const paperLayer = pane.querySelector(".nav-paper-layer");
      const welcome = pane.querySelector(".nav-welcome");

      const wheel = new WheelEvent("wheel", { deltaY: -160, deltaX: 0, bubbles: true, cancelable: true });
      pane.dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(true);
      expect(pane.dataset.dragging).toBe("");
      const fg = translateYOf(welcome);
      const bg = translateYOf(paperLayer);
      expect(fg).toBeGreaterThan(0);
      expect(bg).toBeCloseTo(fg * 0.5, 1);

      await vi.advanceTimersByTimeAsync(200);
      expect(pane.dataset.dragging).toBeUndefined();
      expect(paperLayer.style.transform).toBe("");
      expect(welcome.style.transform).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays inactive in populated state, under reduced motion, and after dispose", async () => {
    dbState.allDecks = [deck("d1", "Osaka dinner", "ja")];
    const populated = mountPane();
    await flush();
    const popPane = populated.rootEl.querySelector("#nav-pane");
    dispatchTouch(popPane, "touchstart", 100, 100);
    const popMove = dispatchTouch(popPane, "touchmove", 100, 260);
    expect(popMove.defaultPrevented).toBe(false);
    expect(popPane.querySelector(".nav-welcome").style.transform).toBe("");
    dispatchTouch(popPane, "touchend", 100, 260);

    dbState.allDecks = [];
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    const reduced = mountPane();
    await flush();
    const redPane = reduced.rootEl.querySelector("#nav-pane");
    dispatchTouch(redPane, "touchstart", 100, 100);
    const redMove = dispatchTouch(redPane, "touchmove", 100, 260);
    expect(redMove.defaultPrevented).toBe(false);
    expect(redPane.querySelector(".nav-welcome").style.transform).toBe("");
    dispatchTouch(redPane, "touchend", 100, 260);

    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
    const disposed = mountPane();
    await flush();
    const dispPane = disposed.rootEl.querySelector("#nav-pane");
    disposed.cleanup();
    dispatchTouch(dispPane, "touchstart", 100, 100);
    const dispMove = dispatchTouch(dispPane, "touchmove", 100, 260);
    expect(dispMove.defaultPrevented).toBe(false);
    expect(dispPane.querySelector(".nav-welcome").style.transform).toBe("");
  });
});
