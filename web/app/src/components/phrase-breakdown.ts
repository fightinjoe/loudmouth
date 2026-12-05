import { cardIdentity } from "@catchphrase/card-schema";
import type {
  BreakdownChunk,
  Candidate,
  ReadingToken,
  Snapshot,
} from "@catchphrase/card-schema";
import type { DetailsReadyState, DetailsState } from "../panes/details-pane";
import { escapeHTML } from "../js/utils";
import { icon } from "./icon";
import { renderCardCopy, renderRuby, type CardCopy } from "./card";
import { readingTokens, renderRange } from "./source-context";

function sourceSnapshot(slice: DetailsState): Snapshot {
  const card = slice.entry.card;
  if (card.type !== "phrase") throw new Error("Phrase breakdown requires a Phrase entry.");
  return {
    lang: card.lang,
    text: card.text,
    translation: slice.entry.occurrence?.translation ?? card.translation,
    ...(card.reading === undefined ? {} : { reading: card.reading }),
    ...(card.romanization === undefined ? {} : { romanization: card.romanization }),
  };
}

function renderPhrase(slice: DetailsState): string {
  const snapshot = sourceSnapshot(slice);
  const tokens = readingTokens(
    snapshot,
    slice.showReadings && slice.readingDisplay === "reading",
  );
  if (slice.status !== "ready") {
    return renderRange(snapshot, 0, snapshot.text.length, tokens);
  }

  let html = "";
  let offset = 0;
  slice.breakdown.chunks.forEach((chunk, index) => {
    html += renderRange(snapshot, offset, chunk.start, tokens);
    html += `<span class="details-phrase-part" role="button" tabindex="0"
      data-action="details/select-part" data-index="${index}"
      aria-label="${escapeHTML(chunk.text)}" aria-pressed="${slice.all || slice.selectedIndex === index}"
      aria-controls="details-explanations">${renderRange(snapshot, chunk.start, chunk.end, tokens)}</span>`;
    offset = chunk.end;
  });
  return html + renderRange(snapshot, offset, snapshot.text.length, tokens);
}

export function renderSource(slice: DetailsState): string {
  const snapshot = sourceSnapshot(slice);
  const reading = slice.showReadings && slice.readingDisplay === "romanization"
    ? snapshot.romanization ?? ""
    : "";
  return `<div class="details-source-card card-row flex-row items-start">
    <div class="card-term flex-col flex-1 min-w-0">
      <span class="card-term-target fg-body" lang="${escapeHTML(snapshot.lang)}">${renderPhrase(slice)}</span>
      ${reading ? `<span class="card-term-reading">${escapeHTML(reading)}</span>` : ""}
      ${slice.showEnglish
        ? `<span class="card-term-english">${escapeHTML(snapshot.translation)}</span>`
        : ""}
    </div>
    <button type="button" class="card-speak" data-action="details/play-audio"
      aria-label="Play pronunciation: ${escapeHTML(snapshot.translation)}">${icon("sound")}</button>
  </div>`;
}

function targetControl(
  slice: DetailsReadyState,
  candidate: Candidate,
  chunkIndex: number,
  kind: "word" | "chunk",
  wordIndex?: number,
): string {
  if (!slice.deck) return "";
  const identity = cardIdentity(candidate.card);
  const state = slice.targets[identity];
  const resolving = state === undefined;
  const pending = state?.pending === true;
  const starred = state?.starredAt != null;
  const label = `${starred ? "Unstar" : "Star"}: ${candidate.card.translation}`;
  return `<span class="details-target-action">
    <button type="button" class="details-target-star"
      data-action="details/toggle-target"
      data-target-identity="${escapeHTML(identity)}"
      data-target-kind="${kind}"
      data-chunk-index="${chunkIndex}"
      ${wordIndex === undefined ? "" : `data-word-index="${wordIndex}"`}
      data-selected="${starred}"
      aria-label="${escapeHTML(label)}"
      aria-pressed="${starred}"
      ${resolving || pending ? 'disabled aria-busy="true"' : ""}
    >${icon(starred ? "star-fill" : "star")}</button>
    <span class="details-target-error" data-target-identity="${escapeHTML(identity)}"
      role="alert" ${state?.error ? "" : "hidden"}>${escapeHTML(state?.error ?? "")}</span>
  </span>`;
}

function speakControl(
  kind: "chunk" | "word" | "example",
  chunkIndex: number,
  label: string,
  itemIndex?: number,
): string {
  return `<button type="button" class="card-speak" data-action="details/speak"
    data-speak-kind="${kind}" data-chunk-index="${chunkIndex}"
    ${itemIndex === undefined ? "" : `data-item-index="${itemIndex}"`}
    aria-label="Play pronunciation: ${escapeHTML(label)}">${icon("sound")}</button>`;
}

function renderCard(className: string, copy: CardCopy, controls: string, primary = false): string {
  return `<div class="${className} card-row flex-row items-start"${primary ? " data-primary-target" : ""}>
    <div class="card-term flex-col flex-1 min-w-0">${renderCardCopy(copy)}</div>
    ${controls}
  </div>`;
}

/** Ruby when the phrasebook shows readings; otherwise script with any romanization beneath. */
function readable(
  slice: DetailsReadyState,
  item: { text: string; reading?: ReadingToken[]; romanization?: string },
): Pick<CardCopy, "target" | "reading"> {
  if (slice.showReadings && slice.readingDisplay === "reading" && item.reading) {
    return { target: renderRuby(item.reading) };
  }
  return {
    target: escapeHTML(item.text),
    reading: slice.showReadings && slice.readingDisplay === "romanization"
      ? item.romanization
      : undefined,
  };
}

function renderWord(
  slice: DetailsReadyState,
  chunk: BreakdownChunk,
  chunkIndex: number,
  wordIndex: number,
): string {
  const candidate = chunk.words[wordIndex];
  if (candidate.card.type !== "word") return "";
  const word = candidate.card;
  const primary = chunk.target.kind === "word" && chunk.target.index === wordIndex;
  return renderCard("details-word", {
    ...readable(slice, word),
    lang: word.lang,
    translation: `${word.translation} (${word.partOfSpeech})`,
    // A Word that is the whole chunk carries the chunk's teaching.
    description: primary ? `${chunk.role} — ${chunk.explanation}` : undefined,
  }, targetControl(slice, candidate, chunkIndex, "word", wordIndex)
    + speakControl("word", chunkIndex, word.translation, wordIndex), primary);
}

function renderChunkTarget(
  slice: DetailsReadyState,
  snapshot: Snapshot,
  chunk: BreakdownChunk,
  chunkIndex: number,
): string {
  if (chunk.target.kind !== "chunk") return "";
  return renderCard("details-chunk-target", {
    target: renderRange(snapshot, chunk.start, chunk.end, readingTokens(
      snapshot,
      slice.showReadings && slice.readingDisplay === "reading",
    )),
    lang: snapshot.lang,
    translation: chunk.gloss,
    description: `${chunk.role} — ${chunk.explanation}`,
  }, targetControl(slice, { card: chunk.target.card }, chunkIndex, "chunk")
    + speakControl("chunk", chunkIndex, chunk.gloss), true);
}

/**
 * One chunk teaches in two blocks: what it is (the target, its grammar point,
 * and its dictionary Words), then how it is used (example sentences).
 */
export function renderExplanations(
  slice: DetailsReadyState,
  chunks: readonly BreakdownChunk[],
): string {
  const snapshot = sourceSnapshot(slice);
  return chunks.map((chunk) => {
    const chunkIndex = slice.breakdown.chunks.indexOf(chunk);
    const primaryWord = chunk.target.kind === "word" ? chunk.target.index : -1;
    const words = chunk.words.map((_candidate, wordIndex) => wordIndex === primaryWord
      ? ""
      : renderWord(slice, chunk, chunkIndex, wordIndex)).join("");
    const examples = (chunk.examples ?? []).map((example, exampleIndex) => renderCard("details-example", {
      ...readable(slice, example),
      lang: snapshot.lang,
      translation: example.translation,
    }, speakControl("example", chunkIndex, example.translation, exampleIndex))).join("");
    return `<section class="details-explanation" aria-label="${escapeHTML(chunk.gloss)}">
      <div class="card-stack">
        ${primaryWord < 0
          ? renderChunkTarget(slice, snapshot, chunk, chunkIndex)
          : renderWord(slice, chunk, chunkIndex, primaryWord)}
        ${chunk.grammar ? `<details class="details-grammar">
          <summary><span>Grammar: ${escapeHTML(chunk.grammar.name)}</span>${icon("next")}</summary>
          <p>${escapeHTML(chunk.grammar.note)}</p>
        </details>` : ""}
        ${words}
      </div>
      ${examples ? `<div class="card-stack" role="group" aria-label="Examples">${examples}</div>` : ""}
    </section>`;
  }).join("");
}

export function renderReadyBody(slice: DetailsReadyState): string {
  const count = slice.breakdown.chunks.length;
  return `<div id="details-explanations" class="details-explanations" aria-live="polite"></div>
    ${slice.deck
      ? ""
      : '<p class="details-save-unavailable">Open a phrasebook to star learning items.</p>'}
    <div class="details-tools">
      <span data-region="details-count"></span>
      <span class="details-tool-actions">
        ${count > 1
          ? '<button type="button" data-action="details/toggle-all" aria-controls="details-explanations"></button>'
          : ""}
        <button type="button" data-action="details/regenerate"
          ${slice.regenerating ? 'disabled aria-busy="true"' : ""}>${slice.regenerating ? "REGENERATING…" : "REGENERATE"}</button>
      </span>
    </div>
    <div class="details-regenerate-error" role="alert" ${slice.error ? "" : "hidden"}>
      <span>${escapeHTML(slice.error ?? "")}</span>
      <button type="button" data-action="details/retry">Retry</button>
    </div>`;
}
