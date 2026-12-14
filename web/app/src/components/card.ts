import { readingSyllableMismatches } from "@catchphrase/card-schema";
import type { Lang, ReadingToken } from "@catchphrase/card-schema";
import type { LibraryEntry, ReadingDisplay } from "../js/library-types";
import { japaneseRomanization } from "../js/japanese-romanization";
import { ukrainianRomanization } from "../js/ukrainian-romanization";
import { escapeHTML } from "../js/utils";
import { icon } from "./icon";
import { renderSourceContext } from "./source-context";

export interface RenderCardRowOptions {
  conversation?: boolean;
  /** A later response option in the same turn: announced as "or", not drawn. */
  optionSeparator?: boolean;
  /** Hidden while its parent group is in the initial peek preview state. */
  peekOverflow?: boolean;
  /** Optional topic / word-family eyebrow rendered above the target (used in the Stars action pane). */
  contextLabel?: string;
  /** Swipe tray kind: default phrasebook star toggle or Stars action-pane In context + Remove actions. */
  trayMode?: "star" | "starred-actions";
  /** Click action on the card row itself. */
  rowAction?: string;
  /** Click action on the trailing speaker button. */
  speakAction?: string;
}

export interface CardCopy {
  /** Trusted target-language markup: escaped text, ruby, or highlighted source. */
  target: string;
  lang: string;
  translation: string;
  reading?: string;
  description?: string;
  /** The shown reading misses or adds a syllable (`readingSyllableMismatches`). */
  readingWarning?: boolean;
}

/** Shown under a target whose displayed reading fails the syllable check; the card is still usable. */
export function renderReadingWarning(show: boolean | undefined): string {
  return show ? '<span class="card-term-warning">Pronunciation may be incomplete</span>' : "";
}

/** True when a Chinese reading has a token whose pinyin cannot give one syllable per character. */
export function hasReadingMismatch(lang: Lang, reading: readonly ReadingToken[] | undefined): boolean {
  return readingSyllableMismatches(lang, reading).length > 0;
}

/** The text block shared by phrasebook rows and breakdown cards. */
export function renderCardCopy({ target, lang, translation, reading, description, readingWarning }: CardCopy): string {
  return `<span class="card-term-target fg-body" lang="${escapeHTML(lang)}">${target}</span>
    ${reading ? `<span class="card-term-reading">${escapeHTML(reading)}</span>` : ""}
    ${renderReadingWarning(readingWarning)}
    <span class="card-term-english">${escapeHTML(translation)}</span>
    ${description ? `<span class="card-term-definition">${escapeHTML(description)}</span>` : ""}`;
}

/**
 * Renders one joined library entry. The trailing control always speaks the
 * card; the row itself opens phrase details, or speaks any other card type.
 * Membership starring sits in a tray that a left swipe or keyboard focus reveals.
 */
export function renderCardRow(
  entry: LibraryEntry,
  readingDisplay: ReadingDisplay = "reading",
  {
    conversation = true,
    optionSeparator = false,
    peekOverflow = false,
    contextLabel,
    trayMode = "star",
    rowAction = "content/open-card",
    speakAction = "content/speak-card",
  }: RenderCardRowOptions = {},
): string {
  const { card, occurrence } = entry;
  const entryKey = escapeHTML(entry.key);
  const cardId = escapeHTML(entry.cardId);
  const translation = escapeHTML(card.translation);
  const isStarred = entry.membership?.starredAt != null;
  const speaker = conversation ? occurrence?.speaker : undefined;
  const contextHtml = contextLabel ? `<span class="starred-context">${escapeHTML(contextLabel)}</span>` : "";
  const copy = `${contextHtml}${renderCardContent(entry, readingDisplay)}`;
  const isStarsActions = trayMode === "starred-actions";
  const trayHtml = isStarsActions
    ? `<div class="card-row-tray card-row-tray--stars flex items-stretch">
        <button type="button" class="stars-tray-action stars-tray-action--context tappable"
          data-action="stars/in-context" data-entry-key="${entryKey}"
          aria-label="In context: ${translation}">${icon("open-in-full", { size: "sm" })}<span>In context</span></button>
        <button type="button" class="stars-tray-action stars-tray-action--remove tappable"
          data-action="stars/remove-card" data-entry-key="${entryKey}" data-card-id="${cardId}"
          aria-label="Remove from stars: ${translation}">${icon("delete", { size: "sm" })}<span>Remove</span></button>
      </div>`
    : entry.membership === undefined
      ? ""
      : `<div class="card-row-tray flex items-center">
        <button
          class="icon-button card-star tappable"
          data-action="content/star-card"
          data-entry-key="${entryKey}"
          data-card-id="${cardId}"
          aria-label="${isStarred ? "Unstar" : "Star"}: ${translation}"
          aria-pressed="${isStarred}"
          data-selected="${isStarred}"
        >${icon(isStarred ? "star-fill" : "star")}</button>
      </div>`;
  return `
    <div
      class="card-row-wrapper shrink-0 overflow-hidden${isStarsActions ? " card-row-wrapper--stars-actions" : ""}"
      ${speaker ? `data-speaker="${speaker}"` : ""}
      ${peekOverflow ? "data-peek-overflow" : ""}
      data-starred="${isStarred}"
      data-entry-key="${entryKey}"
      data-card-id="${cardId}"
    >
      ${trayHtml}
      <div class="card-row flex-row items-start tappable"
        data-action="${escapeHTML(rowAction)}"
        data-entry-key="${entryKey}"
        >
        <span class="card-corner-star" aria-hidden="true">${icon("star-fill")}</span>
        ${optionSeparator ? '<span class="card-option-separator">or</span>' : ""}
        ${card.type === "phrase" && rowAction === "content/open-card"
          ? `<button type="button" class="card-term flex-col flex-1 min-w-0"
              aria-label="Phrase details: ${translation}">${copy}</button>`
          : `<div class="card-term flex-col flex-1 min-w-0">${copy}</div>`}
        <button type="button" class="card-speak tappable shrink-0"
          data-action="${escapeHTML(speakAction)}"
          data-entry-key="${entryKey}"
          aria-label="Play pronunciation: ${translation}"
        >${icon("sound")}</button>
        <div class="card-row-reorder-handle shrink-0" aria-hidden="true">
          ${icon("reorder")}
        </div>
      </div>
    </div>
  `;
}

function renderCardContent(entry: LibraryEntry, readingDisplay: ReadingDisplay): string {
  const { card } = entry;
  const replacesScript = card.lang === "ja" || card.lang === "uk";
  const romanization = card.lang === "uk"
    ? (card.romanization ?? ukrainianRomanization(card.text))
    : card.lang === "ja"
      ? (card.romanization ?? japaneseRomanization(card))
      : card.romanization;
  const showRomanized = replacesScript
    && readingDisplay === "romanization"
    && romanization !== undefined;
  const hasRuby = !showRomanized
    && (card.lang === "ja" || readingDisplay === "reading")
    && card.reading !== undefined;
  const target = card.type === "chunk"
    ? renderSourceContext(card.source.snapshot, card.source.span, {
        showReadings: !showRomanized && readingDisplay === "reading",
        romanize: replacesScript && readingDisplay === "romanization",
      })
    : showRomanized
      ? escapeHTML(romanization)
      : hasRuby
        ? renderRuby(card.reading, card.lang)
        : escapeHTML(card.text);
  return renderCardCopy({
    target,
    lang: card.lang,
    translation: card.translation,
    reading: !replacesScript && !hasRuby && readingDisplay === "romanization" ? romanization : undefined,
    description: card.type === "word" ? card.definition : undefined,
    // A Chunk shows its whole source sentence with readings.
    readingWarning: card.type === "chunk"
      ? hasReadingMismatch(card.lang, card.source.snapshot.reading)
      : hasRuby && hasReadingMismatch(card.lang, card.reading),
  });
}

/**
 * Renders a ReadingToken array as safe HTML with ruby annotations. With `lang`, a token whose reading
 * misses or adds a syllable is marked `data-reading-mismatch`.
 */
export function renderRuby(tokens: readonly ReadingToken[] | undefined, lang?: Lang): string {
  if (!tokens) return "";
  const mismatches = new Set(lang === undefined ? [] : readingSyllableMismatches(lang, tokens));
  return tokens
    .map(([base, annotation], index) => {
      const escapedBase = escapeHTML(base);
      return annotation
        ? `<ruby${mismatches.has(index) ? " data-reading-mismatch" : ""}>${escapedBase}<rt>${escapeHTML(annotation)}</rt></ruby>`
        : escapedBase;
    })
    .join("");
}
