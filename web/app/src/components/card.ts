import type { ReadingToken } from "@catchphrase/card-schema";
import type { LibraryEntry, ReadingDisplay } from "../js/library-types";
import { escapeHTML } from "../js/utils";
import { icon } from "./icon";
import { renderSourceContext } from "./source-context";

export interface RenderCardRowOptions {
  conversation?: boolean;
  /** A later response option in the same turn: announced as "or", not drawn. */
  optionSeparator?: boolean;
}

export interface CardCopy {
  /** Trusted target-language markup: escaped text, ruby, or highlighted source. */
  target: string;
  lang: string;
  translation: string;
  reading?: string;
  description?: string;
}

/** The text block shared by phrasebook rows and breakdown cards. */
export function renderCardCopy({ target, lang, translation, reading, description }: CardCopy): string {
  return `<span class="card-term-target fg-body" lang="${escapeHTML(lang)}">${target}</span>
    ${reading ? `<span class="card-term-reading">${escapeHTML(reading)}</span>` : ""}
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
  { conversation = true, optionSeparator = false }: RenderCardRowOptions = {},
): string {
  const { card, occurrence } = entry;
  const entryKey = escapeHTML(entry.key);
  const cardId = escapeHTML(entry.cardId);
  const translation = escapeHTML(card.translation);
  const isStarred = entry.membership?.starredAt != null;
  const speaker = conversation ? occurrence?.speaker : undefined;
  const copy = renderCardContent(entry, readingDisplay);
  return `
    <div
      class="card-row-wrapper shrink-0 overflow-hidden"
      ${speaker ? `data-speaker="${speaker}"` : ""}
      data-entry-key="${entryKey}"
      data-card-id="${cardId}"
    >
      ${entry.membership === undefined ? "" : `<div class="card-row-tray flex items-center">
        <button
          class="icon-button card-star tappable"
          data-action="content/star-card"
          data-entry-key="${entryKey}"
          data-card-id="${cardId}"
          aria-label="${isStarred ? "Unstar" : "Star"}: ${translation}"
          aria-pressed="${isStarred}"
          data-selected="${isStarred}"
        >${icon(isStarred ? "star-fill" : "star")}</button>
      </div>`}
      <div class="card-row flex-row items-start tappable"
        data-action="content/open-card"
        data-entry-key="${entryKey}"
        >
        ${optionSeparator ? '<span class="card-option-separator">or</span>' : ""}
        ${card.type === "phrase"
          ? `<button type="button" class="card-term flex-col flex-1 min-w-0"
              aria-label="Phrase details: ${translation}">${copy}</button>`
          : `<div class="card-term flex-col flex-1 min-w-0">${copy}</div>`}
        <button type="button" class="card-speak tappable shrink-0"
          data-action="content/speak-card"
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
  const japanese = card.lang === "ja";
  const showRomaji = japanese
    && readingDisplay === "romanization"
    && card.romanization !== undefined;
  const hasRuby = !showRomaji
    && (japanese || readingDisplay === "reading")
    && card.reading !== undefined;
  const target = card.type === "chunk"
    ? renderSourceContext(card.source.snapshot, card.source.span)
    : showRomaji
      ? escapeHTML(card.romanization)
      : hasRuby
        ? renderRuby(card.reading)
        : escapeHTML(card.text);
  return renderCardCopy({
    target,
    lang: card.lang,
    translation: card.translation,
    reading: !japanese && !hasRuby && readingDisplay === "romanization" ? card.romanization : undefined,
    description: card.type === "word" ? card.definition : undefined,
  });
}

/** Renders a ReadingToken array as safe HTML with ruby annotations. */
export function renderRuby(tokens: readonly ReadingToken[] | undefined): string {
  if (!tokens) return "";
  return tokens
    .map(([base, annotation]) => {
      const escapedBase = escapeHTML(base);
      return annotation
        ? `<ruby>${escapedBase}<rt>${escapeHTML(annotation)}</rt></ruby>`
        : escapedBase;
    })
    .join("");
}
