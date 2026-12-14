import type { Lang, Phrase, Word } from "@catchphrase/card-schema";
import { openBottomSheet } from "./bottom-sheet";
import type { BottomSheetClose, BottomSheetHandle } from "./bottom-sheet";
import { cancel as cancelSpeech, speak, ttsText } from "../js/tts";
import { applyCardOrder } from "../js/db";
import type { Deck, LibraryEntry } from "../js/library-types";
import { hasReadingMismatch, renderReadingWarning, renderRuby } from "./card";
import { LANG_FLAGS, LANG_NAMES } from "../js/lang";
import { icon } from "./icon";
import { renderPaneHeader, headerIconButton, headerTitle } from "./pane-header";
import { renderSourceContext } from "./source-context";
import { escapeHTML } from "../js/utils";

const SWIPE_THRESHOLD = 80;

type SwipeDirection = "left" | "right";
type SwipeAxis = "h" | "v";

interface ReviewState {
  index: number;
  revealed: boolean;
  reversed: boolean;
}

interface RenderedReviewEntry {
  promptHTML: string;
  answerHTML: string;
}

/**
 * Mounts the existing Review interface (direction toggle, flashcard, skeleton
 * press-and-hold peek, swipe advance, reveal & audio controls) into an embedded
 * container such as the Stars action pane's Cards mode.
 */
export function mountEmbeddedReview(
  container: HTMLElement,
  deck: Deck,
  cards: readonly LibraryEntry[],
): () => void {
  const ordered = applyCardOrder(cards, deck.order);
  const state: ReviewState = {
    index: 0,
    revealed: false,
    reversed: false,
  };
  let disposed = false;
  let disposeBinding = (): void => {};
  let entranceFrame: number | undefined;
  let entranceVisibleFrame: number | undefined;

  function stopBinding(): void {
    disposeBinding();
    if (entranceFrame !== undefined) cancelAnimationFrame(entranceFrame);
    if (entranceVisibleFrame !== undefined) cancelAnimationFrame(entranceVisibleFrame);
    entranceFrame = undefined;
    entranceVisibleFrame = undefined;
  }

  function setRevealAppearance(wrap: HTMLElement, revealed: boolean): void {
    wrap.dataset.revealed = String(revealed);
    const entry = ordered[state.index];
    if (!entry || entry.card.type !== "chunk" || state.reversed) return;
    const context = wrap.querySelector<HTMLElement>(
      '[data-region="review-chunk-context"]',
    );
    if (!context) return;
    context.innerHTML = renderSourceContext(
      entry.card.source.snapshot,
      entry.card.source.span,
      { mask: !revealed },
    );
  }

  function wirePeekReveal(wrap: HTMLElement | null): () => void {
    const skeleton = wrap?.querySelector<HTMLElement>(".review-answer-skeleton");
    if (!wrap || !skeleton) return () => {};

    let active = false;
    const end = (): void => {
      if (!active) return;
      active = false;
      if (!state.revealed) setRevealAppearance(wrap, false);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
      document.removeEventListener("mouseup", end);
    };

    const begin = (event: TouchEvent | MouseEvent): void => {
      if (state.revealed) return;
      if (event.cancelable) event.preventDefault();
      active = true;
      setRevealAppearance(wrap, true);
      document.addEventListener("touchend", end);
      document.addEventListener("touchcancel", end);
      document.addEventListener("mouseup", end);
    };

    skeleton.addEventListener("touchstart", begin, { passive: false });
    skeleton.addEventListener("mousedown", begin);
    return () => {
      end();
      skeleton.removeEventListener("touchstart", begin);
      skeleton.removeEventListener("mousedown", begin);
    };
  }

  function bind(): void {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };

    container
      .querySelector<HTMLElement>('[data-action="review/toggle-direction"]')
      ?.addEventListener("click", () => {
        cancelSpeech();
        state.reversed = !state.reversed;
        state.revealed = false;
        rerender();
      }, options);

    container
      .querySelector<HTMLElement>('[data-action="review/toggle-reveal"]')
      ?.addEventListener("click", () => {
        state.revealed = !state.revealed;
        rerender();
      }, options);

    container
      .querySelector<HTMLElement>('[data-action="review/play"]')
      ?.addEventListener("click", () => {
        const entry = ordered[state.index];
        if (!entry) return;
        if (entry.card.type === "chunk") {
          speak(entry.card.source.snapshot.text, entry.card.source.snapshot.lang);
          return;
        }
        speak(ttsText(entry.card), entry.card.lang);
      }, options);

    const disposePeek = wirePeekReveal(container.querySelector<HTMLElement>(".review-card-wrap"));
    const disposeSwipe = wireSwipeAdvance(
      container.querySelector<HTMLElement>(".review-card-wrap"),
      (direction) => {
        const next = state.index + (direction === "left" ? 1 : -1);
        if (next < 0 || next >= ordered.length) return;
        cancelSpeech();
        state.index = next;
        state.revealed = false;
        rerender(direction);
      },
    );
    disposeBinding = () => {
      listeners.abort();
      disposePeek();
      disposeSwipe();
    };
  }

  function rerender(enterDirection?: SwipeDirection): void {
    if (disposed) return;
    stopBinding();
    container.innerHTML = renderEmbeddedBody(ordered, state, deck.lang);
    bind();
    if (!enterDirection) return;

    const wrap = container.querySelector<HTMLElement>(".review-card-wrap");
    if (!wrap) return;
    wrap.classList.add(
      enterDirection === "left"
        ? "review-card-wrap--from-right"
        : "review-card-wrap--from-left",
    );
    entranceFrame = requestAnimationFrame(() => {
      entranceFrame = undefined;
      if (disposed) return;
      entranceVisibleFrame = requestAnimationFrame(() => {
        entranceVisibleFrame = undefined;
        if (disposed) return;
        wrap.classList.remove(
          "review-card-wrap--from-right",
          "review-card-wrap--from-left",
        );
      });
    });
  }

  rerender();

  return () => {
    if (disposed) return;
    disposed = true;
    cancelSpeech();
    stopBinding();
    container.innerHTML = "";
  };
}

/**
 * Opens the full-height reviewer over an already ordered, unique starred set.
 * The deck's session order is applied exactly once here.
 */
export function openReviewPanel(
  appElement: HTMLElement,
  deck: Deck,
  cards: LibraryEntry[],
  onDismiss: () => void,
): BottomSheetHandle {
  const ordered = applyCardOrder(cards, deck.order);
  const state: ReviewState = {
    index: 0,
    revealed: false,
    reversed: false,
  };
  let disposed = false;
  let disposeBinding = (): void => {};
  let entranceFrame: number | undefined;
  let entranceVisibleFrame: number | undefined;

  function stopBinding(): void {
    disposeBinding();
    if (entranceFrame !== undefined) cancelAnimationFrame(entranceFrame);
    if (entranceVisibleFrame !== undefined) cancelAnimationFrame(entranceVisibleFrame);
    entranceFrame = undefined;
    entranceVisibleFrame = undefined;
  }

  const sheet = openBottomSheet(appElement, {
    kind: "review",
    size: "full",
    bodyHTML: `<div class="review-panel-inner flex-col flex-1">${renderBody(ordered, state, deck.lang)}</div>`,
    onClose: onDismiss,
    onDispose: () => {
      disposed = true;
      cancelSpeech();
      stopBinding();
    },
    onMount: (panel, _scrim, close) => {
      bind(panel, close);
    },
  });

  return sheet;

  function rerender(enterDirection?: SwipeDirection): void {
    if (disposed) return;
    stopBinding();
    const inner = sheet.panel.querySelector<HTMLElement>(".review-panel-inner");
    if (!inner) return;
    inner.innerHTML = renderBody(ordered, state, deck.lang);
    bind(sheet.panel, sheet.close);
    if (!enterDirection) return;

    const wrap = inner.querySelector<HTMLElement>(".review-card-wrap");
    if (!wrap) return;
    wrap.classList.add(
      enterDirection === "left"
        ? "review-card-wrap--from-right"
        : "review-card-wrap--from-left",
    );
    entranceFrame = requestAnimationFrame(() => {
      entranceFrame = undefined;
      if (disposed) return;
      entranceVisibleFrame = requestAnimationFrame(() => {
        entranceVisibleFrame = undefined;
        if (disposed) return;
        wrap.classList.remove(
          "review-card-wrap--from-right",
          "review-card-wrap--from-left",
        );
      });
    });
  }

  function bind(panel: HTMLElement, close: BottomSheetClose): void {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    panel
      .querySelector<HTMLElement>('[data-action="review/close"]')
      ?.addEventListener("click", close, options);

    panel
      .querySelector<HTMLElement>('[data-action="review/toggle-direction"]')
      ?.addEventListener("click", () => {
        cancelSpeech();
        state.reversed = !state.reversed;
        state.revealed = false;
        rerender();
      }, options);

    panel
      .querySelector<HTMLElement>('[data-action="review/toggle-reveal"]')
      ?.addEventListener("click", () => {
        state.revealed = !state.revealed;
        rerender();
      }, options);

    panel
      .querySelector<HTMLElement>('[data-action="review/play"]')
      ?.addEventListener("click", () => {
        const entry = ordered[state.index];
        if (!entry) return;
        if (entry.card.type === "chunk") {
          speak(entry.card.source.snapshot.text, entry.card.source.snapshot.lang);
          return;
        }
        speak(ttsText(entry.card), entry.card.lang);
      }, options);

    const disposePeek = wirePeekReveal(panel.querySelector<HTMLElement>(".review-card-wrap"));
    const disposeSwipe = wireSwipeAdvance(
      panel.querySelector<HTMLElement>(".review-card-wrap"),
      (direction) => {
        const next = state.index + (direction === "left" ? 1 : -1);
        if (next < 0 || next >= ordered.length) return;
        cancelSpeech();
        state.index = next;
        state.revealed = false;
        rerender(direction);
      },
    );
    disposeBinding = () => {
      listeners.abort();
      disposePeek();
      disposeSwipe();
    };
  }

  function setRevealAppearance(wrap: HTMLElement, revealed: boolean): void {
    wrap.dataset.revealed = String(revealed);
    const entry = ordered[state.index];
    if (!entry || entry.card.type !== "chunk" || state.reversed) return;
    const context = wrap.querySelector<HTMLElement>(
      '[data-region="review-chunk-context"]',
    );
    if (!context) return;
    context.innerHTML = renderSourceContext(
      entry.card.source.snapshot,
      entry.card.source.span,
      { mask: !revealed },
    );
  }

  function wirePeekReveal(wrap: HTMLElement | null): () => void {
    const skeleton = wrap?.querySelector<HTMLElement>(".review-answer-skeleton");
    if (!wrap || !skeleton) return () => {};

    let active = false;
    const end = (): void => {
      if (!active) return;
      active = false;
      if (!state.revealed) setRevealAppearance(wrap, false);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
      document.removeEventListener("mouseup", end);
    };

    const begin = (event: TouchEvent | MouseEvent): void => {
      if (state.revealed) return;
      if (event.cancelable) event.preventDefault();
      active = true;
      setRevealAppearance(wrap, true);
      document.addEventListener("touchend", end);
      document.addEventListener("touchcancel", end);
      document.addEventListener("mouseup", end);
    };

    skeleton.addEventListener("touchstart", begin, { passive: false });
    skeleton.addEventListener("mousedown", begin);
    return () => {
      end();
      skeleton.removeEventListener("touchstart", begin);
      skeleton.removeEventListener("mousedown", begin);
    };
  }
}

function wireSwipeAdvance(
  element: HTMLElement | null,
  onCommit: (direction: SwipeDirection) => void,
): () => void {
  if (!element) return () => {};
  let startX: number | null = null;
  let startY: number | null = null;
  let axis: SwipeAxis | null = null;

  const reset = (): void => {
    delete element.dataset.dragging;
    element.style.transform = "";
    startX = null;
    startY = null;
    axis = null;
  };

  const onTouchStart = (event: TouchEvent): void => {
    const touch = event.touches[0];
    if (!touch) return;
    startX = touch.clientX;
    startY = touch.clientY;
    axis = null;
  };

  const onTouchMove = (event: TouchEvent): void => {
    if (startX === null || startY === null) return;
    const touch = event.touches[0];
    if (!touch) return;
    const deltaX = touch.clientX - startX;
    const deltaY = touch.clientY - startY;
    if (!axis) {
      if (Math.abs(deltaX) < 4 && Math.abs(deltaY) < 4) return;
      axis = Math.abs(deltaX) > Math.abs(deltaY) ? "h" : "v";
    }
    if (axis !== "h") return;
    element.dataset.dragging = "";
    element.style.transform = `translateX(${deltaX}px)`;
  };

  const onTouchEnd = (event: TouchEvent): void => {
    if (startX === null) return;
    const touch = event.changedTouches[0];
    const deltaX = (touch?.clientX ?? startX) - startX;
    const committedAxis = axis;
    reset();
    if (committedAxis === "h" && Math.abs(deltaX) >= SWIPE_THRESHOLD) {
      onCommit(deltaX < 0 ? "left" : "right");
    }
  };

  element.addEventListener("touchstart", onTouchStart, { passive: true });
  element.addEventListener("touchmove", onTouchMove, { passive: true });
  element.addEventListener("touchend", onTouchEnd, { passive: true });
  element.addEventListener("touchcancel", reset, { passive: true });
  return () => {
    element.removeEventListener("touchstart", onTouchStart);
    element.removeEventListener("touchmove", onTouchMove);
    element.removeEventListener("touchend", onTouchEnd);
    element.removeEventListener("touchcancel", reset);
    reset();
  };
}

function reviewTranslation(entry: LibraryEntry): string {
  if (entry.card.type === "phrase" && entry.occurrence) {
    return entry.occurrence.translation;
  }
  return entry.card.translation;
}

function renderTarget(card: Phrase | Word): string {
  const target = card.reading ? renderRuby(card.reading, card.lang) : escapeHTML(card.text);
  return `<span lang="${escapeHTML(card.lang)}">${target}</span>${renderReadingWarning(hasReadingMismatch(card.lang, card.reading))}`;
}

function renderSourceExamples(entry: LibraryEntry): string {
  if (entry.card.type !== "word" || entry.sources.length === 0) return "";
  return `
    <details class="review-source-examples">
      <summary class="review-source-examples-summary text-body2 fg-secondary">Source examples</summary>
      <div class="review-source-example-list flex-col">
        ${entry.sources.map((source) => `
          <div class="review-source-example flex-col">
            <div class="review-source-example-target text-body-lg fg-body">${renderSourceContext(source.snapshot, source.span)}</div>
            <div class="review-source-example-translation text-body2 fg-secondary">${escapeHTML(source.snapshot.translation)}</div>
          </div>
        `).join("")}
      </div>
    </details>
  `;
}

function renderChunkTeaching(entry: LibraryEntry): string {
  if (entry.card.type !== "chunk") return "";
  const { card } = entry;
  return `
    <dl class="review-chunk-teaching text-body1">
      <div>
        <dt class="fg-secondary">Role</dt>
        <dd class="fg-body">${escapeHTML(card.role)}</dd>
      </div>
      <div>
        <dt class="fg-secondary">Explanation</dt>
        <dd class="fg-body">${escapeHTML(card.explanation)}</dd>
      </div>
      <div>
        <dt class="fg-secondary">Source translation</dt>
        <dd class="fg-body">${escapeHTML(card.source.snapshot.translation)}</dd>
      </div>
    </dl>
  `;
}

function renderEntry(entry: LibraryEntry, state: ReviewState): RenderedReviewEntry {
  const { card } = entry;
  if (card.type === "chunk") {
    const context = renderSourceContext(card.source.snapshot, card.source.span, {
      mask: !state.reversed && !state.revealed,
    });
    const contextHTML = `<span class="review-chunk-context" data-region="review-chunk-context">${context}</span>`;
    const glossHTML = `<span class="review-chunk-gloss">${escapeHTML(card.translation)}</span>`;
    return {
      promptHTML: state.reversed ? contextHTML : `${glossHTML}${contextHTML}`,
      answerHTML: `${state.reversed ? `<div class="review-answer-primary">${escapeHTML(card.translation)}</div>` : ""}${renderChunkTeaching(entry)}`,
    };
  }

  const targetHTML = renderTarget(card);
  const translationHTML = escapeHTML(reviewTranslation(entry));
  const sourcesHTML = renderSourceExamples(entry);
  return {
    promptHTML: state.reversed ? targetHTML : translationHTML,
    answerHTML: `<div class="review-answer-primary">${state.reversed ? translationHTML : targetHTML}</div>${sourcesHTML}`,
  };
}

function renderReviewContent(
  ordered: readonly LibraryEntry[],
  state: ReviewState,
  deckLang: Lang,
): { directionToggle: string; stageHTML: string } | null {
  const entry = ordered[state.index];
  if (!entry) return null;

  const flag = LANG_FLAGS[deckLang];
  const promptLanguage = state.reversed ? LANG_NAMES[deckLang] : "English";
  const promptFlag = state.reversed ? flag : "🇬🇧";
  const answerLanguage = state.reversed ? "English" : LANG_NAMES[deckLang];
  const rendered = renderEntry(entry, state);

  const directionToggle = `<button class="review-direction-toggle flex items-center tappable" data-action="review/toggle-direction" aria-label="Toggle direction">
        <span class="review-direction-flag">${escapeHTML(promptFlag)}</span>
        <span class="review-direction-lang text-body2 fg-secondary">${escapeHTML(promptLanguage)}</span>
        ${icon("swap-vert", { size: "sm", className: "review-direction-icon" })}
      </button>`;

  const stageHTML = `
    <div class="review-card-wrap flex-1 flex-col items-center justify-center" data-revealed="${state.revealed}">
      <div class="review-card bg-surface flex-col items-center justify-center">
        <div class="review-prompt text-h2 fg-body">${rendered.promptHTML}</div>
      </div>
      <div class="review-answer-region">
        <div class="review-answer-skeleton flex-col" aria-hidden="true">
          <div class="review-skeleton-bar"></div>
          <div class="review-skeleton-bar review-skeleton-bar--short"></div>
        </div>
        <div class="review-answer text-card-title fg-accent">${rendered.answerHTML}</div>
      </div>
    </div>
    <div class="review-controls flex items-center justify-between">
      <button class="review-reveal-toggle flex items-center tappable" data-action="review/toggle-reveal" aria-label="Reveal answer">
        <span class="review-reveal-icon">${state.revealed ? icon("visibility-off", { size: "sm" }) : icon("visibility", { size: "sm" })}</span>
        <span class="review-reveal-label text-body2 fg-secondary">${escapeHTML(answerLanguage)}</span>
      </button>
      <button class="icon-button review-play" data-action="review/play" aria-label="Play audio">${icon("sound")}</button>
    </div>
  `;

  return { directionToggle, stageHTML };
}

function renderEmbeddedBody(
  ordered: readonly LibraryEntry[],
  state: ReviewState,
  deckLang: Lang,
): string {
  const content = renderReviewContent(ordered, state, deckLang);
  if (!content) {
    return `
      <div class="review-empty text-center fg-secondary flex-1 flex-col items-center justify-center">
        <p>No cards to review.</p>
      </div>
    `;
  }
  return `
    <div class="review-subbar flex items-center justify-end">${content.directionToggle}</div>
    ${content.stageHTML}
  `;
}

function renderBody(
  ordered: readonly LibraryEntry[],
  state: ReviewState,
  deckLang: Lang,
): string {
  const content = renderReviewContent(ordered, state, deckLang);
  if (!content) {
    return `
      ${renderPaneHeader({
        leading: headerIconButton("close", { action: "review/close", label: "Close" }),
        title: headerTitle("Review"),
      })}
      <div class="review-empty text-center fg-secondary flex-1 flex-col items-center justify-center">
        <p>No cards to review.</p>
      </div>
    `;
  }

  return `
    ${renderPaneHeader({
      leading: headerIconButton("close", { action: "review/close", label: "Close" }),
      title: '<span class="pane-header-title flex-1"></span>',
      trailing: content.directionToggle,
    })}
    ${content.stageHTML}
  `;
}
