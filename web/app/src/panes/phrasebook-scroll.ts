import { HEADER_COLLAPSE_PX, headerMotion, prefersReducedMotion } from "../js/header-motion";

/**
 * Phrasebook header scroll, the same as the library home screen: the reader
 * ([data-region="textbook-reader"]) is one native scroller. The illustration
 * moves at 0.5× parallax, the speech bubble fades out before the slim title bar
 * fades in, and the category tabs pin under the bar (sticky CSS).
 */

export interface PhrasebookScrollOptions {
  meatEl: HTMLElement;
  /** Called on every reader scroll (for example to persist reading state). */
  onScroll?: () => void;
}

/** Reading position in the saved-session shape: card scroll counts from the point where the tabs pin. */
export interface ReadingPosition {
  tabsPinned: boolean;
  scrollTop: number;
}

export interface PhrasebookScrollHandle {
  /** Re-reads DOM references and measurements after a body render or resize, then applies motion. */
  invalidate(): void;
  /** Applies motion for the current scroll offset. */
  update(): void;
  /** Scrolls down to pin the tabs if they are not pinned yet (In context). */
  pinTabs(): void;
  /** A new category starts at its top without bringing the illustration back once the tabs are pinned. */
  showPageTop(): void;
  /** Restores a saved reading position. */
  restore(position: ReadingPosition): void;
  /** The current reading position. */
  position(): ReadingPosition;
  dispose(): void;
}

const COLLAPSED_CLASS = "phrasebook--collapsed";

interface ScrollDom {
  reader: HTMLElement;
  art: HTMLElement | null;
  bubbleWrap: HTMLElement | null;
  minibar: HTMLElement | null;
  /** Scroll offset at which the tabs pin under the title bar (0 until measured). */
  pinnedAt: number;
}

export function createPhrasebookScroll({ meatEl, onScroll }: PhrasebookScrollOptions): PhrasebookScrollHandle {
  const listeners = new AbortController();
  let dom: ScrollDom | null = null;
  let frame = 0;
  let disposed = false;

  const measurePinnedAt = (reader: HTMLElement): number => {
    const lead = reader.querySelector<HTMLElement>(".phrasebook-lead");
    const tabs = reader.querySelector<HTMLElement>('[data-region="deck-tabs"]');
    if (!lead || !tabs) return 0;
    return Math.max(0, Math.round(lead.offsetHeight - (parseFloat(getComputedStyle(tabs).top) || 0)));
  };

  const resolve = (): ScrollDom | null => {
    if (dom?.reader.isConnected) {
      if (dom.pinnedAt === 0) dom.pinnedAt = measurePinnedAt(dom.reader);
      return dom;
    }
    const reader = meatEl.querySelector<HTMLElement>('[data-region="textbook-reader"]');
    if (!reader) {
      dom = null;
      return null;
    }
    dom = {
      reader,
      art: reader.querySelector<HTMLElement>(".phrasebook-art"),
      bubbleWrap: reader.querySelector<HTMLElement>(".phrasebook-bubble-wrap"),
      minibar: meatEl.querySelector<HTMLElement>(".phrasebook-minibar"),
      pinnedAt: measurePinnedAt(reader),
    };
    return dom;
  };

  const update = (): void => {
    const current = resolve();
    if (!current) {
      meatEl.classList.remove(COLLAPSED_CLASS);
      return;
    }
    const snapY = Math.max(HEADER_COLLAPSE_PX, current.pinnedAt);
    const motion = headerMotion(current.reader.scrollTop, snapY, meatEl.classList.contains(COLLAPSED_CLASS), prefersReducedMotion());
    meatEl.classList.toggle(COLLAPSED_CLASS, motion.collapsed);
    const state = motion.collapsed ? "collapsed" : "expanded";
    if (current.reader.dataset.headerState !== state) current.reader.dataset.headerState = state;
    if (current.art) current.art.style.transform = motion.artTransform;
    if (current.bubbleWrap) current.bubbleWrap.style.opacity = motion.bubbleOpacity;
    if (current.minibar) current.minibar.style.opacity = motion.minibarOpacity;
  };

  const scrollTo = (current: ScrollDom, top: number): void => {
    current.reader.scrollTop = Math.max(0, Math.round(top));
    update();
  };

  const invalidate = (): void => {
    dom = null;
    update();
  };

  // Scroll does not bubble: a capturing listener watches the reader, which is re-rendered per phrasebook.
  meatEl.addEventListener("scroll", (event) => {
    if (!(event.target instanceof HTMLElement) || event.target.dataset.region !== "textbook-reader") return;
    onScroll?.();
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!disposed) update();
    });
  }, { capture: true, passive: true, signal: listeners.signal });
  window.addEventListener("resize", invalidate, { passive: true, signal: listeners.signal });

  return {
    invalidate,
    update,
    pinTabs() {
      const current = resolve();
      if (current && current.reader.scrollTop < current.pinnedAt) scrollTo(current, current.pinnedAt);
    },
    showPageTop() {
      const current = resolve();
      if (current && current.reader.scrollTop > current.pinnedAt) scrollTo(current, current.pinnedAt);
    },
    restore({ tabsPinned, scrollTop }) {
      const current = resolve();
      if (current) scrollTo(current, (tabsPinned ? current.pinnedAt : 0) + Math.max(0, scrollTop));
    },
    position() {
      const current = resolve();
      if (!current) return { tabsPinned: false, scrollTop: 0 };
      const y = Math.max(0, Math.round(current.reader.scrollTop));
      return current.pinnedAt > 0 && y >= current.pinnedAt
        ? { tabsPinned: true, scrollTop: y - current.pinnedAt }
        : { tabsPinned: false, scrollTop: y };
    },
    dispose() {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      listeners.abort();
    },
  };
}
