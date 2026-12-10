import type { AppUI } from "../js/app-types";

/** Static-handle gestures for the content pane: shell edge, row tray reveal, and section-local reorder. */
export interface WireContentGesturesOptions {
  rootEl: HTMLElement;
  handleEl: HTMLElement;
  reorderHandleEl: HTMLElement;
  ui: AppUI;
  isEdit: () => boolean;
}


/** Imperative gesture state retained by the content pane between renders. */
export interface ContentGesturesHandle {
  resetReveal: () => void;
  dispose: () => void;
}

type Axis = "h" | "v";

type Point = { x: number; y: number };

type ReorderState = {
  region: HTMLElement;
  placeholderEl: HTMLElement;
  startIndex: number;
  currentIndex: number;
  startX: number;
  startY: number;
  ghostStartTop: number;
  ghostEl: HTMLElement | null;
  axis: Axis | null;
  active: boolean;
};

const OPEN_THRESHOLD = 100;
const CARD_WRAPPER_SEL = ".card-row-wrapper";
const ROW_SEL = ".card-row";
/** Matches --card-tray-width: the star tray beside a row. */
const REVEAL_WIDTH = 64;
const REVEAL_THRESHOLD = 40;
const SWIPED_CLASS = "card-row-wrapper--swiped";
const REORDER_THRESHOLD_PX = 4;
const REORDER_PLACEHOLDER_CLASS = "card-row-reorder-placeholder";
const REORDER_REORDERING_CLASS = "card-stack--reordering";
const REORDER_GHOST_CLASS = "card-row-reorder-ghost";

function closestHTMLElement(target: EventTarget | null, selector: string): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const element = target.closest(selector);
  return element instanceof HTMLElement ? element : null;
}

function firstTouch(touches: TouchList): Touch | null {
  return touches.item(0);
}

/** Vertical scrolling stays native; rows answer only an axis-locked horizontal drag. */
export function wireContentGestures({
  rootEl,
  handleEl,
  reorderHandleEl,
  ui,
  isEdit,
}: WireContentGesturesOptions): ContentGesturesHandle {
  // ── Shell edge swipe ────────────────────────────────────────────────────
  const listeners = new AbortController();
  const { signal } = listeners;
  let shellStartX: number | null = null;
  let shellStartY: number | null = null;
  let shellAxis: Axis | null = null;
  let shellPaneWidth = 0;

  function shellIsOpen(): boolean {
    return ui.get("shell").exposed === "background";
  }

  handleEl.addEventListener("touchstart", (event) => {
    const touch = firstTouch(event.touches);
    if (!touch) return;
    shellStartX = touch.clientX;
    shellStartY = touch.clientY;
    shellAxis = null;
    shellPaneWidth = rootEl.getBoundingClientRect().width;
  }, { passive: true, signal });

  handleEl.addEventListener("touchmove", (event) => {
    const touch = firstTouch(event.touches);
    if (shellStartX === null || shellStartY === null || !touch) return;
    const dx = touch.clientX - shellStartX;
    const dy = touch.clientY - shellStartY;
    if (!shellAxis) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      shellAxis = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
    }
    if (shellAxis !== "h") return;
    const open = shellIsOpen();
    if ((!open && dx < 0) || (open && dx > 0)) return;
    const base = open ? shellPaneWidth : 0;
    rootEl.dataset.dragging = "";
    rootEl.style.transform = `translateX(${Math.max(0, Math.min(shellPaneWidth, base + dx))}px)`;
  }, { passive: false, signal });

  function endShell(x: number): void {
    if (shellStartX === null) return;
    const dx = x - shellStartX;
    const wasOpen = shellIsOpen();
    delete rootEl.dataset.dragging;
    rootEl.style.transform = "";
    shellStartX = null;
    shellStartY = null;
    if (shellAxis === "h") {
      if (!wasOpen && dx >= OPEN_THRESHOLD) ui.transition("shell/toggle");
      else if (wasOpen && dx <= -OPEN_THRESHOLD) ui.transition("shell/toggle");
    }
    shellAxis = null;
  }

  handleEl.addEventListener("touchend", (event) => {
    const touch = firstTouch(event.changedTouches);
    if (touch) endShell(touch.clientX);
  }, { passive: true, signal });
  handleEl.addEventListener("touchcancel", () => {
    delete rootEl.dataset.dragging;
    rootEl.style.transform = "";
    shellStartX = null;
    shellStartY = null;
    shellAxis = null;
  }, { passive: true, signal });

  // ── Row tray reveal ─────────────────────────────────────────────────────
  let revealStart: Point | null = null;
  let revealAxis: Axis | null = null;
  let revealTarget: HTMLElement | null = null;
  let activeSwiped: HTMLElement | null = null;

  const cardRow = (wrapper: HTMLElement): HTMLElement | null => wrapper.querySelector<HTMLElement>(ROW_SEL);

  function resetReveal(): void {
    if (!activeSwiped) return;
    activeSwiped.classList.remove(SWIPED_CLASS);
    const row = cardRow(activeSwiped);
    if (row) row.style.transform = "";
    activeSwiped = null;
  }

  function clearReveal(): void {
    const row = revealTarget && cardRow(revealTarget);
    if (row) {
      delete row.dataset.dragging;
      row.style.transform = "";
    }
    revealTarget = null;
    revealStart = null;
    revealAxis = null;
  }

  rootEl.addEventListener("touchstart", (event) => {
    if (isEdit() || event.touches.length > 1) return;
    if (revealTarget) clearReveal();
    const touch = firstTouch(event.touches);
    const wrapper = closestHTMLElement(event.target, CARD_WRAPPER_SEL);
    // Rows without a membership have no tray to reveal.
    if (!touch || !wrapper?.querySelector(".card-row-tray")) return;
    const row = cardRow(wrapper);
    if (!row) return;
    revealStart = { x: touch.clientX, y: touch.clientY };
    revealTarget = wrapper;
    revealAxis = null;
    row.dataset.dragging = "";
  }, { passive: true, signal });

  rootEl.addEventListener("touchmove", (event) => {
    const touch = firstTouch(event.touches);
    if (!revealTarget || !revealStart || !touch) return;
    const dx = touch.clientX - revealStart.x;
    const dy = touch.clientY - revealStart.y;
    const row = cardRow(revealTarget);
    if (!row) { clearReveal(); return; }
    if (!revealAxis) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      revealAxis = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
      if (revealAxis !== "h") { clearReveal(); return; }
    }
    event.preventDefault();
    const base = revealTarget.classList.contains(SWIPED_CLASS) ? -REVEAL_WIDTH : 0;
    row.style.transform = `translateX(${Math.max(-REVEAL_WIDTH, Math.min(0, base + dx))}px)`;
  }, { passive: false, signal });

  rootEl.addEventListener("touchend", (event) => {
    const touch = firstTouch(event.changedTouches);
    const target = revealTarget;
    if (!target || !revealStart || !touch) return;
    if (revealAxis === "h") {
      const base = target.classList.contains(SWIPED_CLASS) ? -REVEAL_WIDTH : 0;
      if (base + touch.clientX - revealStart.x < -REVEAL_THRESHOLD) {
        if (activeSwiped !== target) resetReveal();
        target.classList.add(SWIPED_CLASS);
        activeSwiped = target;
      } else {
        target.classList.remove(SWIPED_CLASS);
        if (activeSwiped === target) activeSwiped = null;
      }
    }
    clearReveal();
  }, { signal });

  rootEl.addEventListener("touchcancel", clearReveal, { signal });

  // ── Edit-mode reorder ──────────────────────────────────────────────────
  let reorderState: ReorderState | null = null;


  function visibleRows(region: HTMLElement | null): HTMLElement[] {
    return region
      ? [...region.querySelectorAll<HTMLElement>(`${CARD_WRAPPER_SEL}[data-entry-key]`)]
      : [];
  }


  function updatePlaceholderPosition(state: ReorderState, ghostMidY: number): number {
    const region = state.region;
    const siblings = visibleRows(region).filter((row) => row !== state.placeholderEl);
    let slot = 0;
    for (let index = 0; index < siblings.length; index += 1) {
      const sibling = siblings[index];
      if (!sibling) continue;
      const rect = sibling.getBoundingClientRect();
      if (ghostMidY > rect.top + rect.height / 2) slot = index + 1;
    }
    if (slot !== state.currentIndex) {
      region.insertBefore(state.placeholderEl, siblings[slot] ?? null);
    }
    return slot;
  }

  reorderHandleEl.addEventListener("touchstart", (event) => {
    if (!isEdit() || event.touches.length > 1 || reorderState) return;
    const touch = firstTouch(event.touches);
    if (!touch) return;
    const regions = [...rootEl.querySelectorAll<HTMLElement>("[data-reorder-region]")];
    // Pager pages beside the visible one share its rows' heights, so hit-test both axes.
    const row = regions.flatMap(visibleRows).find((candidate) => {
      const rect = candidate.getBoundingClientRect();
      return touch.clientY >= rect.top && touch.clientY < rect.bottom
        && touch.clientX >= rect.left && touch.clientX < rect.right;
    });
    const region = row?.closest<HTMLElement>("[data-reorder-region]");
    if (!row || !region) return;
    const startIndex = visibleRows(region).indexOf(row);
    reorderState = {
      region,
      placeholderEl: row,
      startIndex,
      currentIndex: startIndex,
      startX: touch.clientX,
      startY: touch.clientY,
      ghostStartTop: row.getBoundingClientRect().top,
      ghostEl: null,
      axis: null,
      active: false,
    };
  }, { passive: true, signal });

  reorderHandleEl.addEventListener("touchmove", (event) => {
    const touch = firstTouch(event.touches);
    if (!reorderState || !touch) return;
    const dx = touch.clientX - reorderState.startX;
    const dy = touch.clientY - reorderState.startY;
    if (!reorderState.axis) {
      if (Math.abs(dy) < REORDER_THRESHOLD_PX && Math.abs(dx) < REORDER_THRESHOLD_PX) return;
      reorderState.axis = Math.abs(dy) > Math.abs(dx) ? "v" : "h";
      if (reorderState.axis !== "v") {
        reorderState = null;
        return;
      }
    }
    event.preventDefault();
    if (!reorderState.active) {
      const region = reorderState.region;
      const row = reorderState.placeholderEl;
      const rect = row.getBoundingClientRect();
      const clone = row.cloneNode(true);
      if (!(clone instanceof HTMLElement)) {
        reorderState = null;
        return;
      }
      reorderState.active = true;
      clone.classList.add(REORDER_GHOST_CLASS);
      clone.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;z-index:500;pointer-events:none;`;
      document.body.appendChild(clone);
      reorderState.ghostEl = clone;
      row.classList.add(REORDER_PLACEHOLDER_CLASS);
      region?.classList.add(REORDER_REORDERING_CLASS);
      if (region) region.dataset.dragging = "";
    }
    const ghost = reorderState.ghostEl;
    if (!ghost) return;
    ghost.style.top = `${reorderState.ghostStartTop + dy}px`;
    const ghostRect = ghost.getBoundingClientRect();
    reorderState.currentIndex = updatePlaceholderPosition(
      reorderState,
      ghostRect.top + ghostRect.height / 2,
    );
  }, { passive: false, signal });

  function endReorder(): void {
    if (!reorderState) return;
    const { ghostEl, placeholderEl, startIndex, currentIndex, region } = reorderState;
    ghostEl?.remove();
    placeholderEl.classList.remove(REORDER_PLACEHOLDER_CLASS);
    region?.classList.remove(REORDER_REORDERING_CLASS);
    if (region) delete region.dataset.dragging;
    const pageOrder = visibleRows(region).flatMap((row) => {
      const entryKey = row.dataset.entryKey;
      return entryKey ? [entryKey] : [];
    });
    const committed = currentIndex !== startIndex;
    reorderState = null;
    if (committed) ui.transition("content/reorder", { pageOrder });
  }

  reorderHandleEl.addEventListener("touchend", endReorder, { signal });
  function cancelReorder(): void {
    if (!reorderState) return;
    const { ghostEl, placeholderEl, startIndex, region } = reorderState;
    if (region) {
      const siblings = visibleRows(region).filter((row) => row !== placeholderEl);
      region.insertBefore(placeholderEl, siblings[startIndex] ?? null);
      region.classList.remove(REORDER_REORDERING_CLASS);
      delete region.dataset.dragging;
    }
    ghostEl?.remove();
    placeholderEl.classList.remove(REORDER_PLACEHOLDER_CLASS);
    reorderState = null;
  }
  reorderHandleEl.addEventListener("touchcancel", cancelReorder, { signal });

  return {
    resetReveal,
    dispose: () => {
      listeners.abort();
      cancelReorder();
      clearReveal();
      resetReveal();
      delete rootEl.dataset.dragging;
      rootEl.style.transform = "";
      shellStartX = null;
      shellStartY = null;
      shellAxis = null;
    },
  };
}
