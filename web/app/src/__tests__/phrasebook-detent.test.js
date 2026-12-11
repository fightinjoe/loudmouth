// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DETENT_PX,
  POP_MS,
  REBOUND_MS,
  WHEEL_QUIET_MS,
  createPhrasebookDetent,
  rubberBand,
} from "../panes/phrasebook-detent";

function buildFixture() {
  const meat = document.createElement("div");
  meat.dataset.region = "content-body";
  meat.innerHTML = `
    <header class="phrasebook-titlebar" data-region="book-header">
      <div class="phrasebook-minibar"><span>Surf trip</span></div>
      <div class="phrasebook-controls"><button type="button" class="icon-button">Menu</button></div>
    </header>
    <div class="phrasebook-reader" data-region="textbook-reader" data-header-state="expanded">
      <div class="phrasebook-lead">
        <div class="phrasebook-art" data-region="deck-hero"></div>
        <div class="phrasebook-bubble-wrap"><h1>Surf trip</h1></div>
        <span class="phrasebook-language">Spanish</span>
      </div>
      <div class="phrasebook-sheet" data-region="phrasebook-sheet">
        <div class="book-tabs" data-region="deck-tabs"></div>
        <div class="book-pages" data-region="deck-pages"></div>
      </div>
    </div>
  `;
  document.body.appendChild(meat);
  const titlebar = meat.querySelector('[data-region="book-header"]');
  const lead = meat.querySelector(".phrasebook-lead");
  Object.defineProperty(titlebar, "offsetHeight", { value: 64, configurable: true });
  Object.defineProperty(lead, "offsetHeight", { value: 412, configurable: true });
  return {
    meat,
    reader: meat.querySelector('[data-region="textbook-reader"]'),
    sheet: meat.querySelector('[data-region="phrasebook-sheet"]'),
    pages: meat.querySelector('[data-region="deck-pages"]'),
    art: meat.querySelector(".phrasebook-art"),
    bubbleWrap: meat.querySelector(".phrasebook-bubble-wrap"),
    minibar: meat.querySelector(".phrasebook-minibar"),
  };
}

function dispatchTouch(target, type, x, y, id = 1) {
  const point = { identifier: id, target, clientX: x, clientY: y };
  const list = (items) => Object.assign(items, { item: (i) => items[i] ?? null });
  const active = type === "touchend" || type === "touchcancel" ? list([]) : list([point]);
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    touches: { value: active },
    targetTouches: { value: active },
    changedTouches: { value: list([point]) },
  });
  target.dispatchEvent(event);
  return event;
}

function dispatchWheel(target, deltaY, deltaX = 0) {
  const event = new WheelEvent("wheel", { deltaY, deltaX, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe("phrasebook-detent", () => {
  let dom;
  let detent;
  let editMode;
  let onStateSettled;
  let now;

  beforeEach(() => {
    vi.useFakeTimers();
    now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (cb) => setTimeout(() => { now += 16; cb(now); }, 16));
    vi.stubGlobal("cancelAnimationFrame", (id) => clearTimeout(id));
    editMode = false;
    onStateSettled = vi.fn();
    dom = buildFixture();
    detent = createPhrasebookDetent({
      meatEl: dom.meat,
      isEdit: () => editMode,
      onStateSettled,
    });
  });

  afterEach(() => {
    detent?.dispose();
    dom?.meat?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("resists immediately on a sub-threshold touch tug and rebounds cleanly to expanded", () => {
    dispatchTouch(dom.pages, "touchstart", 160, 500);
    now += 80;
    const move1 = dispatchTouch(dom.pages, "touchmove", 160, 470); // 30px up over 80ms (< 56px, slow drag)
    expect(move1.defaultPrevented).toBe(true);
    const expectedPull = rubberBand(30);
    expect(expectedPull).toBeLessThan(30);
    expect(dom.sheet.style.transform).toBe(`translate3d(0, -${expectedPull.toFixed(2)}px, 0)`);
    expect(dom.meat.classList.contains("phrasebook--collapsed")).toBe(false);

    dispatchTouch(dom.pages, "touchend", 160, 470);
    vi.advanceTimersByTime(REBOUND_MS + 40);
    expect(dom.reader.dataset.headerState).toBe("expanded");
    expect(dom.meat.classList.contains("phrasebook--collapsed")).toBe(false);
    expect(dom.sheet.style.transform).toBe("");
    expect(dom.pages.scrollTop).toBe(0);
  });

  it("pops mid-drag once resistance is overcome and absorbs remaining touch movement with zero card scroll", () => {
    dispatchTouch(dom.pages, "touchstart", 160, 520);
    dispatchTouch(dom.pages, "touchmove", 160, 490); // 30px (resisting)
    const breakMove = dispatchTouch(dom.pages, "touchmove", 160, 520 - DETENT_PX); // 56px -> breaks!
    expect(breakMove.defaultPrevented).toBe(true);
    expect(dom.reader.dataset.headerState).toBe("popping");

    // Finger keeps sliding 100px further before lifting -> must be absorbed!
    const followMove = dispatchTouch(dom.pages, "touchmove", 160, 360);
    expect(followMove.defaultPrevented).toBe(true);
    dispatchTouch(dom.pages, "touchend", 160, 360);

    vi.advanceTimersByTime(POP_MS + 40);
    expect(dom.reader.dataset.headerState).toBe("collapsed");
    expect(dom.meat.classList.contains("phrasebook--collapsed")).toBe(true);
    expect(dom.sheet.style.transform).toBe("translate3d(0, -348.00px, 0)");
    expect(dom.art.style.transform).toBe("translate3d(0, -174.00px, 0)");
    expect(dom.minibar.style.opacity).toBe("1");
    expect(dom.bubbleWrap.style.opacity).toBe("0");
    expect(dom.pages.scrollTop).toBe(0);
    expect(onStateSettled).toHaveBeenCalled();
  });

  it("does not intercept horizontal swipes (preserving row star-tray gestures) or edit mode", () => {
    dispatchTouch(dom.pages, "touchstart", 240, 500);
    const hMove = dispatchTouch(dom.pages, "touchmove", 180, 504); // 60px left, 4px down
    expect(hMove.defaultPrevented).toBe(false);
    expect(dom.sheet.style.transform).toBe("");
    dispatchTouch(dom.pages, "touchend", 180, 504);

    editMode = true;
    dispatchTouch(dom.pages, "touchstart", 160, 500);
    const editMove = dispatchTouch(dom.pages, "touchmove", 160, 400);
    expect(editMove.defaultPrevented).toBe(false);
    expect(dom.reader.dataset.headerState).toBe("expanded");
  });

  it("allows native card scrolling when collapsed and pops back to expanded on reverse detent at scrollTop 0", () => {
    detent.collapseInstant();
    expect(dom.reader.dataset.headerState).toBe("collapsed");

    // Dragging up in collapsed state -> native scroll (not prevented)
    dispatchTouch(dom.pages, "touchstart", 160, 500);
    const upMove = dispatchTouch(dom.pages, "touchmove", 160, 420);
    expect(upMove.defaultPrevented).toBe(false);
    dispatchTouch(dom.pages, "touchend", 160, 420);

    // Dragging down while scrolled deep in cards -> native scroll (not prevented)
    dom.pages.scrollTop = 200;
    dispatchTouch(dom.pages, "touchstart", 160, 300);
    const downDeep = dispatchTouch(dom.pages, "touchmove", 160, 420);
    expect(downDeep.defaultPrevented).toBe(false);
    dispatchTouch(dom.pages, "touchend", 160, 420);

    // Dragging down at scrollTop === 0 -> engages reverse detent and pops back to expanded
    dom.pages.scrollTop = 0;
    dispatchTouch(dom.pages, "touchstart", 160, 260);
    const downTop = dispatchTouch(dom.pages, "touchmove", 160, 260 + DETENT_PX);
    expect(downTop.defaultPrevented).toBe(true);
    dispatchTouch(dom.pages, "touchend", 160, 260 + DETENT_PX);

    vi.advanceTimersByTime(POP_MS + 40);
    expect(dom.reader.dataset.headerState).toBe("expanded");
    expect(dom.meat.classList.contains("phrasebook--collapsed")).toBe(false);
    expect(dom.pages.scrollTop).toBe(0);
  });

  it("cancels 100% of a decaying trackpad wheel inertia tail after popping, then allows a fresh swipe", () => {
    // Initial wheel swipe breaks detent immediately
    const ev1 = dispatchWheel(dom.pages, 34);
    const ev2 = dispatchWheel(dom.pages, 30);
    expect(ev1.defaultPrevented).toBe(true);
    expect(ev2.defaultPrevented).toBe(true);

    // Finish pop animation while 30 decaying inertia events stream in over 600ms
    let leaked = 0;
    for (let i = 0; i < 30; i++) {
      now += 20;
      vi.advanceTimersByTime(20);
      const dy = Math.max(1, Math.round(26 * Math.pow(0.9, i)));
      const tailEv = dispatchWheel(dom.pages, dy);
      if (!tailEv.defaultPrevented) {
        leaked += 1;
        dom.pages.scrollTop += dy;
      }
    }
    expect(leaked).toBe(0);
    expect(dom.reader.dataset.headerState).toBe("collapsed");
    expect(dom.pages.scrollTop).toBe(0);

    // After quiet gap (>= WHEEL_QUIET_MS), a fresh deliberate swipe scrolls cards natively
    now += WHEEL_QUIET_MS + 20;
    const freshEv = dispatchWheel(dom.pages, 48);
    expect(freshEv.defaultPrevented).toBe(false);
  });

  it("keeps the speech bubble visible when pulling down from expanded and releasing", () => {
    const bubbleSpy = vi.spyOn(dom.bubbleWrap, "animate");
    const minibarSpy = vi.spyOn(dom.minibar, "animate");

    dispatchTouch(dom.pages, "touchstart", 160, 320);
    now += 60;
    dispatchTouch(dom.pages, "touchmove", 160, 400); // 80px downward over-pull while expanded
    expect(dom.bubbleWrap.style.opacity).toBe("1");
    dispatchTouch(dom.pages, "touchend", 160, 400);

    expect(bubbleSpy).toHaveBeenCalledTimes(1);
    const bubbleKeyframes = bubbleSpy.mock.calls[0][0];
    expect(bubbleKeyframes.every((frame) => frame.opacity === 1)).toBe(true);
    expect(minibarSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(REBOUND_MS + 40);
    expect(dom.reader.dataset.headerState).toBe("expanded");
    expect(dom.bubbleWrap.style.opacity).toBe("1");
    expect(dom.minibar.style.opacity).toBe("0");
  });
});
