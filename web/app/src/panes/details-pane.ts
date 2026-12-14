import type {
  BreakdownRequest,
  BreakdownResponse,
} from "@catchphrase/card-schema";
import { cardIdentity } from "@catchphrase/card-schema";
import {
  renderExplanations,
  renderReadyBody,
  renderSource,
} from "../components/phrase-breakdown";
import { icon } from "../components/icon";
import {
  breakdownCandidates,
  candidateAt,
  cardRequest,
  readCache,
  writeCache,
} from "../js/phrase-breakdown";
import { db, getCards, toggleCardStar } from "../js/db";
import { getPhraseBreakdown } from "../js/phrasebook-api";
import { onRetryAllowed, retryAllowedAt, retryHeld } from "../js/retry-after";
import { cancel as cancelSpeech, speak, ttsText } from "../js/tts";
import { escapeHTML } from "../js/utils";
import type { AppHost, AppSlices, AppTransitions } from "../js/app-types";
import type {
  Deck,
  Group,
  LibraryEntry,
  ReadingDisplay,
} from "../js/library-types";

const MOTION_MS = 300;
/** Downward drag that dismisses the breakdown, as for the action pane's bottom sheet. */
const DISMISS_DRAG_PX = 80;
let requestSequence = 0;


export interface DetailsOpen {
  entry: LibraryEntry;
  deck?: Deck;
  group?: Group;
  opener: HTMLElement;
  readingDisplay?: ReadingDisplay;
  showEnglish?: boolean;
  showReadings?: boolean;
}

export interface TargetState {
  cardId?: string;
  starredAt: string | null;
  pending: boolean;
  error?: string;
}

interface DetailsBaseState {
  entry: LibraryEntry;
  deck?: Deck;
  group?: Group;
  opener: HTMLElement;
  readingDisplay: ReadingDisplay;
  showEnglish: boolean;
  showReadings: boolean;
  selectedIndex: number;
  requestId: number;
  targets: Record<string, TargetState>;
  /** Epoch milliseconds before which the server asked not to retry, from Retry-After. */
  retryAllowedAt: number | null;
}

export interface DetailsLoadingState extends DetailsBaseState {
  status: "loading";
  breakdown: null;
  error: null;
}

export interface DetailsErrorState extends DetailsBaseState {
  status: "error";
  breakdown: null;
  error: string;
}

export interface DetailsReadyState extends DetailsBaseState {
  status: "ready";
  breakdown: BreakdownResponse;
  error: null;
}

export type DetailsState =
  | DetailsLoadingState
  | DetailsErrorState
  | DetailsReadyState;
export type DetailsSlice = DetailsState | null;

const initialState: DetailsSlice = null;

function nextRequestId(): number {
  requestSequence += 1;
  return requestSequence;
}

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function contentChanged(
  next: AppSlices["content"],
  prev: AppSlices["content"],
): boolean {
  return next.deckId !== prev.deckId
    || next.deck !== prev.deck
    || next.browse !== prev.browse
    || next.tab !== prev.tab
    || next.editMode !== prev.editMode;
}

function readyState(
  slice: DetailsState,
  breakdown: BreakdownResponse,
): DetailsReadyState {
  return {
    ...slice,
    status: "ready",
    breakdown,
    error: null,
    retryAllowedAt: null,
    selectedIndex: 0,
    targets: {},
  };
}

const transitions: AppTransitions = {
  "details/open": (_slice, payload) => ({
    entry: payload.entry,
    ...(payload.deck === undefined ? {} : { deck: payload.deck }),
    ...(payload.group === undefined ? {} : { group: payload.group }),
    opener: payload.opener,
    readingDisplay: payload.readingDisplay ?? "reading",
    showEnglish: payload.showEnglish !== false,
    showReadings: payload.showReadings !== false,
    status: "loading",
    breakdown: null,
    error: null,
    retryAllowedAt: null,
    selectedIndex: 0,
    requestId: nextRequestId(),
    targets: {},
  }),
  "details/close": () => null,
  "details/retry": (slice) => {
    if (!slice || retryHeld(slice.retryAllowedAt)) return slice;
    if (slice.status === "error") {
      return {
        ...slice,
        status: "loading",
        error: null,
        retryAllowedAt: null,
        requestId: nextRequestId(),
      };
    }
    return slice;
  },
  "details/loaded": (slice, payload) => slice && slice.requestId === payload.requestId
    ? readyState(slice, payload.breakdown)
    : slice,
  "details/failed": (slice, payload) => {
    if (!slice || slice.requestId !== payload.requestId) return slice;
    return {
      ...slice,
      status: "error",
      breakdown: null,
      error: payload.error,
      retryAllowedAt: payload.retryAllowedAt ?? null,
    };
  },
  "details/select-part": (slice, payload) => {
    if (!slice || slice.status !== "ready"
      || !Number.isInteger(payload.index)
      || payload.index < 0
      || payload.index >= slice.breakdown.chunks.length
      || payload.index === slice.selectedIndex) {
      return slice;
    }
    return { ...slice, selectedIndex: payload.index };
  },
  "details/targets-resolved": (slice, payload) => {
    if (!slice || slice.status !== "ready" || slice.requestId !== payload.requestId) return slice;
    const targets: Record<string, TargetState> = {};
    for (const [identity, target] of Object.entries(payload.targets)) {
      const current = slice.targets[identity];
      targets[identity] = {
        ...target,
        pending: current?.pending ?? target.pending,
        ...(current?.error === undefined ? {} : { error: current.error }),
      };
    }
    return { ...slice, targets };
  },
  "details/target-pending": (slice, payload) => {
    if (!slice || slice.status !== "ready") return slice;
    const target = slice.targets[payload.identity];
    if (!target) return slice;
    return {
      ...slice,
      targets: {
        ...slice.targets,
        [payload.identity]: {
          ...target,
          pending: payload.pending,
          error: undefined,
        },
      },
    };
  },
  "details/target-failed": (slice, payload) => {
    if (!slice || slice.status !== "ready") return slice;
    const target = slice.targets[payload.identity];
    if (!target) return slice;
    return {
      ...slice,
      targets: {
        ...slice.targets,
        [payload.identity]: {
          ...target,
          pending: false,
          error: payload.error,
        },
      },
    };
  },
};

async function readTargetStates(slice: DetailsReadyState): Promise<Record<string, TargetState>> {
  const identities = [...new Set(
    breakdownCandidates(slice.breakdown).map((location) => location.identity),
  )];
  if (identities.length === 0) return {};
  const records = await db.cards.where("identityKey").anyOf(identities).toArray();
  const recordByIdentity = new Map(records.map((record) => [record.identityKey, record]));
  const deck = slice.deck;
  const memberships = deck
    ? await db.memberships.bulkGet(
        records.map((record): [string, string] => [deck.id, record.id]),
      )
    : [];
  const membershipByCard = new Map<string, NonNullable<(typeof memberships)[number]>>();
  for (const membership of memberships) {
    if (membership) membershipByCard.set(membership.cardId, membership);
  }
  return Object.fromEntries(identities.map((identity) => {
    const record = recordByIdentity.get(identity);
    const membership = record ? membershipByCard.get(record.id) : undefined;
    return [identity, {
      ...(record === undefined ? {} : { cardId: record.id }),
      starredAt: membership?.starredAt ?? null,
      pending: false,
    }];
  }));
}

const detailsPane = {
  namespace: "details",
  initialState,
  transitions,

  render(): string {
    return `<div id="details-layer" data-details-state="closed" data-details-view="loading" aria-hidden="true">
      <button type="button" class="details-scrim" data-action="details/close" tabindex="-1" aria-label="Close phrase breakdown"></button>
      <section class="details-surface" role="dialog" aria-modal="true" aria-label="Phrase breakdown">
        <div class="details-scroll">
          <div class="details-source" data-region="details-source"></div>
          <div class="details-body details-reveal" data-region="details-body"></div>
        </div>
        <button type="button" class="details-close details-reveal" data-action="details/close">Close</button>
      </section>
    </div>`;
  },

  bindEvents(rootEl: HTMLElement, host: AppHost): () => void {
    const { ui, delegate, stageEl } = host;
    if (!delegate || !stageEl) throw new Error("Details pane requires a delegate and stage");
    const surface = rootEl.querySelector<HTMLElement>(".details-surface");
    const scrollEl = rootEl.querySelector<HTMLElement>(".details-scroll");
    const sourceEl = rootEl.querySelector<HTMLElement>('[data-region="details-source"]');
    const bodyEl = rootEl.querySelector<HTMLElement>('[data-region="details-body"]');
    const closeEl = rootEl.querySelector<HTMLButtonElement>(".details-close");
    const appShell = stageEl.querySelector<HTMLElement>("#app-shell");
    if (!surface || !scrollEl || !sourceEl || !bodyEl || !closeEl) {
      throw new Error("Details pane is missing required elements");
    }

    let requestController: AbortController | null = null;
    let openingFrame: number | undefined;
    let visibleFrame: number | undefined;
    let closeTransitionEnd: ((event: TransitionEvent) => void) | null = null;
    let motionFallback: number | undefined;
    let lifecycle = 0;
    let targetResolution = 0;
    /** Vertical offset at the end of a dismissing drag, so closing slides from where the finger left it. */
    let releasedOffsetY = 0;
    let drag: { x: number; y: number; atTop: boolean; axis: "dismiss" | "other" | null } | null = null;

    /** Ends a drag. Easing back animates the offset away; otherwise it is dropped at once. */
    const resetDrag = (easeBack = false): void => {
      drag = null;
      if (!easeBack && surface.style.transform) {
        surface.style.transform = "";
        void surface.offsetWidth;
      }
      delete surface.dataset.dragging;
      surface.style.transform = "";
    };

    function reducedMotion(): boolean {
      return typeof matchMedia === "function"
        && matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    const cancelMotion = (): void => {
      if (openingFrame !== undefined) {
        cancelAnimationFrame(openingFrame);
        openingFrame = undefined;
      }
      if (visibleFrame !== undefined) {
        cancelAnimationFrame(visibleFrame);
        visibleFrame = undefined;
      }
      if (closeTransitionEnd) {
        surface.removeEventListener("transitionend", closeTransitionEnd);
        closeTransitionEnd = null;
      }
      clearTimeout(motionFallback);
      motionFallback = undefined;
    };

    function setClosed(opener?: HTMLElement): void {
      rootEl.inert = true;
      if (appShell) appShell.inert = false;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      rootEl.dataset.detailsState = "closed";
      rootEl.setAttribute("aria-hidden", "true");
    }

    const beginOpen = (): void => {
      const token = ++lifecycle;
      releasedOffsetY = 0;
      resetDrag();
      cancelMotion();
      scrollEl.scrollTop = 0;
      rootEl.inert = false;
      rootEl.removeAttribute("aria-hidden");
      if (appShell) appShell.inert = true;
      if (reducedMotion()) {
        rootEl.dataset.detailsState = "open";
        closeEl.focus({ preventScroll: true });
        return;
      }
      // Lay out the sheet off-screen at translateY(100%) first, then flip to
      // "open" on a subsequent animation frame so the CSS transition slides it up.
      rootEl.dataset.detailsState = "opening";
      openingFrame = requestAnimationFrame(() => {
        openingFrame = undefined;
        if (token !== lifecycle || !ui.get("details")) return;
        visibleFrame = requestAnimationFrame(() => {
          visibleFrame = undefined;
          if (token !== lifecycle || !ui.get("details")) return;
          rootEl.dataset.detailsState = "open";
          if (!rootEl.contains(document.activeElement)) {
            closeEl.focus({ preventScroll: true });
          }
        });
      });
    };

    const beginClose = (slice: DetailsState): void => {
      const token = ++lifecycle;
      const startY = releasedOffsetY;
      const wasOpen = rootEl.dataset.detailsState === "open";
      releasedOffsetY = 0;
      cancelMotion();
      const finish = (): void => {
        if (token !== lifecycle || ui.get("details")) return;
        cancelMotion();
        resetDrag();
        setClosed(slice.opener);
      };
      if (reducedMotion() || !wasOpen) {
        resetDrag();
        finish();
        return;
      }
      if (startY > 0) {
        // Re-enable transitions while still at the drag release offset so
        // clearing the inline transform slides smoothly down from startY.
        drag = null;
        delete surface.dataset.dragging;
        void surface.offsetWidth;
      } else {
        resetDrag();
      }
      const onTransitionEnd = (event: TransitionEvent): void => {
        if (event.target === surface && event.propertyName === "transform") finish();
      };
      closeTransitionEnd = onTransitionEnd;
      surface.addEventListener("transitionend", onTransitionEnd);
      motionFallback = window.setTimeout(finish, MOTION_MS + 80);
      rootEl.dataset.detailsState = "closing";
      if (startY > 0) surface.style.transform = "";
    };

    function closeImmediately(): void {
      if (ui.get("details")) ui.transition("details/close");
      ++lifecycle;
      ++targetResolution;
      releasedOffsetY = 0;
      resetDrag();
      cancelMotion();
      setClosed();
    }

    function syncTargetControls(slice: DetailsReadyState): void {
      rootEl.querySelectorAll<HTMLButtonElement>(".details-target-star").forEach((button) => {
        const identity = button.dataset.targetIdentity;
        if (!identity) return;
        const target = slice.targets[identity];
        const starred = target?.starredAt != null;
        button.disabled = !target || target.pending;
        button.setAttribute("aria-pressed", String(starred));
        button.dataset.selected = String(starred);
        if (!target || target.pending) button.setAttribute("aria-busy", "true");
        else button.removeAttribute("aria-busy");
        const kind = button.dataset.targetKind;
        const chunkIndex = Number(button.dataset.chunkIndex);
        const wordIndex = button.dataset.wordIndex === undefined
          ? undefined
          : Number(button.dataset.wordIndex);
        const candidate = (kind === "word" || kind === "chunk")
          ? candidateAt(slice.breakdown, chunkIndex, kind, wordIndex)
          : null;
        if (candidate) {
          button.setAttribute(
            "aria-label",
            `${starred ? "Unstar" : "Star"}: ${candidate.card.translation}`,
          );
        }
        button.innerHTML = icon(starred ? "star-fill" : "star");
      });
      rootEl.querySelectorAll<HTMLElement>(".details-target-error").forEach((element) => {
        const error = element.dataset.targetIdentity
          ? slice.targets[element.dataset.targetIdentity]?.error
          : undefined;
        element.textContent = error ?? "";
        element.hidden = !error;
      });
    }

    // Retry stays disabled while the server's Retry-After wait runs.
    let cancelRetryRelease: (() => void) | undefined;
    function syncRetryHold(slice: DetailsState): void {
      cancelRetryRelease?.();
      const held = retryHeld(slice.retryAllowedAt);
      rootEl.querySelectorAll<HTMLButtonElement>('[data-action="details/retry"]').forEach((button) => {
        button.disabled = held;
      });
      cancelRetryRelease = onRetryAllowed(slice.retryAllowedAt, () => {
        const current = ui.get("details");
        if (current) syncRetryHold(current);
      });
    }

    function syncReady(slice: DetailsReadyState, renderTeaching: boolean): void {
      rootEl.querySelectorAll<HTMLElement>(".details-phrase-part").forEach((part) => {
        part.setAttribute(
          "aria-pressed",
          String(Number(part.dataset.index) === slice.selectedIndex),
        );
      });
      const shown = [slice.breakdown.chunks[slice.selectedIndex]];
      const explanations = rootEl.querySelector<HTMLElement>("#details-explanations");
      if (renderTeaching && explanations) {
        explanations.innerHTML = renderExplanations(slice, shown);
      }
      syncTargetControls(slice);
    }

    async function resolveTargets(slice: DetailsReadyState): Promise<void> {
      const token = ++targetResolution;
      let targets: Record<string, TargetState>;
      try {
        targets = await readTargetStates(slice);
      } catch (error) {
        const message = messageFrom(error, "Saved star state could not be loaded.");
        targets = Object.fromEntries(
          [...new Set(
            breakdownCandidates(slice.breakdown).map((location) => location.identity),
          )].map((identity) => [identity, {
            starredAt: null,
            pending: false,
            error: message,
          }]),
        );
      }
      const current = ui.get("details");
      if (token !== targetResolution
        || current?.status !== "ready"
        || current.requestId !== slice.requestId
        || current.breakdown !== slice.breakdown
        || current.entry !== slice.entry) {
        return;
      }
      ui.transition("details/targets-resolved", {
        requestId: slice.requestId,
        targets,
      });
    }

    const unsubRender = ui.subscribe("details", (next, prev) => {
      if (!next) {
        cancelRetryRelease?.();
        cancelRetryRelease = undefined;
        if (prev) beginClose(prev);
        return;
      }
      const focused = rootEl.contains(document.activeElement)
        ? document.activeElement
        : null;
      rootEl.dataset.detailsView = next.status;
      const newBreakdown = next.status === "ready"
        && (prev?.status !== "ready" || next.breakdown !== prev.breakdown);
      const replaceBody = !prev
        || next.entry !== prev.entry
        || next.status !== prev.status
        || newBreakdown;
      if (replaceBody) {
        sourceEl.innerHTML = renderSource(next);
        if (next.status === "loading") {
          bodyEl.innerHTML = '<div class="details-notice" role="status" aria-live="polite"><span class="details-spinner" aria-hidden="true"></span><strong>Breaking down this phrase…</strong></div>';
        } else if (next.status === "error") {
          bodyEl.innerHTML = `<div class="details-notice details-error" role="alert">
            <strong>The phrase breakdown couldn’t be generated.</strong>
            <span>${escapeHTML(next.error)}</span>
            <button type="button" data-action="details/retry">Retry</button>
          </div>`;
        } else {
          bodyEl.innerHTML = renderReadyBody(next);
        }
      }
      if (next.status === "ready") {
        const selectionChanged = newBreakdown
          || prev?.status !== "ready"
          || next.selectedIndex !== prev.selectedIndex;
        syncReady(next, selectionChanged);
        if (newBreakdown) void resolveTargets(next);
      }
      syncRetryHold(next);
      if (focused instanceof HTMLElement
        && (!focused.isConnected || focused.closest("[hidden], [inert]"))) {
        closeEl.focus({ preventScroll: true });
      }
      if (!prev || next.entry !== prev.entry) beginOpen();
    });

    let cardsRefresh = 0;
    const unsubRequest = ui.subscribe("details", (next, prev) => {
      if (!next) {
        if (prev) cancelSpeech();
        requestController?.abort();
        requestController = null;
        ++targetResolution;
        ++cardsRefresh;
        return;
      }
      const shouldLoad = next.status === "loading"
        && (prev?.status !== "loading" || next.requestId !== prev.requestId);
      if (!shouldLoad) return;

      requestController?.abort();
      const controller = new AbortController();
      requestController = controller;
      const requestId = next.requestId;
      let request: BreakdownRequest;
      try {
        request = cardRequest(next.entry, next.deck, next.group);
      } catch (error) {
        requestController = null;
        ui.transition("details/failed", {
          requestId,
          error: messageFrom(error, "Invalid phrase breakdown request."),
        });
        return;
      }
      const deckId = next.deck?.id;
      const generate = (): Promise<BreakdownResponse> => {
        if (controller.signal.aborted) {
          return Promise.reject(new DOMException("Breakdown closed.", "AbortError"));
        }
        return getPhraseBreakdown({
          source: request.source,
          ...(request.context === undefined ? {} : { context: request.context }),
          signal: controller.signal,
        }).then((breakdown) => writeCache(request, breakdown, deckId));
      };
      const task = readCache(request).then((cached) => cached ?? generate());
      void task.then((breakdown) => {
        if (controller.signal.aborted || requestController !== controller) return;
        requestController = null;
        ui.transition("details/loaded", { requestId, breakdown });
      }).catch((error: unknown) => {
        if (controller.signal.aborted
          || requestController !== controller
          || isAbortError(error)) {
          return;
        }
        requestController = null;
        ui.transition("details/failed", {
          requestId,
          error: messageFrom(error, "The phrase breakdown could not be generated."),
          retryAllowedAt: retryAllowedAt(error),
        });
      });
    });

    async function toggleTarget(element: HTMLElement): Promise<void> {
      const slice = ui.get("details");
      if (slice?.status !== "ready" || !slice.deck) return;
      const identity = element.dataset.targetIdentity;
      const kind = element.dataset.targetKind;
      const chunkIndex = Number(element.dataset.chunkIndex);
      const wordIndex = element.dataset.wordIndex === undefined
        ? undefined
        : Number(element.dataset.wordIndex);
      if (!identity || (kind !== "word" && kind !== "chunk")
        || !Number.isInteger(chunkIndex)
        || (wordIndex !== undefined && !Number.isInteger(wordIndex))) {
        return;
      }
      const candidate = candidateAt(slice.breakdown, chunkIndex, kind, wordIndex);
      if (!candidate || cardIdentity(candidate.card) !== identity
        || !slice.targets[identity] || slice.targets[identity].pending) {
        return;
      }

      const deckId = slice.deck.id;
      const entry = slice.entry;
      const breakdown = slice.breakdown;
      ui.transition("details/target-pending", { identity, pending: true });
      try {
        await toggleCardStar(deckId, candidate);
      } catch (error) {
        const current = ui.get("details");
        if (current?.status === "ready"
          && current.deck?.id === deckId
          && current.entry === entry
          && current.breakdown === breakdown) {
          ui.transition("details/target-failed", {
            identity,
            error: messageFrom(error, "The learning item could not be saved."),
          });
        }
        const failed = ui.get("details");
        if (failed?.status === "ready"
          && failed.deck?.id === deckId
          && failed.entry === entry
          && failed.breakdown === breakdown) {
          void resolveTargets(failed);
        }
        return;
      }

      let current = ui.get("details");
      if (current?.status !== "ready"
        || current.deck?.id !== deckId
        || current.entry !== entry
        || current.breakdown !== breakdown) {
        return;
      }
      ui.transition("details/target-pending", { identity, pending: false });

      const refreshToken = ++cardsRefresh;
      try {
        const cards = await getCards(deckId);
        const content = ui.get("content");
        current = ui.get("details");
        if (refreshToken === cardsRefresh
          && content.deckId === deckId
          && current?.status === "ready"
          && current.deck?.id === deckId
          && current.entry === entry
          && current.breakdown === breakdown) {
          ui.transition("content/cards-changed", { cards, deckId });
        }
      } catch {
        // The authoritative target refresh below can still show the committed star.
      }

      current = ui.get("details");
      if (current?.status === "ready"
        && current.deck?.id === deckId
        && current.entry === entry
        && current.breakdown === breakdown) {
        await resolveTargets(current);
      }
    }

    const actions: Array<readonly [
      string,
      (event: MouseEvent, element: HTMLElement) => void,
    ]> = [
      ["details/close", () => ui.transition("details/close")],
      ["details/retry", () => ui.transition("details/retry")],
      ["details/select-part", (_event, element) => {
        ui.transition("details/select-part", { index: Number(element.dataset.index) });
      }],
      ["details/play-audio", () => {
        const slice = ui.get("details");
        if (slice) speak(ttsText(slice.entry.card), slice.entry.card.lang);
      }],
      ["details/speak", (_event, element) => {
        const slice = ui.get("details");
        if (slice?.status !== "ready") return;
        const chunk = slice.breakdown.chunks[Number(element.dataset.chunkIndex)];
        const index = Number(element.dataset.itemIndex);
        const kind = element.dataset.speakKind;
        const spoken = kind === "word" ? chunk?.words[index]?.card
          : kind === "example" ? chunk?.examples?.[index]
          : chunk;
        if (!spoken) return;
        const lang = slice.entry.card.lang;
        speak(ttsText({
          lang,
          text: spoken.text,
          ...("reading" in spoken ? { reading: spoken.reading } : {}),
        }), lang);
      }],
      ["details/toggle-target", (_event, element) => {
        void toggleTarget(element);
      }],
    ];
    actions.forEach(([name, handler]) => delegate.register(name, handler));

    const onKeyDown = (event: KeyboardEvent): void => {
      if (rootEl.dataset.detailsState === "closed") return;
      if (event.key === "Escape") {
        event.preventDefault();
        ui.transition("details/close");
        return;
      }
      if (event.target instanceof HTMLElement
        && event.target.matches('.details-phrase-part[role="button"]')
        && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        event.target.click();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...surface.querySelectorAll<HTMLElement>(
        'button:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
      )].filter((element) => !element.closest("[hidden]") && !element.closest("[inert]"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    rootEl.addEventListener("keydown", onKeyDown);

    // Swipe down dismisses like Close, but only from the top of the scrolled
    // content, so dragging the body down while scrolled still scrolls it.
    const onTouchStart = (event: TouchEvent): void => {
      const touch = event.touches.item(0);
      if (rootEl.dataset.detailsState !== "open" || event.touches.length !== 1 || !touch) return;
      drag = { x: touch.clientX, y: touch.clientY, atTop: scrollEl.scrollTop <= 0, axis: null };
    };
    const onTouchMove = (event: TouchEvent): void => {
      const touch = event.touches.item(0);
      if (!drag || !touch) return;
      const deltaX = touch.clientX - drag.x;
      const deltaY = touch.clientY - drag.y;
      if (!drag.axis) {
        if (Math.abs(deltaX) < 4 && Math.abs(deltaY) < 4) return;
        drag.axis = drag.atTop && deltaY > Math.abs(deltaX) ? "dismiss" : "other";
        if (drag.axis === "dismiss") surface.dataset.dragging = "";
      }
      if (drag.axis !== "dismiss") return;
      event.preventDefault();
      surface.style.transform = `translateY(${Math.max(0, deltaY)}px)`;
    };
    const onTouchEnd = (event: TouchEvent): void => {
      const touch = event.changedTouches.item(0);
      const deltaY = drag && touch ? Math.max(0, touch.clientY - drag.y) : 0;
      const dismiss = drag?.axis === "dismiss" && !!touch && deltaY >= DISMISS_DRAG_PX;
      if (!dismiss) {
        resetDrag(true);
        return;
      }
      releasedOffsetY = deltaY;
      ui.transition("details/close");
    };
    const onTouchCancel = (): void => resetDrag(true);
    surface.addEventListener("touchstart", onTouchStart, { passive: true });
    surface.addEventListener("touchmove", onTouchMove, { passive: false });
    surface.addEventListener("touchend", onTouchEnd, { passive: true });
    surface.addEventListener("touchcancel", onTouchCancel, { passive: true });

    const unsubAction = ui.subscribe("action", (next) => {
      if (next && rootEl.dataset.detailsState !== "closed") closeImmediately();
    });
    const unsubShell = ui.subscribe("shell", (next, prev) => {
      if (prev && next.exposed !== prev.exposed
        && rootEl.dataset.detailsState !== "closed") {
        closeImmediately();
      }
    });
    const unsubContent = ui.subscribe("content", (next, prev) => {
      if (prev && contentChanged(next, prev)
        && rootEl.dataset.detailsState !== "closed") {
        closeImmediately();
      }
    });

    setClosed();
    return () => {
      ++lifecycle;
      ++targetResolution;
      requestController?.abort();
      cancelMotion();
      cancelRetryRelease?.();
      unsubRender();
      unsubRequest();
      unsubAction();
      unsubShell();
      unsubContent();
      rootEl.removeEventListener("keydown", onKeyDown);
      surface.removeEventListener("touchstart", onTouchStart);
      surface.removeEventListener("touchmove", onTouchMove);
      surface.removeEventListener("touchend", onTouchEnd);
      surface.removeEventListener("touchcancel", onTouchCancel);
      resetDrag();
      actions.forEach(([name]) => delegate.unregister(name));
      setClosed();
    };
  },
};

export default detailsPane;
