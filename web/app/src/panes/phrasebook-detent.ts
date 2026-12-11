/**
 * Phrasebook header detent-pop controller.
 *
 * Separates the collapsing artwork header (GPU-translated .phrasebook-sheet)
 * from the dedicated card scroller ([data-region="deck-pages"]):
 * - Pulling against the expanded or collapsed boundary applies immediate
 *   rubber-band resistance; releasing below the breakaway threshold rebounds.
 * - Crossing the threshold (or a brisk flick) pops mid-gesture straight into
 *   the opposite state and cancels all remaining touch movement and decaying
 *   trackpad wheel inertia so 0 px leaks into the card list.
 * - Once collapsed and settled, [data-region="deck-pages"] unlocks for native
 *   1:1 scrolling; flinging back up stops cleanly at scrollTop === 0.
 */

export type HeaderDetentState = "expanded" | "collapsed" | "popping" | "rebounding";

export interface PhrasebookDetentOptions {
  meatEl: HTMLElement;
  isEdit: () => boolean;
  onCardScroll?: () => void;
  onStateSettled?: () => void;
}

export interface PhrasebookDetentHandle {
  /** Clears cached DOM references after a full body render or viewport resize. */
  invalidate(): void;
  /** Resets to expanded (offset 0, cards scrollTop 0) and cancels any active motion. */
  reset(): void;
  /** Immediately collapses the header and unlocks card scrolling (e.g. In context, restore). */
  collapseInstant(): void;
  /** Immediately expands the header and resets card scrolling to 0. */
  expandInstant(): void;
  /** Restores saved collapsed state and card scrollTop. */
  restoreState(collapsed: boolean, cardScrollTop: number): void;
  /** Current settled or target collapsed flag. */
  isCollapsed(): boolean;
  /** Current card scroller scrollTop (0 when expanded). */
  getCardScrollTop(): number;
  /** Removes all listeners and cancels animations/timers. */
  dispose(): void;
}

/** Raw touch/wheel pull distance required to break through resistance. */
export const DETENT_PX = 56;
/** Immediate rubber-band resistance multiplier before breakaway. */
export const RESISTANCE_GIVE = 0.34;
/** Crisp cubic ease-out pop duration once the detent breaks (ms). */
export const POP_MS = 170;
/** Crisp snap-back duration when released below the detent (ms). */
export const REBOUND_MS = 130;
/** Brisk flick velocity threshold for early breakaway (px/ms). */
export const FLICK_VEL = 0.55;
/** Trackpad silence gap required to declare an inertia tail finished (ms). */
export const WHEEL_QUIET_MS = 190;

const OVERPULL_GIVE = 0.16;
const PARALLAX_FACTOR = 0.5;
const DEFAULT_SNAP_Y = 348;
const DETENT_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const WHEEL_FLICK_DELTA = 42;
const WHEEL_REBOUND_IDLE_MS = 120;
const WHEEL_SPIKE_RATIO = 2.2;
const WHEEL_SPIKE_DELTA = 12;
const WHEEL_SPIKE_MIN = 14;
const WHEEL_BREAKOUT_MIN_MS = 170;
const COLLAPSED_CLASS = "phrasebook--collapsed";

type GestureMode = null | "detent-up" | "detent-down" | "native-scroll" | "horizontal" | "absorbed";

interface WheelAbsorbState {
  dir: number;
  startedAt: number;
  lastAt: number;
  minMag: number;
}

interface DetentDomCache {
  reader: HTMLElement;
  sheet: HTMLElement | null;
  pages: HTMLElement | null;
  lead: HTMLElement | null;
  art: HTMLElement | null;
  bubbleWrap: HTMLElement | null;
  language: HTMLElement | null;
  minibar: HTMLElement | null;
  titlebar: HTMLElement | null;
  snapY: number;
  measured: boolean;
  reduced: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Asymptotic rubber-band curve: immediate pushback that tightens approaching the detent. */
export function rubberBand(raw: number, threshold = DETENT_PX, give = RESISTANCE_GIVE): number {
  if (raw <= 0) return 0;
  const cap = threshold * give * 1.45;
  return (cap * raw * give) / (cap + raw * give);
}

function findTouch(list: TouchList, id: number): Touch | null {
  const len = typeof list.length === "number" ? list.length : 1;
  for (let i = 0; i < len; i++) {
    const item = list.item(i);
    if (item && (item.identifier ?? 0) === id) return item;
  }
  return null;
}

export function createPhrasebookDetent({
  meatEl,
  isEdit,
  onCardScroll,
  onStateSettled,
}: PhrasebookDetentOptions): PhrasebookDetentHandle {
  const listeners = new AbortController();
  const { signal } = listeners;

  let disposed = false;
  let cache: DetentDomCache | null = null;
  let state: HeaderDetentState = "expanded";
  let collapsePx = 0;
  let animTimer: ReturnType<typeof setTimeout> | null = null;
  let activeAnims: Animation[] = [];
  // Touch state
  let activeTouchId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let lastT = 0;
  let velocity = 0;
  let gestureMode: GestureMode = null;

  // Wheel / trackpad state
  let wheelPull = 0;
  let wheelResetTimer: ReturnType<typeof setTimeout> | null = null;
  let wheelAbsorb: WheelAbsorbState | null = null;
  let lastCardWheelAt = 0;

  const clearWheelResetTimer = (): void => {
    if (wheelResetTimer !== null) {
      clearTimeout(wheelResetTimer);
      wheelResetTimer = null;
    }
  };

  const cancelAnim = (): void => {
    if (animTimer !== null) {
      clearTimeout(animTimer);
      animTimer = null;
    }
    if (activeAnims.length > 0) {
      for (const anim of activeAnims) anim.cancel();
      activeAnims = [];
    }
  };

  const measureSnapY = (lead: HTMLElement | null, titlebar: HTMLElement | null): { snapY: number; measured: boolean } => {
    if (!lead) return { snapY: 0, measured: true };
    const leadHeight = lead.offsetHeight;
    if (leadHeight <= 0) return { snapY: DEFAULT_SNAP_Y, measured: false };
    const barHeight = titlebar?.offsetHeight ?? 0;
    return { snapY: Math.max(0, leadHeight - barHeight), measured: true };
  };

  const resolveDom = (allowLazyMeasure = false): DetentDomCache | null => {
    if (cache && cache.reader.isConnected) {
      // Measure lazily only if initial layout was unmeasured (e.g. deferred paint or test stubs),
      // and never during touchmove/wheel hot paths so layout is never thrashed mid-gesture.
      if (allowLazyMeasure && !cache.measured && cache.lead) {
        const next = measureSnapY(cache.lead, cache.titlebar);
        if (next.measured) {
          const wasCollapsed = state === "collapsed" && Math.abs(collapsePx - cache.snapY) <= 1;
          cache.snapY = next.snapY;
          cache.measured = true;
          if (wasCollapsed) collapsePx = next.snapY;
        }
      }
      return cache;
    }
    const reader = meatEl.querySelector<HTMLElement>('[data-region="textbook-reader"]');
    if (!reader) {
      cache = null;
      return null;
    }
    const lead = reader.querySelector<HTMLElement>(".phrasebook-lead");
    const titlebar = meatEl.querySelector<HTMLElement>('[data-region="book-header"]');
    const { snapY, measured } = measureSnapY(lead, titlebar);
    cache = {
      reader,
      sheet: reader.querySelector<HTMLElement>('[data-region="phrasebook-sheet"]'),
      pages: reader.querySelector<HTMLElement>('[data-region="deck-pages"]'),
      lead,
      art: lead?.querySelector<HTMLElement>(".phrasebook-art") ?? null,
      bubbleWrap: lead?.querySelector<HTMLElement>(".phrasebook-bubble-wrap") ?? null,
      language: lead?.querySelector<HTMLElement>(".phrasebook-language") ?? null,
      minibar: meatEl.querySelector<HTMLElement>(".phrasebook-minibar"),
      titlebar,
      snapY,
      measured,
      reduced: prefersReducedMotion(),
    };
    return cache;
  };

  const setHeaderAttr = (dom: DetentDomCache, value: HeaderDetentState): void => {
    if (dom.reader.dataset.headerState !== value) {
      dom.reader.dataset.headerState = value;
    }
  };

  const visualSnapshot = (dom: DetentDomCache, y: number) => {
    const snapY = dom.snapY;
    const p = snapY > 0 ? clamp(y / snapY, 0, 1) : 0;
    const artY = dom.reduced || y <= 0.01 ? 0 : Math.round(clamp(y, 0, snapY) * PARALLAX_FACTOR * 100) / 100;
    return {
      sheetTransform: Math.abs(y) > 0.01 ? `translate3d(0, ${(-y).toFixed(2)}px, 0)` : "translate3d(0, 0px, 0)",
      sheetStyle: Math.abs(y) > 0.01 ? `translate3d(0, ${(-y).toFixed(2)}px, 0)` : "",
      artTransform: artY > 0 ? `translate3d(0, ${(-artY).toFixed(2)}px, 0)` : "translate3d(0, 0px, 0)",
      artStyle: artY > 0 ? `translate3d(0, ${(-artY).toFixed(2)}px, 0)` : "",
      bubbleTransform: Math.abs(y) > 0.01 ? `translate3d(-50%, ${(-y).toFixed(2)}px, 0)` : "translate3d(-50%, 0px, 0)",
      bubbleStyle: Math.abs(y) > 0.01 ? `translate3d(-50%, ${(-y).toFixed(2)}px, 0)` : "",
      bubbleOpacity: Math.round(clamp(1 - p / 0.62, 0, 1) * 1000) / 1000,
      langTransform: Math.abs(y) > 0.01 ? `translate3d(0, ${(-y).toFixed(2)}px, 0)` : "translate3d(0, 0px, 0)",
      langStyle: Math.abs(y) > 0.01 ? `translate3d(0, ${(-y).toFixed(2)}px, 0)` : "",
      langOpacity: Math.round(clamp(1 - p / 0.35, 0, 1) * 1000) / 1000,
      miniOpacity: Math.round(clamp((p - 0.68) / 0.28, 0, 1) * 1000) / 1000,
    };
  };

  const applyVisuals = (dom: DetentDomCache): void => {
    const snap = visualSnapshot(dom, collapsePx);
    if (dom.sheet) dom.sheet.style.transform = snap.sheetStyle;
    if (dom.art) dom.art.style.transform = snap.artStyle;
    if (dom.bubbleWrap) {
      dom.bubbleWrap.style.opacity = String(snap.bubbleOpacity);
      dom.bubbleWrap.style.transform = snap.bubbleStyle;
    }
    if (dom.language) {
      dom.language.style.opacity = String(snap.langOpacity);
      dom.language.style.transform = snap.langStyle;
    }
    if (dom.minibar) {
      dom.minibar.style.opacity = String(snap.miniOpacity);
    }
  };

  const syncCollapsedClass = (collapsed: boolean): void => {
    if (collapsed) meatEl.classList.add(COLLAPSED_CLASS);
    else meatEl.classList.remove(COLLAPSED_CLASS);
  };

  const settleImmediate = (dom: DetentDomCache, targetState: "expanded" | "collapsed", cardScrollTop = 0): void => {
    cancelAnim();
    state = targetState;
    collapsePx = targetState === "collapsed" ? dom.snapY : 0;
    setHeaderAttr(dom, targetState);
    syncCollapsedClass(targetState === "collapsed");
    if (dom.pages) {
      const nextTop = targetState === "collapsed" ? Math.max(0, cardScrollTop) : 0;
      if (dom.pages.scrollTop !== nextTop) dom.pages.scrollTop = nextTop;
    }
    applyVisuals(dom);
  };

  const animateTo = (
    dom: DetentDomCache,
    targetPx: number,
    durationMs: number,
    finalState: "expanded" | "collapsed",
    transitionState: "popping" | "rebounding",
  ): void => {
    cancelAnim();
    const startPx = collapsePx;
    const delta = targetPx - startPx;
    const effectiveDuration = dom.reduced ? 0 : durationMs;

    if (effectiveDuration <= 0 || Math.abs(delta) < 0.5) {
      settleImmediate(dom, finalState, 0);
      onStateSettled?.();
      return;
    }

    state = transitionState;
    setHeaderAttr(dom, transitionState);
    if (dom.pages && dom.pages.scrollTop !== 0) dom.pages.scrollTop = 0;

    const from = visualSnapshot(dom, startPx);
    const to = visualSnapshot(dom, targetPx);
    const isPop = transitionState === "popping";
    const collapsing = finalState === "collapsed";

    // Commit target resting inline styles once, then drive the transition 100% on the
    // GPU compositor thread via Web Animations API (0 forced layouts, 0 main-thread rAF frames).
    collapsePx = targetPx;
    applyVisuals(dom);

    const run = (el: HTMLElement | null, keyframes: Keyframe[], easing = DETENT_EASING): void => {
      if (!el || typeof el.animate !== "function") return;
      const anim = el.animate(keyframes, { duration: effectiveDuration, easing, fill: "none" });
      // Per Web Animations spec, cancel() rejects anim.finished with AbortError.
      anim.finished.catch(() => {});
      activeAnims.push(anim);
    };

    run(dom.sheet, [{ transform: from.sheetTransform }, { transform: to.sheetTransform }]);
    if (!dom.reduced) {
      run(dom.art, [{ transform: from.artTransform }, { transform: to.artTransform }]);
    }
    if (isPop) {
      run(dom.bubbleWrap, collapsing
        ? [
          { transform: from.bubbleTransform, opacity: from.bubbleOpacity, offset: 0 },
          { opacity: 0, offset: 0.55 },
          { transform: to.bubbleTransform, opacity: 0, offset: 1 },
        ]
        : [
          { transform: from.bubbleTransform, opacity: from.bubbleOpacity, offset: 0 },
          { opacity: from.bubbleOpacity, offset: 0.25 },
          { transform: to.bubbleTransform, opacity: to.bubbleOpacity, offset: 1 },
        ]);
      run(dom.language, collapsing
        ? [
          { transform: from.langTransform, opacity: from.langOpacity, offset: 0 },
          { opacity: 0, offset: 0.35 },
          { transform: to.langTransform, opacity: 0, offset: 1 },
        ]
        : [
          { transform: from.langTransform, opacity: from.langOpacity, offset: 0 },
          { opacity: from.langOpacity, offset: 0.45 },
          { transform: to.langTransform, opacity: to.langOpacity, offset: 1 },
        ]);
      run(dom.minibar, collapsing
        ? [
          { opacity: from.miniOpacity, offset: 0 },
          { opacity: from.miniOpacity, offset: 0.52 },
          { opacity: to.miniOpacity, offset: 0.96 },
          { opacity: to.miniOpacity, offset: 1 },
        ]
        : [
          { opacity: from.miniOpacity, offset: 0 },
          { opacity: to.miniOpacity, offset: 0.32 },
          { opacity: to.miniOpacity, offset: 1 },
        ], "linear");
    } else {
      // Rebounding back to the current state: interpolate directly without fading out the bubble or flashing the minibar.
      run(dom.bubbleWrap, [
        { transform: from.bubbleTransform, opacity: from.bubbleOpacity },
        { transform: to.bubbleTransform, opacity: to.bubbleOpacity },
      ]);
      run(dom.language, [
        { transform: from.langTransform, opacity: from.langOpacity },
        { transform: to.langTransform, opacity: to.langOpacity },
      ]);
      if (from.miniOpacity !== to.miniOpacity) {
        run(dom.minibar, [{ opacity: from.miniOpacity }, { opacity: to.miniOpacity }], "linear");
      }
    }
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (animTimer !== null) {
        clearTimeout(animTimer);
        animTimer = null;
      }
      activeAnims = [];
      if (disposed || !dom.reader.isConnected) return;
      settleImmediate(dom, finalState, 0);
      onStateSettled?.();
    };

    if (activeAnims.length > 0) {
      void activeAnims[0].finished.then(finish, () => {});
      // Safety fallback if the tab is backgrounded or animations are stubbed.
      animTimer = setTimeout(finish, effectiveDuration + 16);
    } else {
      animTimer = setTimeout(finish, effectiveDuration);
    }
  };

  const startWheelInertiaCancel = (dir: number, initialMag: number): void => {
    const now = performance.now();
    wheelAbsorb = {
      dir,
      startedAt: now,
      lastAt: now,
      minMag: Number.isFinite(initialMag) ? initialMag : Number.POSITIVE_INFINITY,
    };
    wheelPull = 0;
    clearWheelResetTimer();
  };
  const popTo = (
    dom: DetentDomCache,
    targetState: "expanded" | "collapsed",
    triggerDir: number,
    initialWheelMag = Number.POSITIVE_INFINITY,
  ): void => {
    startWheelInertiaCancel(triggerDir, initialWheelMag);
    animateTo(
      dom,
      targetState === "collapsed" ? dom.snapY : 0,
      POP_MS,
      targetState,
      "popping",
    );
  };

  const reboundTo = (dom: DetentDomCache, targetState: "expanded" | "collapsed"): void => {
    animateTo(
      dom,
      targetState === "collapsed" ? dom.snapY : 0,
      REBOUND_MS,
      targetState,
      "rebounding",
    );
  };

  const isInReader = (target: EventTarget | null): boolean =>
    target instanceof Element
    && target.closest('[data-region="textbook-reader"]') !== null
    && target.closest(".phrasebook-controls") === null;

  // ── Touch events: immediate resistance + mid-drag breakaway + total inertia absorption ──
  meatEl.addEventListener("touchstart", (event) => {
    if (isEdit() || (typeof event.touches.length === "number" && event.touches.length !== 1) || !isInReader(event.target)) return;
    const dom = resolveDom(true);
    if (!dom || dom.snapY <= 0) return;
    const touch = event.touches.item(0);
    if (!touch) return;
    activeTouchId = touch.identifier ?? 0;
    startX = touch.clientX;
    startY = touch.clientY;
    lastY = touch.clientY;
    lastT = performance.now();
    velocity = 0;
    gestureMode = state === "popping" ? "absorbed" : null;
  }, { capture: true, passive: true, signal });

  meatEl.addEventListener("touchmove", (event) => {
    if (activeTouchId === null) return;
    const touch = findTouch(event.touches, activeTouchId);
    if (!touch) return;
    const dom = resolveDom();
    if (!dom || dom.snapY <= 0) return;

    const now = performance.now();
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    const stepDy = touch.clientY - lastY;
    const rawDt = now - lastT;
    if (rawDt >= 4) {
      velocity = velocity * 0.55 + (Math.abs(stepDy) / rawDt) * 0.45;
      lastT = now;
    }
    lastY = touch.clientY;

    if (gestureMode === "absorbed") {
      if (event.cancelable) event.preventDefault();
      return;
    }
    if (gestureMode === "native-scroll" || gestureMode === "horizontal") {
      return;
    }

    if (gestureMode === null) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        gestureMode = "horizontal";
        return;
      }

      if (state === "expanded") {
        gestureMode = "detent-up";
        cancelAnim();
        setHeaderAttr(dom, "expanded");
        if (event.cancelable) event.preventDefault();
      } else if (state === "collapsed") {
        const cardTop = dom.pages?.scrollTop ?? 0;
        if (dy > 0 && cardTop <= 1) {
          gestureMode = "detent-down";
          cancelAnim();
          setHeaderAttr(dom, "rebounding");
          if (dom.pages) dom.pages.scrollTop = 0;
          if (event.cancelable) event.preventDefault();
        } else {
          gestureMode = "native-scroll";
          return;
        }
      } else {
        gestureMode = "absorbed";
        if (event.cancelable) event.preventDefault();
        return;
      }
    }

    if (gestureMode === "detent-up") {
      if (event.cancelable) event.preventDefault();
      const rawUp = -dy;
      if (rawUp >= 0) {
        collapsePx = rubberBand(rawUp, DETENT_PX, RESISTANCE_GIVE);
        applyVisuals(dom);
        if (rawUp >= DETENT_PX || (rawUp >= 18 && velocity >= FLICK_VEL && stepDy < 0)) {
          gestureMode = "absorbed";
          popTo(dom, "collapsed", +1);
        }
      } else {
        collapsePx = -rubberBand(-rawUp, DETENT_PX, OVERPULL_GIVE);
        applyVisuals(dom);
      }
      return;
    }

    if (gestureMode === "detent-down") {
      if (event.cancelable) event.preventDefault();
      const rawDown = Math.max(0, dy);
      collapsePx = dom.snapY - rubberBand(rawDown, DETENT_PX, RESISTANCE_GIVE);
      applyVisuals(dom);
      if (rawDown >= DETENT_PX || (rawDown >= 18 && velocity >= FLICK_VEL && stepDy > 0)) {
        gestureMode = "absorbed";
        popTo(dom, "expanded", -1);
      }
    }
  }, { capture: true, passive: false, signal });

  const finishTouch = (event: TouchEvent): void => {
    if (activeTouchId === null) return;
    if (!findTouch(event.changedTouches, activeTouchId)) return;
    const endedMode = gestureMode;
    activeTouchId = null;
    gestureMode = null;

    const dom = resolveDom();
    if (!dom) return;
    if (endedMode === "detent-up" && state !== "popping") {
      reboundTo(dom, "expanded");
    } else if (endedMode === "detent-down" && state !== "popping") {
      reboundTo(dom, "collapsed");
    }
  };

  window.addEventListener("touchend", finishTouch, { passive: true, signal });
  window.addEventListener("touchcancel", finishTouch, { passive: true, signal });

  // ── Wheel / Trackpad: detent resistance + adaptive momentum-tail cancellation ──
  const shouldAbsorbWheel = (event: WheelEvent, now: number): boolean => {
    if (!wheelAbsorb) return false;
    const dtSinceLast = now - wheelAbsorb.lastAt;
    const dtSinceStart = now - wheelAbsorb.startedAt;
    const mag = Math.abs(event.deltaY);
    const dir = Math.sign(event.deltaY);

    if (dtSinceLast >= WHEEL_QUIET_MS) {
      wheelAbsorb = null;
      return false;
    }

    if (state === "popping") {
      wheelAbsorb.lastAt = now;
      wheelAbsorb.minMag = Math.min(wheelAbsorb.minMag, mag);
      return true;
    }

    if (dtSinceStart >= WHEEL_BREAKOUT_MIN_MS && dir !== 0 && dir !== wheelAbsorb.dir && mag >= 6) {
      wheelAbsorb = null;
      return false;
    }

    if (
      dtSinceStart >= WHEEL_BREAKOUT_MIN_MS
      && Number.isFinite(wheelAbsorb.minMag)
      && mag >= WHEEL_SPIKE_MIN
      && mag > Math.max(wheelAbsorb.minMag * WHEEL_SPIKE_RATIO, wheelAbsorb.minMag + WHEEL_SPIKE_DELTA)
    ) {
      wheelAbsorb = null;
      return false;
    }

    wheelAbsorb.lastAt = now;
    wheelAbsorb.minMag = Math.min(wheelAbsorb.minMag, mag);
    return true;
  };

  meatEl.addEventListener("wheel", (event) => {
    if (isEdit() || !isInReader(event.target)) return;
    if (Math.abs(event.deltaY) < 0.5 && Math.abs(event.deltaX) > 0) return;
    const dom = resolveDom();
    if (!dom || dom.snapY <= 0) return;

    const now = performance.now();
    if (shouldAbsorbWheel(event, now)) {
      if (event.cancelable) event.preventDefault();
      if (dom.pages) dom.pages.scrollTop = 0;
      return;
    }

    const dy = event.deltaY;

    if (state === "expanded") {
      if (event.cancelable) event.preventDefault();
      if (dy > 0) {
        wheelPull += dy;
        collapsePx = rubberBand(wheelPull, DETENT_PX, RESISTANCE_GIVE);
        applyVisuals(dom);
        clearWheelResetTimer();
        if (wheelPull >= DETENT_PX || dy >= WHEEL_FLICK_DELTA) {
          popTo(dom, "collapsed", +1, Math.abs(dy));
          return;
        }
        wheelResetTimer = setTimeout(() => {
          wheelPull = 0;
          wheelResetTimer = null;
          const live = resolveDom();
          if (live && state === "expanded") reboundTo(live, "expanded");
        }, WHEEL_REBOUND_IDLE_MS);
      } else {
        wheelPull = 0;
        collapsePx = 0;
        applyVisuals(dom);
      }
      return;
    }

    if (state === "collapsed") {
      const cardTop = dom.pages?.scrollTop ?? 0;
      if (dy > 0 || cardTop > 1) {
        if (cardTop > 1) lastCardWheelAt = now;
        wheelPull = 0;
        return;
      }

      // Stop trailing upward card-scroll momentum cleanly at scrollTop === 0.
      if (now - lastCardWheelAt < WHEEL_QUIET_MS) {
        if (event.cancelable) event.preventDefault();
        lastCardWheelAt = now;
        return;
      }

      if (event.cancelable) event.preventDefault();
      wheelPull += -dy;
      collapsePx = dom.snapY - rubberBand(wheelPull, DETENT_PX, RESISTANCE_GIVE);
      applyVisuals(dom);
      clearWheelResetTimer();
      if (wheelPull >= DETENT_PX || -dy >= WHEEL_FLICK_DELTA) {
        popTo(dom, "expanded", -1, Math.abs(dy));
        return;
      }
      wheelResetTimer = setTimeout(() => {
        wheelPull = 0;
        wheelResetTimer = null;
        const live = resolveDom();
        if (live && state === "collapsed") reboundTo(live, "collapsed");
      }, WHEEL_REBOUND_IDLE_MS);
    }
  }, { capture: true, passive: false, signal });

  // ── Dedicated card scroller events (persistence + programmatic scroll sync) ──
  meatEl.addEventListener("scroll", (event) => {
    if (!(event.target instanceof HTMLElement) || event.target.dataset.region !== "deck-pages") return;
    if (event.target.scrollTop > 0 && state === "expanded") {
      const dom = resolveDom();
      if (dom) settleImmediate(dom, "collapsed", event.target.scrollTop);
    }
    onCardScroll?.();
  }, { capture: true, passive: true, signal });

  meatEl.addEventListener("scrollend", (event) => {
    if (!(event.target instanceof HTMLElement) || event.target.dataset.region !== "deck-pages") return;
    onStateSettled?.();
  }, { capture: true, passive: true, signal });

  // Keyboard Tab focus landing below the clipped viewport fold auto-collapses the hero.
  meatEl.addEventListener("focusin", (event) => {
    if (state !== "expanded" || !(event.target instanceof HTMLElement)) return;
    if (!event.target.matches(":focus-visible")) return;
    const dom = resolveDom();
    if (!dom?.pages || !dom.pages.contains(event.target)) return;
    const readerRect = dom.reader.getBoundingClientRect();
    const targetRect = event.target.getBoundingClientRect();
    if (readerRect.height > 0 && targetRect.bottom > readerRect.bottom) {
      settleImmediate(dom, "collapsed", dom.pages.scrollTop);
    }
  }, { capture: true, signal });

  window.addEventListener("resize", () => {
    const dom = resolveDom();
    if (!dom) return;
    const wasCollapsed = state === "collapsed";
    const next = measureSnapY(dom.lead, dom.titlebar);
    dom.snapY = next.snapY;
    dom.measured = next.measured;
    if (wasCollapsed) collapsePx = dom.snapY;
    applyVisuals(dom);
  }, { passive: true, signal });

  return {
    invalidate() {
      cache = null;
    },

    reset() {
      cancelAnim();
      clearWheelResetTimer();
      wheelAbsorb = null;
      wheelPull = 0;
      activeTouchId = null;
      gestureMode = null;
      lastCardWheelAt = 0;
      cache = null;
      const dom = resolveDom();
      if (dom) {
        settleImmediate(dom, "expanded", 0);
      } else {
        state = "expanded";
        collapsePx = 0;
        meatEl.classList.remove(COLLAPSED_CLASS);
      }
    },

    collapseInstant() {
      clearWheelResetTimer();
      wheelAbsorb = null;
      wheelPull = 0;
      const dom = resolveDom();
      if (!dom) return;
      settleImmediate(dom, "collapsed", dom.pages?.scrollTop ?? 0);
    },

    expandInstant() {
      clearWheelResetTimer();
      wheelAbsorb = null;
      wheelPull = 0;
      const dom = resolveDom();
      if (!dom) return;
      settleImmediate(dom, "expanded", 0);
    },

    restoreState(collapsed: boolean, cardScrollTop: number) {
      clearWheelResetTimer();
      wheelAbsorb = null;
      wheelPull = 0;
      cache = null;
      const dom = resolveDom();
      if (!dom) return;
      const shouldCollapse = collapsed || cardScrollTop > 0;
      settleImmediate(dom, shouldCollapse ? "collapsed" : "expanded", shouldCollapse ? cardScrollTop : 0);
    },

    isCollapsed() {
      return state === "collapsed" || meatEl.classList.contains(COLLAPSED_CLASS);
    },

    getCardScrollTop() {
      const dom = resolveDom();
      if (!dom?.pages) return 0;
      return Math.max(0, Math.round(dom.pages.scrollTop));
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnim();
      clearWheelResetTimer();
      listeners.abort();
      cache = null;
    },
  };
}
