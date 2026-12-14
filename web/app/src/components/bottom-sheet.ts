export type BottomSheetSize = "hug" | "full";
export type BottomSheetClose = () => void;

export interface BottomSheetOptions {
  kind: string;
  bodyHTML: string;
  onClose?: BottomSheetClose;
  /** Stops controller resources at the start of close or immediate disposal. */
  onDispose?: () => void;
  onMount?: (
    panel: HTMLDivElement,
    scrim: HTMLDivElement,
    close: BottomSheetClose,
  ) => void;
  size?: BottomSheetSize;
}

export interface BottomSheetHandle {
  panel: HTMLDivElement;
  scrim: HTMLDivElement;
  close: BottomSheetClose;
  dispose(): void;
}

const KIND_TO_PANEL_CLASS: Readonly<Record<string, string>> = {
  settings: "deck-settings-panel",
  review: "review-panel",
  stars: "stars-panel",
  creation: "creation-panel",
};

const KIND_TO_SCRIM_CLASS: Readonly<Record<string, string>> = {
  settings: "deck-settings-scrim",
  review: "review-scrim",
  stars: "stars-scrim",
  creation: "creation-scrim",
};

/** Opens the generic animated action-pane bottom sheet. */
export function openBottomSheet(
  appElement: HTMLElement,
  {
    kind,
    bodyHTML,
    onClose,
    onDispose,
    onMount,
    size = "hug",
  }: BottomSheetOptions,
): BottomSheetHandle {
  const panelClass = KIND_TO_PANEL_CLASS[kind] || `${kind}-panel`;
  const scrimClass = KIND_TO_SCRIM_CLASS[kind] || `${kind}-scrim`;

  const scrim = document.createElement("div");
  scrim.className = `${scrimClass} fixed-inset scrim scrim-clear transition-bg`;
  appElement.appendChild(scrim);

  const panel = document.createElement("div");
  const backgroundClass = size === "full" ? "" : "bg-primary";
  panel.className = `${panelClass} bottom-sheet ${backgroundClass} transition-sheet${size === "full" ? " bottom-sheet--full" : ""}`
    .replace(/\s+/g, " ")
    .trim();
  panel.innerHTML = `<div class="sheet-handle"></div>${bodyHTML}`;
  appElement.appendChild(panel);

  let closed = false;
  let disposed = false;
  let finished = false;
  let resourcesStopped = false;
  let openingFrame: number | undefined;
  let visibleFrame: number | undefined;
  let fallback: number | undefined;

  function stopResources(): void {
    if (resourcesStopped) return;
    resourcesStopped = true;
    if (openingFrame !== undefined) cancelAnimationFrame(openingFrame);
    if (visibleFrame !== undefined) cancelAnimationFrame(visibleFrame);
    scrim.removeEventListener("click", close);
    disposeSwipe();
    disposeViewport();
    onDispose?.();
  }

  function finish(): void {
    if (finished) return;
    finished = true;
    window.clearTimeout(fallback);
    panel.removeEventListener("transitionend", onTransitionEnd);
    panel.remove();
    scrim.remove();
    if (!disposed) onClose?.();
  }

  function onTransitionEnd(event: TransitionEvent): void {
    if (event.target === panel && event.propertyName === "transform") finish();
  }

  function close(): void {
    if (closed) return;
    closed = true;
    const visible = panel.classList.contains("bottom-sheet--visible");
    panel.inert = true;
    scrim.inert = true;
    stopResources();
    if (disposed) return;
    // A sheet closed before its opening frame, or with no transition, emits no end event.
    fallback = window.setTimeout(finish, 350);
    panel.addEventListener("transitionend", onTransitionEnd);
    panel.classList.remove("bottom-sheet--visible");
    scrim.classList.remove("scrim-visible");
    if (!visible) finish();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    closed = true;
    panel.inert = true;
    scrim.inert = true;
    stopResources();
    finish();
  }

  scrim.addEventListener("click", close);
  const disposeSwipe = wireSwipeDownDismiss(panel, close);
  const disposeViewport = size === "full" ? wireVisualViewportOverlay(panel) : () => {};

  openingFrame = requestAnimationFrame(() => {
    openingFrame = undefined;
    if (closed) return;
    visibleFrame = requestAnimationFrame(() => {
      visibleFrame = undefined;
      if (closed) return;
      scrim.classList.add("scrim-visible");
      panel.classList.add("bottom-sheet--visible");
    });
  });

  onMount?.(panel, scrim, close);
  return { panel, scrim, close, dispose };
}

function isScrolledDown(target: Element, boundary: HTMLElement): boolean {
  let current: Element | null = target;
  while (current) {
    if (current.scrollTop > 0) return true;
    if (current === boundary) break;
    current = current.parentElement;
  }
  return false;
}

/** Wires swipe-down dismissal from the handle, pane header, or sheet body when scrolled to the top. */
export function wireSwipeDownDismiss(
  panel: HTMLElement,
  onDismiss: BottomSheetClose,
  threshold = 80,
): () => void {
  let startY: number | null = null;
  let startX: number | null = null;
  let axis: "dismiss" | "other" | null = null;

  const reset = (): void => {
    if (startY === null) return;
    delete panel.dataset.dragging;
    panel.style.transform = "";
    startY = null;
    startX = null;
    axis = null;
  };

  const onTouchStart = (event: TouchEvent): void => {
    if (event.touches.length !== 1) return;
    const target = event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;
    if (!target) return;
    const alwaysAllow = Boolean(target.closest(".sheet-handle, .pane-header"));
    if (!alwaysAllow && isScrolledDown(target, panel)) return;
    const touch = event.touches[0];
    if (!touch) return;

    startY = touch.clientY;
    startX = touch.clientX;
    axis = null;
  };

  const onTouchMove = (event: TouchEvent): void => {
    if (startY === null || startX === null) return;
    const touch = event.touches[0];
    if (!touch) return;

    const deltaY = touch.clientY - startY;
    const deltaX = touch.clientX - startX;
    if (!axis) {
      if (Math.abs(deltaY) < 4 && Math.abs(deltaX) < 4) return;
      axis = deltaY > Math.abs(deltaX) ? "dismiss" : "other";
      if (axis === "dismiss") panel.dataset.dragging = "";
    }
    if (axis !== "dismiss") return;
    if (event.cancelable) event.preventDefault();
    panel.style.transform = `translateY(${Math.max(0, deltaY)}px)`;
  };

  const onTouchEnd = (event: TouchEvent): void => {
    if (startY === null) return;
    const touch = event.changedTouches[0];
    const deltaY = touch ? touch.clientY - startY : 0;
    const shouldDismiss = axis === "dismiss" && deltaY >= threshold;
    reset();
    if (shouldDismiss) onDismiss();
  };

  panel.addEventListener("touchstart", onTouchStart, { passive: true });
  panel.addEventListener("touchmove", onTouchMove, { passive: false });
  panel.addEventListener("touchend", onTouchEnd, { passive: true });
  panel.addEventListener("touchcancel", reset, { passive: true });
  return () => {
    panel.removeEventListener("touchstart", onTouchStart);
    panel.removeEventListener("touchmove", onTouchMove);
    panel.removeEventListener("touchend", onTouchEnd);
    panel.removeEventListener("touchcancel", reset);
    reset();
  };
}

const KEYBOARD_INTRUSION_PX = 80;

/**
 * Pins full-height sheets to the visual viewport top when a soft keyboard opens
 * on iOS Safari, keeping the sheet top fixed while offsetting bottom content
 * above the keyboard via `--keyboard-inset`.
 */
function wireVisualViewportOverlay(panel: HTMLElement): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};

  const clear = (): void => {
    panel.style.top = "";
    panel.style.removeProperty("--keyboard-inset");
  };

  const sync = (): void => {
    const offsetTop = Math.max(0, Math.round(vv.offsetTop));
    const heightDelta = Math.round(window.innerHeight - vv.height);
    if (offsetTop > 0 || heightDelta > KEYBOARD_INTRUSION_PX) {
      if ((window.scrollY !== 0 || window.scrollX !== 0) && typeof window.scrollTo === "function") {
        window.scrollTo(0, 0);
      }
      const hostHeight = panel.parentElement?.clientHeight || window.innerHeight;
      const inset = Math.max(0, Math.round(hostHeight - vv.height - vv.offsetTop));
      panel.style.top = `calc(${offsetTop}px + max(env(safe-area-inset-top, 0px), 44px))`;
      panel.style.setProperty("--keyboard-inset", `${inset}px`);
    } else {
      clear();
    }
  };

  vv.addEventListener("resize", sync);
  vv.addEventListener("scroll", sync);
  sync();
  return () => {
    vv.removeEventListener("resize", sync);
    vv.removeEventListener("scroll", sync);
    clear();
  };
}
