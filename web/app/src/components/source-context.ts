import { readingSyllableMismatches } from '@catchphrase/card-schema';
import type { Snapshot, Evidence } from '@catchphrase/card-schema';
import { japaneseRomanizationRange } from '../js/japanese-romanization';
import { ukrainianRomanizationRange } from '../js/ukrainian-romanization';
import { escapeHTML } from '../js/utils';

export interface SourceReadingToken {
  start: number;
  end: number;
  annotation: string | null;
  /** The annotation misses or adds a syllable (`readingSyllableMismatches`). */
  mismatch: boolean;
}

export function readingTokens(snapshot: Snapshot, showReadings = true): SourceReadingToken[] | null {
  if (!showReadings || !snapshot.reading) return null;
  const mismatches = new Set(readingSyllableMismatches(snapshot.lang,snapshot.reading));
  let offset = 0;
  const tokens: SourceReadingToken[] = [];
  snapshot.reading.forEach(([base,annotation],index) => {
    const start = offset;
    offset += base.length;
    tokens.push({start,end:offset,annotation,mismatch:mismatches.has(index)});
  });
  return tokens;
}

/** True when a shown reading token inside `[start, end)` misses or adds a syllable. */
export function rangeHasReadingMismatch(tokens: readonly SourceReadingToken[] | null, start: number, end: number): boolean {
  return tokens !== null && tokens.some((token) => token.mismatch && token.start < end && token.end > start);
}

export function renderRange(snapshot: Snapshot, start: number, end: number, tokens: readonly SourceReadingToken[] | null): string {
  if (!tokens) return escapeHTML(snapshot.text.slice(start,end));
  let html = '';
  for (const token of tokens) {
    const from = Math.max(start,token.start);
    const to = Math.min(end,token.end);
    if (to <= from) continue;
    const base = escapeHTML(snapshot.text.slice(from,to));
    html += from === token.start && to === token.end && token.annotation
      ? `<ruby${token.mismatch ? ' data-reading-mismatch' : ''}>${base}<rt>${escapeHTML(token.annotation)}</rt></ruby>` : base;
  }
  return html;
}

function needsSpace(before: string, after: string): boolean {
  if (!before || !after) return false;
  if (/[\s"'(]$/u.test(before) || /^[\s.,!?;:'")\]}]/u.test(after)) return false;
  return true;
}

export function renderSourceContext(snapshot: Snapshot, span: Evidence['span'], {showReadings = true,mask = false,romanize = false}: {
  showReadings?: boolean; mask?: boolean; romanize?: boolean;
} = {}): string {
  if (romanize && snapshot.lang === 'uk') {
    const before = escapeHTML(ukrainianRomanizationRange(snapshot.text, 0, span.start));
    const selected = mask ? '____' : escapeHTML(ukrainianRomanizationRange(snapshot.text, span.start, span.end));
    const after = escapeHTML(ukrainianRomanizationRange(snapshot.text, span.end, snapshot.text.length));
    return `<span class="source-context" lang="${escapeHTML(snapshot.lang)}">${before}<mark>${selected}</mark>${after}</span>`;
  }
  if (romanize && snapshot.lang === 'ja') {
    const beforeRaw = japaneseRomanizationRange(snapshot, 0, span.start, { capitalize: span.start > 0 });
    const selectedRaw = mask ? '____' : japaneseRomanizationRange(snapshot, span.start, span.end, { capitalize: span.start === 0 });
    const afterRaw = japaneseRomanizationRange(snapshot, span.end, snapshot.text.length);
    if (beforeRaw !== undefined && selectedRaw !== undefined && afterRaw !== undefined) {
      const gapBefore = needsSpace(beforeRaw, selectedRaw) ? ' ' : '';
      const gapAfter = needsSpace(selectedRaw, afterRaw) ? ' ' : '';
      return `<span class="source-context" lang="${escapeHTML(snapshot.lang)}">${escapeHTML(beforeRaw)}${gapBefore}<mark>${escapeHTML(selectedRaw)}</mark>${gapAfter}${escapeHTML(afterRaw)}</span>`;
    }
  }
  const tokens = readingTokens(snapshot,showReadings);
  const before = renderRange(snapshot,0,span.start,tokens);
  const selected = mask ? '____' : renderRange(snapshot,span.start,span.end,tokens);
  const after = renderRange(snapshot,span.end,snapshot.text.length,tokens);
  return `<span class="source-context" lang="${escapeHTML(snapshot.lang)}">${before}<mark>${selected}</mark>${after}</span>`;
}
