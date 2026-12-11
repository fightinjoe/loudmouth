// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../js/db", () => ({
  updateDeckName: vi.fn(),
  updateDeckOrder: vi.fn(),
  updateDeckReadingDisplay: vi.fn(),
  deleteDeck: vi.fn(),
  commitPhrasebook: vi.fn(),
  setDeckIllustration: vi.fn(),
}));

vi.mock("../js/breakdown-cache", () => ({
  breakdownCache: { deleteDeck: vi.fn(async () => undefined) },
}));

import actionPane from "../panes/action-pane";
import { deleteDeck } from "../js/db";
import { breakdownCache } from "../js/breakdown-cache";
import { createDelegate } from "../js/delegate";
import { createHost, createUIState } from "../js/uiState";
import { openBottomSheet } from "../components/bottom-sheet";
import { openJsonPanel } from "../components/json-panel";

function dispatchTouch(target, type, x, y) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = [{ clientX: x, clientY: y }];
  touches.item = (index) => touches[index];
  Object.assign(event, { touches, changedTouches: touches });
  target.dispatchEvent(event);
  return event;
}

function swipe(target, startX, startY, endX, endY, { cancel = false } = {}) {
  dispatchTouch(target, "touchstart", startX, startY);
  const move = dispatchTouch(target, "touchmove", endX, endY);
  dispatchTouch(target, cancel ? "touchcancel" : "touchend", endX, endY);
  return move;
}

const cleanups = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()();
  vi.useRealTimers();
});
function mountPane() {
  const ui = createUIState({
    action: actionPane.initialState,
    content: { deck: null, cards: [], deckId: null },
    shell: { exposed: "foreground" },
  });
  ui.registerTransitions(actionPane.transitions);
  ui.registerTransitions({
    "shell/close": () => ({ exposed: "foreground" }),
    "shell/open": () => ({ exposed: "background" }),
    "nav/reload": (slice) => slice,
    "content/select-deck": (slice, { id }) => ({ ...slice, deckId: id }),
    "content/loaded": (slice, payload) => ({
      ...slice,
      deck: payload.deck,
      cards: payload.cards,
    }),
    "content/reload-deck": (slice) => slice,
  });

  const rootEl = document.createElement("div");
  rootEl.innerHTML = actionPane.render();
  document.body.appendChild(rootEl);

  const stageEl = document.createElement("div");
  const delegate = createDelegate(rootEl);
  const host = createHost({ ui, delegate, stageEl });
  const dispose = actionPane.bindEvents(rootEl, host);
  cleanups.push(() => {
    dispose();
    delegate.dispose();
    rootEl.remove();
  });
  return { ui, rootEl, dispose, stageEl };
}

const deck = {
  id: "d1",
  name: "Directions",
  lang: "ja",
  createdAt: "2026-01-01T00:00:00.000Z",
  mode: "study",
  order: "default",
  readingDisplay: "reading",
};

describe("bottom-sheet dismissal", () => {
  it("cannot reopen or retain a sheet closed before its first animation frame", () => {
    const frames = [];
    vi.stubGlobal("requestAnimationFrame",callback=>{frames.push(callback);return frames.length;});
    const root = document.createElement("div");
    let dismissed = 0;
    try {
      const sheet = openBottomSheet(root,{kind:"creation",bodyHTML:"<button>Continue</button>",onClose:()=>dismissed++});
      sheet.close();
      while (frames.length) frames.shift()(0);
      expect(root.children).toHaveLength(0);
      expect(dismissed).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("removes an inactive closing sheet even when no transition event arrives", async () => {
    vi.useFakeTimers();
    const root = document.createElement("div");
    let dismissed = 0;
    try {
      const sheet = openBottomSheet(root,{kind:"review",bodyHTML:"<button>Reveal</button>",onClose:()=>dismissed++});
      sheet.panel.classList.add("bottom-sheet--visible");
      sheet.close();
      expect(sheet.panel.inert).toBe(true);
      await vi.advanceTimersByTimeAsync(400);
      sheet.close();
      expect(root.children).toHaveLength(0);
      expect(dismissed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("dismisses a bottom sheet when swiped down from its body at scroll top", () => {
    const root = document.createElement("div");
    const onClose = vi.fn();
    const sheet = openBottomSheet(root, {
      kind: "settings",
      bodyHTML: '<div class="sheet-scroll"><p class="sheet-body">Settings row</p></div>',
      onClose,
    });
    const body = sheet.panel.querySelector(".sheet-body");
    const move = swipe(body, 100, 80, 100, 190);
    expect(move.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
  });

  it("does not dismiss when a scrollable ancestor is scrolled down", () => {
    const root = document.createElement("div");
    const onClose = vi.fn();
    const sheet = openBottomSheet(root, {
      kind: "creation",
      bodyHTML: '<div class="sheet-scroll"><p class="sheet-body">Scrolled body</p></div>',
      onClose,
    });
    const scroller = sheet.panel.querySelector(".sheet-scroll");
    const body = sheet.panel.querySelector(".sheet-body");
    scroller.scrollTop = 40;
    const move = swipe(body, 100, 80, 100, 220);
    expect(move.defaultPrevented).toBe(false);
    expect(sheet.panel.dataset.dragging).toBeUndefined();
    expect(sheet.panel.style.transform).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    expect(root.children).toHaveLength(2);
    sheet.dispose();
  });

  it("ignores horizontal and upward swipes so card swipes and scrolling are unaffected", () => {
    const root = document.createElement("div");
    const onClose = vi.fn();
    const sheet = openBottomSheet(root, {
      kind: "review",
      bodyHTML: '<div class="review-card-wrap"><div class="review-card">Prompt</div></div>',
      onClose,
    });
    const card = sheet.panel.querySelector(".review-card");

    const horizontalMove = swipe(card, 100, 100, 220, 108);
    expect(horizontalMove.defaultPrevented).toBe(false);
    expect(sheet.panel.dataset.dragging).toBeUndefined();
    expect(sheet.panel.style.transform).toBe("");
    expect(onClose).not.toHaveBeenCalled();

    const upwardMove = swipe(card, 100, 200, 100, 80);
    expect(upwardMove.defaultPrevented).toBe(false);
    expect(sheet.panel.dataset.dragging).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();

    sheet.dispose();
  });

  it("snaps back on short downward drags and touchcancel without dismissing", () => {
    const root = document.createElement("div");
    const onClose = vi.fn();
    const sheet = openBottomSheet(root, {
      kind: "settings",
      bodyHTML: '<div class="sheet-body">Body</div>',
      onClose,
    });
    const body = sheet.panel.querySelector(".sheet-body");

    swipe(body, 100, 100, 100, 140);
    expect(sheet.panel.dataset.dragging).toBeUndefined();
    expect(sheet.panel.style.transform).toBe("");
    expect(onClose).not.toHaveBeenCalled();

    swipe(body, 100, 100, 100, 220, { cancel: true });
    expect(sheet.panel.dataset.dragging).toBeUndefined();
    expect(sheet.panel.style.transform).toBe("");
    expect(onClose).not.toHaveBeenCalled();

    sheet.dispose();
  });

  it("dismisses the JSON action pane by swiping down unless its textarea is scrolled", () => {
    const root = document.createElement("div");
    const onDismiss = vi.fn();
    openJsonPanel(root, "Export", '{"cards":[]}', onDismiss);
    const textarea = root.querySelector(".json-pane-textarea");

    textarea.scrollTop = 24;
    swipe(textarea, 100, 80, 100, 200);
    expect(onDismiss).not.toHaveBeenCalled();

    textarea.scrollTop = 0;
    const move = swipe(textarea, 100, 80, 100, 200);
    expect(move.defaultPrevented).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
  });
});

describe("phrasebook deletion", () => {
  it("removes the phrasebook's cached breakdowns after the phrasebook", async () => {
    vi.stubGlobal("confirm", () => true);
    try {
      const order = [];
      deleteDeck.mockImplementation(async () => { order.push("deck"); });
      breakdownCache.deleteDeck.mockImplementation(async () => { order.push("cache"); });
      const { ui, rootEl } = mountPane();
      ui.transition("action/open", { kind: "settings", payload: { deck, cards: [] } });
      rootEl.querySelector("#ds-delete-row").click();
      await vi.waitFor(() => expect(ui.get("content").deckId).toBeNull());
      expect(deleteDeck).toHaveBeenCalledWith("d1");
      expect(breakdownCache.deleteDeck).toHaveBeenCalledWith("d1");
      expect(order).toEqual(["deck", "cache"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("action owner disposal", () => {
  it("disposes active and still-closing sheets without closing a newer action", async () => {
    vi.useFakeTimers();
    const { ui, rootEl, dispose, stageEl } = mountPane();
    ui.transition("action/open", { kind: "settings", payload: { deck, cards: [] } });
    rootEl.querySelector(".bottom-sheet").classList.add("bottom-sheet--visible");
    ui.transition("action/open", { kind: "json", payload: { title: "Export", jsonString: "{}" } });
    expect(rootEl.querySelector(".bottom-sheet")).not.toBeNull();
    const action = ui.get("action");
    dispose();
    dispose();
    expect([...rootEl.children]).toEqual([rootEl.querySelector("#action-layer")]);
    await vi.advanceTimersByTimeAsync(500);
    expect(ui.get("action")).toBe(action);
    expect(stageEl.dataset.actionState).toBe("closed");
  });

  it("lets an old animated dismissal finish without dismissing its replacement", async () => {
    vi.useFakeTimers();
    const { ui, rootEl } = mountPane();
    ui.transition("action/open", { kind: "settings", payload: { deck, cards: [] } });
    rootEl.querySelector(".bottom-sheet").classList.add("bottom-sheet--visible");
    ui.transition("action/open", { kind: "json", payload: { title: "Export", jsonString: "{}" } });
    const action = ui.get("action");
    await vi.advanceTimersByTimeAsync(500);
    expect(ui.get("action")).toBe(action);
    expect(rootEl.querySelector(".bottom-sheet")).toBeNull();
  });
});

describe("bottom-sheet visualViewport keyboard overlay", () => {
  function createFakeVisualViewport(initial = { height: 844, offsetTop: 0 }) {
    const target = new EventTarget();
    const vv = {
      height: initial.height,
      offsetTop: initial.offsetTop,
      addEventListener: vi.fn((type, listener) => target.addEventListener(type, listener)),
      removeEventListener: vi.fn((type, listener) => target.removeEventListener(type, listener)),
      dispatch(type) {
        target.dispatchEvent(new Event(type));
      },
    };
    return vv;
  }

  it("pins full-height sheets to the visual viewport top and sets --keyboard-inset while keyboard is open", () => {
    const vv = createFakeVisualViewport({ height: 844, offsetTop: 0 });
    const origInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const origScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    const origVisualViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
    const scrollToSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });

    const root = document.createElement("div");
    try {
      const sheet = openBottomSheet(root, {
        kind: "creation",
        size: "full",
        bodyHTML: '<div class="creation-panel-inner"><textarea></textarea></div>',
      });
      expect(sheet.panel.style.top).toBe("");
      expect(sheet.panel.style.getPropertyValue("--keyboard-inset")).toBe("");

      // Simulate iOS keyboard opening and panning the visual viewport.
      Object.defineProperty(window, "scrollY", { configurable: true, value: 42 });
      vv.height = 510;
      vv.offsetTop = 24;
      vv.dispatch("resize");

      expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
      expect(sheet.panel.style.top).toBe("calc(24px + max(env(safe-area-inset-top, 0px), 44px))");
      expect(sheet.panel.style.getPropertyValue("--keyboard-inset")).toBe("310px");

      // Simulate keyboard closing.
      vv.height = 844;
      vv.offsetTop = 0;
      vv.dispatch("scroll");

      expect(sheet.panel.style.top).toBe("");
      expect(sheet.panel.style.getPropertyValue("--keyboard-inset")).toBe("");

      sheet.dispose();
      expect(vv.removeEventListener).toHaveBeenCalledWith("resize", expect.any(Function));
      expect(vv.removeEventListener).toHaveBeenCalledWith("scroll", expect.any(Function));
    } finally {
      scrollToSpy.mockRestore();
      if (origInnerHeight) Object.defineProperty(window, "innerHeight", origInnerHeight);
      if (origScrollY) Object.defineProperty(window, "scrollY", origScrollY);
      if (origVisualViewport) Object.defineProperty(window, "visualViewport", origVisualViewport);
      else delete window.visualViewport;
    }
  });

  it("does not subscribe to visualViewport for content-hugging sheets", () => {
    const vv = createFakeVisualViewport({ height: 500, offsetTop: 20 });
    const origInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const origVisualViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });

    const root = document.createElement("div");
    try {
      const sheet = openBottomSheet(root, {
        kind: "settings",
        size: "hug",
        bodyHTML: "<div>Settings</div>",
      });
      expect(vv.addEventListener).not.toHaveBeenCalled();
      expect(sheet.panel.style.top).toBe("");
      expect(sheet.panel.style.getPropertyValue("--keyboard-inset")).toBe("");
      sheet.dispose();
    } finally {
      if (origInnerHeight) Object.defineProperty(window, "innerHeight", origInnerHeight);
      if (origVisualViewport) Object.defineProperty(window, "visualViewport", origVisualViewport);
      else delete window.visualViewport;
    }
  });
});
