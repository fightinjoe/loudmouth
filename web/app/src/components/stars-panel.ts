import { openBottomSheet, type BottomSheetHandle } from "./bottom-sheet";
import { renderCardRow } from "./card";
import { icon } from "./icon";
import { mountEmbeddedReview } from "./review-panel";
import {
  toggleCardStar,
  toggleConversationStar,
  toggleExchangeStar,
} from "../js/db";
import type { Deck, Group, LibraryEntry } from "../js/library-types";
import {
  entryContextLabel,
  getStarredCollection,
  getTopics,
  starsLabel,
  type TabSection,
  type Topic,
} from "../js/phrasebook-tabs";
import { cancel as cancelSpeech, speak, speakAll, ttsText } from "../js/tts";
import { escapeHTML } from "../js/utils";
import { groupLabelAria, groupStarAria, phrasebookColor } from "../panes/content-pane-render";
import { nextGroupState, setGroupState } from "../panes/content-pane";

const SWIPE_WIDTH = 148;
const SWIPE_THRESHOLD = 44;
const SWIPED_CLASS = "card-row-wrapper--swiped";

export interface StarsPanelCallbacks {
  onCardStarChanged: (patch: { deckId: string; cardId: string; starredAt: string | null }) => void;
  onGroupStarChanged: (patch: { deckId: string; groupId: string; exchangeId?: string; starredAt: string | null }) => void;
  onOpenInContext: (entryKey: string) => void;
}

function renderStarsGroupActions(section: TabSection): string {
  if (section.kind !== "exchange" && section.kind !== "conversation") return "";
  const key = escapeHTML(section.key);
  const title = escapeHTML(section.title);
  const kind = section.kind;
  const isStarred = section.starredAt != null;
  const exchangeAttr = kind === "exchange" ? ` data-exchange-id="${escapeHTML(section.exchangeId)}"` : "";
  return `<div class="book-group-actions">
    <button type="button" class="book-group-star tappable" data-action="stars/star-section"
      data-section-key="${key}" data-group-id="${escapeHTML(section.groupId)}"${exchangeAttr}
      data-section-kind="${kind}" data-selected="${isStarred}" aria-pressed="${isStarred}"
      aria-label="${escapeHTML(groupStarAria(kind, section.title, isStarred))}">${icon(isStarred ? "star-fill" : "star")}</button>
    <button type="button" class="book-group-speak tappable" data-action="stars/speak-section"
      data-section-key="${key}" aria-label="Play ${kind}: ${title}">${icon("sound")}</button>
  </div>`;
}

function renderStarsSection(
  section: TabSection,
  readingDisplay: Deck["readingDisplay"],
  topics: readonly Topic[],
): string {
  const key = escapeHTML(section.key);
  const title = escapeHTML(section.title);
  const cardsId = escapeHTML(`stars-cards-${encodeURIComponent(section.key)}`);
  let rowsHtml = "";
  if (section.kind === "exchange") {
    rowsHtml = section.turns.map((turn) => {
      const speaker = turn[0].occurrence?.speaker ?? "you";
      const label = `${speaker === "you" ? "You" : "Partner"}${turn.length > 1 ? `, ${turn.length} alternatives` : ""}`;
      const turnRows = turn.map((entry, index) => renderCardRow(entry, readingDisplay, {
        conversation: true,
        optionSeparator: index > 0,
        trayMode: "starred-actions",
        rowAction: "stars/speak-card",
        speakAction: "stars/speak-card",
      })).join("");
      return `<div class="card-turn" data-speaker="${speaker}" role="group" aria-label="${label}">${turnRows}</div>`;
    }).join("");
  } else if (section.kind === "conversation") {
    rowsHtml = section.entries.map((entry) => renderCardRow(entry, readingDisplay, {
      conversation: true,
      trayMode: "starred-actions",
      rowAction: "stars/speak-card",
      speakAction: "stars/speak-card",
    })).join("");
  } else {
    rowsHtml = section.entries.map((entry) => renderCardRow(entry, readingDisplay, {
      conversation: false,
      contextLabel: entryContextLabel(entry, topics),
      trayMode: "starred-actions",
      rowAction: "stars/speak-card",
      speakAction: "stars/speak-card",
    })).join("");
  }

  return `<section class="book-group" data-section-key="${key}" data-group-state="expanded">
    <div class="book-group-heading">
      <h3 class="book-group-title"><button type="button" class="book-group-label" data-action="stars/toggle-section"
        aria-expanded="true" aria-controls="${cardsId}" aria-label="${escapeHTML(groupLabelAria(section.title, "expanded"))}"><span data-region="section-title">${title}</span>${icon("chevron-down", { className: "book-group-icon book-group-chevron" })}</button></h3>
      ${renderStarsGroupActions(section)}
    </div>
    <div class="book-group-body">
      <div class="card-stack" id="${cardsId}">${rowsHtml}</div>
    </div>
  </section>`;
}

function renderStarsSectionsHtml(
  sections: readonly TabSection[],
  readingDisplay: Deck["readingDisplay"],
  topics: readonly Topic[],
): string {
  return sections.map((section) => renderStarsSection(section, readingDisplay, topics)).join("");
}

function renderShell(count: number, hasReviewable: boolean, sectionsHtml: string): string {
  const title = starsLabel(count);
  return `
    <div class="stars-panel-inner flex-col flex-1 min-h-0" data-stars-mode="words" data-empty="${count === 0}">
      <header class="pane-header stars-header">
        <div class="stars-header-leading">
          <button type="button" class="icon-button stars-back-button tappable" data-action="stars/close" aria-label="Back to phrasebook">
            ${icon("back")}
          </button>
        </div>
        <h2 class="pane-header-title stars-header-title" data-region="stars-title">${escapeHTML(title)}</h2>
        <div class="stars-header-trailing">
          <button type="button" class="stars-mode-switch tappable" role="switch" data-action="stars/toggle-mode"
            data-region="stars-mode-switch" aria-checked="false" aria-label="Review cards"${hasReviewable ? "" : " disabled"}>
            <span class="stars-mode-switch-thumb" aria-hidden="true"></span>
            <span class="stars-mode-switch-icon stars-mode-switch-icon--words" aria-hidden="true">${icon("notes", { size: "sm" })}</span>
            <span class="stars-mode-switch-icon stars-mode-switch-icon--cards" aria-hidden="true">${icon("review", { size: "sm" })}</span>
          </button>
        </div>
      </header>
      <p class="stars-inline-error fg-danger" data-region="stars-error" role="alert" hidden></p>
      <div class="stars-words-view flex-col flex-1 min-h-0" data-region="stars-words-view">
        <div class="stars-list-scroll flex-1 min-h-0 overflow-y-auto" data-region="stars-scroll">
          <div class="book-sections" data-region="stars-sections">${sectionsHtml}</div>
          <p class="stars-empty fg-secondary">No starred cards.</p>
        </div>
      </div>
      <div class="stars-review-view flex-col flex-1 min-h-0" data-region="stars-review-view"></div>
    </div>
  `;
}

/**
 * Opens the full-height Stars action pane for a stored phrasebook.
 * Switches in-place between the starred Words list (switch OFF) and the
 * existing Review flashcard interface (switch ON).
 */
export function openStarsPanel(
  appElement: HTMLElement,
  deck: Deck,
  initialCards: readonly LibraryEntry[],
  initialGroups: readonly Group[],
  callbacks: StarsPanelCallbacks,
  onDismiss: () => void,
): BottomSheetHandle {
  let cards = [...initialCards];
  let groups = [...initialGroups];
  let mode: "words" | "review" = "words";
  let disposed = false;
  let disposeReview: (() => void) | null = null;
  let activeSwiped: HTMLElement | null = null;
  const listeners = new AbortController();

  const initialCollection = getStarredCollection(cards, groups);
  const initialTopics = getTopics(cards, groups);
  const initialSectionsHtml = renderStarsSectionsHtml(
    initialCollection.sections,
    deck.readingDisplay,
    initialTopics,
  );

  function stopReview(): void {
    if (!disposeReview) return;
    disposeReview();
    disposeReview = null;
  }

  function resetReveal(): void {
    if (!activeSwiped) return;
    activeSwiped.classList.remove(SWIPED_CLASS);
    const row = activeSwiped.querySelector<HTMLElement>(".card-row");
    if (row) row.style.transform = "";
    activeSwiped = null;
  }

  const sheet = openBottomSheet(appElement, {
    kind: "stars",
    size: "full",
    bodyHTML: renderShell(initialCollection.count, initialCollection.reviewableCards.length > 0, initialSectionsHtml),
    onClose: onDismiss,
    onDispose: () => {
      disposed = true;
      cancelSpeech();
      stopReview();
      listeners.abort();
      resetReveal();
    },
    onMount: (panel, _scrim, close) => {
      panel.dataset.phrasebookColor = phrasebookColor(deck);
      bind(panel, close);
    },
  });

  return sheet;

  function speakEntry(entry: LibraryEntry): void {
    speak(
      entry.card.type === "chunk" ? entry.card.source.snapshot.text : ttsText(entry.card),
      entry.card.lang,
    );
  }

  function showError(panel: HTMLElement, message: string | null): void {
    const el = panel.querySelector<HTMLElement>('[data-region="stars-error"]');
    if (!el) return;
    el.textContent = message ?? "";
    el.hidden = message === null;
  }

  function syncUI(panel: HTMLElement): void {
    if (disposed) return;
    const collection = getStarredCollection(cards, groups);
    const topics = getTopics(cards, groups);
    const inner = panel.querySelector<HTMLElement>(".stars-panel-inner");
    const titleEl = panel.querySelector<HTMLElement>('[data-region="stars-title"]');
    const switchEl = panel.querySelector<HTMLButtonElement>('[data-region="stars-mode-switch"]');
    const sectionsEl = panel.querySelector<HTMLElement>('[data-region="stars-sections"]');
    const reviewView = panel.querySelector<HTMLElement>('[data-region="stars-review-view"]');
    if (!inner || !titleEl || !switchEl || !sectionsEl || !reviewView) return;

    const hasReviewable = collection.reviewableCards.length > 0;
    if (mode === "review" && !hasReviewable) {
      mode = "words";
      stopReview();
    }

    titleEl.textContent = starsLabel(collection.count);
    inner.dataset.empty = String(collection.count === 0);
    inner.dataset.starsMode = mode;
    switchEl.disabled = !hasReviewable;
    switchEl.setAttribute("aria-checked", String(mode === "review"));
    switchEl.setAttribute("aria-label", mode === "review" ? "Switch to starred words" : "Review cards");

    // Preserve collapsed/expanded section states across removals.
    const collapsedKeys = new Set<string>();
    sectionsEl.querySelectorAll<HTMLElement>('.book-group[data-group-state="collapsed"]').forEach((group) => {
      if (group.dataset.sectionKey) collapsedKeys.add(group.dataset.sectionKey);
    });
    const scrollEl = panel.querySelector<HTMLElement>('[data-region="stars-scroll"]');
    const prevTop = scrollEl?.scrollTop ?? 0;

    resetReveal();
    sectionsEl.innerHTML = renderStarsSectionsHtml(collection.sections, deck.readingDisplay, topics);
    sectionsEl.querySelectorAll<HTMLElement>(".book-group[data-section-key]").forEach((group) => {
      if (group.dataset.sectionKey && collapsedKeys.has(group.dataset.sectionKey)) {
        setGroupState(group, "collapsed");
      }
    });
    if (scrollEl) scrollEl.scrollTop = prevTop;
  }

  function setMode(panel: HTMLElement, nextMode: "words" | "review"): void {
    const collection = getStarredCollection(cards, groups);
    if (nextMode === "review" && collection.reviewableCards.length === 0) return;
    if (nextMode === mode) return;
    cancelSpeech();
    resetReveal();
    mode = nextMode;
    const reviewView = panel.querySelector<HTMLElement>('[data-region="stars-review-view"]');
    if (mode === "review" && reviewView) {
      stopReview();
      disposeReview = mountEmbeddedReview(reviewView, deck, collection.reviewableCards);
    } else {
      stopReview();
    }
    syncUI(panel);
  }

  function wireRowSwipe(wordsView: HTMLElement, signal: AbortSignal): void {
    let startX: number | null = null;
    let startY: number | null = null;
    let axis: "h" | "v" | null = null;
    let targetWrapper: HTMLElement | null = null;
    let moved = false;

    const clearDrag = (): void => {
      const row = targetWrapper?.querySelector<HTMLElement>(".card-row");
      if (row) {
        delete row.dataset.dragging;
        row.style.transform = "";
      }
      targetWrapper = null;
      startX = null;
      startY = null;
      axis = null;
      moved = false;
    };

    const begin = (target: EventTarget | null, x: number, y: number): void => {
      if (targetWrapper) clearDrag();
      const el = target instanceof Element ? target : null;
      const wrapper = el?.closest<HTMLElement>(".card-row-wrapper--stars-actions");
      if (!wrapper || el?.closest(".card-row-tray")) return;
      const row = wrapper.querySelector<HTMLElement>(".card-row");
      if (!row) return;
      targetWrapper = wrapper;
      startX = x;
      startY = y;
      axis = null;
      moved = false;
    };

    const move = (x: number, y: number, prevent: () => void): void => {
      if (!targetWrapper || startX === null || startY === null) return;
      const dx = x - startX;
      const dy = y - startY;
      const row = targetWrapper.querySelector<HTMLElement>(".card-row");
      if (!row) { clearDrag(); return; }
      if (!axis) {
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        axis = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
        if (axis !== "h") { clearDrag(); return; }
        row.dataset.dragging = "";
      }
      moved = true;
      prevent();
      const base = targetWrapper.classList.contains(SWIPED_CLASS) ? -SWIPE_WIDTH : 0;
      row.style.transform = `translateX(${Math.max(-SWIPE_WIDTH, Math.min(0, base + dx))}px)`;
    };

    const end = (x: number, isMouse: boolean): void => {
      const wrapper = targetWrapper;
      if (!wrapper || startX === null) return;
      const wasMoved = moved;
      if (axis === "h") {
        const base = wrapper.classList.contains(SWIPED_CLASS) ? -SWIPE_WIDTH : 0;
        if (base + x - startX < -SWIPE_THRESHOLD) {
          if (activeSwiped !== wrapper) resetReveal();
          wrapper.classList.add(SWIPED_CLASS);
          activeSwiped = wrapper;
        } else {
          wrapper.classList.remove(SWIPED_CLASS);
          if (activeSwiped === wrapper) activeSwiped = null;
        }
      }
      clearDrag();
      if (isMouse && wasMoved) {
        wordsView.dataset.suppressClick = "1";
        window.setTimeout(() => { delete wordsView.dataset.suppressClick; }, 60);
      }
    };

    wordsView.addEventListener("touchstart", (event) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (touch) begin(event.target, touch.clientX, touch.clientY);
    }, { passive: true, signal });
    wordsView.addEventListener("touchmove", (event) => {
      const touch = event.touches[0];
      if (touch) move(touch.clientX, touch.clientY, () => { if (event.cancelable) event.preventDefault(); });
    }, { passive: false, signal });
    wordsView.addEventListener("touchend", (event) => {
      const touch = event.changedTouches[0];
      if (touch) end(touch.clientX, false);
      else clearDrag();
    }, { passive: true, signal });
    wordsView.addEventListener("touchcancel", clearDrag, { passive: true, signal });

    // Mouse drag support for desktop/trackpad inspection alongside touch.
    wordsView.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      begin(event.target, event.clientX, event.clientY);
    }, { signal });
    window.addEventListener("mousemove", (event) => {
      if (!targetWrapper) return;
      move(event.clientX, event.clientY, () => event.preventDefault());
    }, { signal });
    window.addEventListener("mouseup", (event) => {
      if (!targetWrapper) return;
      end(event.clientX, true);
    }, { signal });
  }

  function bind(panel: HTMLElement, close: () => void): void {
    const { signal } = listeners;
    const wordsView = panel.querySelector<HTMLElement>('[data-region="stars-words-view"]');
    if (wordsView) wireRowSwipe(wordsView, signal);

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    }, { signal });

    panel.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (wordsView?.dataset.suppressClick && !target.closest(".card-row-tray")) return;

      // Tap on a swiped row outside its tray closes the tray first.
      if (activeSwiped && !target.closest(".card-row-tray")) {
        const clickedRow = target.closest(".card-row");
        resetReveal();
        if (clickedRow) return;
      }

      const actionEl = target.closest<HTMLElement>("[data-action]");
      if (!actionEl) return;
      const action = actionEl.dataset.action;

      if (action === "stars/close") {
        close();
        return;
      }

      if (action === "stars/toggle-mode") {
        setMode(panel, mode === "review" ? "words" : "review");
        return;
      }

      if (action === "stars/toggle-section") {
        const group = actionEl.closest<HTMLElement>(".book-group");
        if (group) setGroupState(group, nextGroupState(group.dataset.groupState));
        return;
      }

      if (action === "stars/speak-card") {
        const entry = cards.find((candidate) => candidate.key === actionEl.dataset.entryKey);
        if (entry) speakEntry(entry);
        return;
      }

      if (action === "stars/speak-section") {
        const sectionKey = actionEl.dataset.sectionKey;
        const section = getStarredCollection(cards, groups).sections.find((candidate) => candidate.key === sectionKey);
        if (section?.kind === "exchange") speakAll(section.turns.map((turn) => ttsText(turn[0].card)), deck.lang);
        else if (section?.kind === "conversation") speakAll(section.entries.map((entry) => ttsText(entry.card)), deck.lang);
        return;
      }

      if (action === "stars/in-context") {
        const entryKey = actionEl.dataset.entryKey;
        if (!entryKey) return;
        close();
        callbacks.onOpenInContext(entryKey);
        return;
      }

      if (action === "stars/remove-card") {
        const cardId = actionEl.dataset.cardId;
        if (!cardId || actionEl.getAttribute("aria-busy") === "true") return;
        actionEl.setAttribute("aria-busy", "true");
        showError(panel, null);
        void toggleCardStar(deck.id, { cardId }).then((result) => {
          if (disposed) return;
          cards = cards.map((entry) => entry.cardId === result.cardId && entry.membership
            ? { ...entry, membership: { ...entry.membership, starredAt: result.starredAt } }
            : entry);
          callbacks.onCardStarChanged({
            deckId: deck.id,
            cardId: result.cardId,
            starredAt: result.starredAt,
          });
          syncUI(panel);
        }).catch((error: unknown) => {
          if (disposed) return;
          actionEl.removeAttribute("aria-busy");
          showError(panel, error instanceof Error ? error.message : "The change could not be saved.");
        });
        return;
      }

      if (action === "stars/star-section") {
        const groupId = actionEl.dataset.groupId;
        const exchangeId = actionEl.dataset.exchangeId;
        const kind = actionEl.dataset.sectionKind;
        if (!groupId || (kind !== "exchange" && kind !== "conversation")) return;
        if (kind === "exchange" && !exchangeId) return;
        if (actionEl.getAttribute("aria-busy") === "true") return;
        actionEl.setAttribute("aria-busy", "true");
        showError(panel, null);
        const promise = kind === "exchange"
          ? toggleExchangeStar(deck.id, groupId, exchangeId!)
          : toggleConversationStar(deck.id, groupId);
        void promise.then((result) => {
          if (disposed) return;
          groups = groups.map((group) => {
            if (group.id !== groupId) return group;
            if (kind === "exchange") {
              return {
                ...group,
                exchanges: group.exchanges.map((exchange) =>
                  exchange.id === exchangeId ? { ...exchange, starredAt: result.starredAt } : exchange),
              };
            }
            return { ...group, conversationStarredAt: result.starredAt };
          });
          callbacks.onGroupStarChanged({
            deckId: deck.id,
            groupId: result.groupId,
            ...(kind === "exchange" ? { exchangeId } : {}),
            starredAt: result.starredAt,
          });
          syncUI(panel);
        }).catch((error: unknown) => {
          if (disposed) return;
          actionEl.removeAttribute("aria-busy");
          showError(panel, error instanceof Error ? error.message : "The change could not be saved.");
        });
      }
    }, { signal });
  }
}
