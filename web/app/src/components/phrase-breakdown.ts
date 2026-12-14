import { cardIdentity } from "@catchphrase/card-schema";
import type {
  BreakdownChunk,
  Candidate,
  Lang,
  ReadingToken,
  Snapshot,
} from "@catchphrase/card-schema";
import type { DetailsReadyState, DetailsState } from "../panes/details-pane";
import { japaneseRomanization, japaneseRomanizationRange } from "../js/japanese-romanization";
import { ukrainianRomanization, ukrainianRomanizationRange } from "../js/ukrainian-romanization";
import { escapeHTML } from "../js/utils";
import { icon } from "./icon";
import { hasReadingMismatch, renderCardCopy, renderReadingWarning, renderRuby, type CardCopy } from "./card";
import { rangeHasReadingMismatch, readingTokens, renderRange } from "./source-context";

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

function romanizesInline(lang: Lang): boolean {
  return lang === "uk" || lang === "ja";
}

function romanizedSpan(
  snapshot: Snapshot,
  start: number,
  end: number,
  { capitalize = false } = {},
): string | undefined {
  if (snapshot.lang === "uk") return ukrainianRomanizationRange(snapshot.text, start, end);
  if (snapshot.lang === "ja") return japaneseRomanizationRange(snapshot, start, end, { capitalize });
  return undefined;
}

function needsChunkSpace(previous: string, next: string): boolean {
  if (!previous || !next) return false;
  return !/[\s"'(]$/u.test(previous) && !/^[\s.,!?;:'")\]}]/u.test(next);
}

/**
 * Computes inline romanized segments for the full source phrase (loading or
 * ready chunks). Returns `null` if inline romanization does not apply or if
 * any Japanese chunk cannot be romanized cleanly without cutting a kanji token.
 */
function romanizedPhraseParts(
  slice: DetailsState,
  snapshot: Snapshot,
): { ready: false; text: string } | { ready: true; gaps: string[]; chunks: string[] } | null {
  if (!slice.showReadings || slice.readingDisplay !== "romanization" || !romanizesInline(snapshot.lang)) {
    return null;
  }
  if (slice.status !== "ready") {
    const text = snapshot.romanization
      ?? romanizedSpan(snapshot, 0, snapshot.text.length, { capitalize: snapshot.lang === "ja" });
    return text !== undefined ? { ready: false, text } : null;
  }
  const gaps: string[] = [];
  const chunks: string[] = [];
  let offset = 0;
  let started = false;
  for (const chunk of slice.breakdown.chunks) {
    const gap = romanizedSpan(snapshot, offset, chunk.start, {
      capitalize: snapshot.lang === "ja" && !started && chunk.start > offset,
    });
    if (gap === undefined) return null;
    if (gap.trim()) started = true;
    const part = romanizedSpan(snapshot, chunk.start, chunk.end, {
      capitalize: snapshot.lang === "ja" && !started,
    });
    if (part === undefined) return null;
    if (part.trim()) started = true;
    gaps.push(gap);
    chunks.push(part);
    offset = chunk.end;
  }
  const tail = romanizedSpan(snapshot, offset, snapshot.text.length);
  if (tail === undefined) return null;
  gaps.push(tail);
  return { ready: true, gaps, chunks };
}

function renderPhrase(
  slice: DetailsState,
  snapshot: Snapshot,
  romanized: ReturnType<typeof romanizedPhraseParts>,
): string {
  if (romanized) {
    if (!romanized.ready) return escapeHTML(romanized.text);
    let html = "";
    let lastText = "";
    romanized.chunks.forEach((part, index) => {
      const gap = romanized.gaps[index]!;
      if (gap) {
        html += escapeHTML(gap);
        lastText = gap;
      } else if (snapshot.lang === "ja" && needsChunkSpace(lastText, part)) {
        html += " ";
        lastText = " ";
      }
      html += `<span class="details-phrase-part" role="button" tabindex="0"
        data-action="details/select-part" data-index="${index}"
        aria-label="${escapeHTML(part)}" aria-pressed="${slice.selectedIndex === index}"
        aria-controls="details-explanations">${escapeHTML(part)}</span>`;
      lastText = part;
    });
    const tail = romanized.gaps[romanized.chunks.length]!;
    return html + escapeHTML(tail);
  }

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
      aria-label="${escapeHTML(chunk.text)}" aria-pressed="${slice.selectedIndex === index}"
      aria-controls="details-explanations">${renderRange(snapshot, chunk.start, chunk.end, tokens)}</span>`;
    offset = chunk.end;
  });
  return html + renderRange(snapshot, offset, snapshot.text.length, tokens);
}

function resolveRomanization(
  lang: Lang,
  item: { text: string; reading?: ReadingToken[]; romanization?: string },
): string | undefined {
  if (lang === "uk") return item.romanization ?? ukrainianRomanization(item.text);
  if (lang === "ja") return japaneseRomanization(item);
  return item.romanization;
}

export function renderSource(slice: DetailsState): string {
  const snapshot = sourceSnapshot(slice);
  const romanized = romanizedPhraseParts(slice, snapshot);
  const reading = slice.showReadings && slice.readingDisplay === "romanization" && !romanized
    ? resolveRomanization(snapshot.lang, snapshot) ?? ""
    : "";
  const tokens = readingTokens(snapshot, slice.showReadings && slice.readingDisplay === "reading");
  return `<div class="details-source-card card-row flex-row items-start">
    <div class="card-term flex-col flex-1 min-w-0">
      <span class="card-term-target fg-body" lang="${escapeHTML(snapshot.lang)}">${renderPhrase(slice, snapshot, romanized)}</span>
      ${reading ? `<span class="card-term-reading">${escapeHTML(reading)}</span>` : ""}
      ${renderReadingWarning(rangeHasReadingMismatch(tokens, 0, snapshot.text.length))}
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

/** Ruby when the phrasebook shows readings; romanization replaces script for ja/uk and sits beneath otherwise. */
function readable(
  slice: DetailsReadyState,
  item: { text: string; reading?: ReadingToken[]; romanization?: string },
  lang: Lang,
): Pick<CardCopy, "target" | "reading" | "readingWarning"> {
  if (slice.showReadings && slice.readingDisplay === "reading" && item.reading) {
    return {
      target: renderRuby(item.reading, lang),
      readingWarning: hasReadingMismatch(lang, item.reading),
    };
  }
  const romanization = slice.showReadings && slice.readingDisplay === "romanization"
    ? resolveRomanization(lang, item)
    : undefined;
  if ((lang === "ja" || lang === "uk") && romanization !== undefined) {
    return { target: escapeHTML(romanization) };
  }
  return {
    target: escapeHTML(item.text),
    reading: romanization,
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
    ...readable(slice, word, word.lang),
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
  const romanized = slice.showReadings && slice.readingDisplay === "romanization" && romanizesInline(snapshot.lang)
    ? (chunk.target.card.romanization ?? romanizedSpan(snapshot, chunk.start, chunk.end))
    : undefined;
  const tokens = readingTokens(snapshot, slice.showReadings && slice.readingDisplay === "reading");
  return renderCard("details-chunk-target", {
    target: romanized !== undefined ? escapeHTML(romanized) : renderRange(snapshot, chunk.start, chunk.end, tokens),
    readingWarning: romanized === undefined && rangeHasReadingMismatch(tokens, chunk.start, chunk.end),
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
      ...readable(slice, example, snapshot.lang),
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
  return `<div id="details-explanations" class="details-explanations" aria-live="polite"></div>
    ${slice.deck
      ? ""
      : '<p class="details-save-unavailable">Open a phrasebook to star learning items.</p>'}`;
}
