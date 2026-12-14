/**
 * Official Ukrainian Cyrillic-to-Latin transliteration
 * (Cabinet of Ministers of Ukraine Resolution No. 55, 27 January 2010).
 */

const CYRILLIC_PATTERN = /\p{Script=Cyrillic}/u;
const LATIN_PATTERN = /\p{Script=Latin}/u;
const APOSTROPHES = new Set(["'", "\u2019", "\u02BC"]);

const BASE_MAP: Readonly<Record<string, string>> = {
  а: "a",
  б: "b",
  в: "v",
  г: "h",
  ґ: "g",
  д: "d",
  е: "e",
  ж: "zh",
  з: "z",
  и: "y",
  і: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ь: "",
};

const POSITIONAL_MAP: Readonly<Record<string, readonly [initial: string, medial: string]>> = {
  є: ["ye", "ie"],
  ї: ["yi", "i"],
  й: ["y", "i"],
  ю: ["yu", "iu"],
  я: ["ya", "ia"],
};

function isCyrillic(ch: string | undefined): boolean {
  return ch !== undefined && CYRILLIC_PATTERN.test(ch);
}

function isUpperCyrillic(ch: string | undefined): boolean {
  return isCyrillic(ch) && ch !== ch!.toLowerCase();
}

function isLowerCyrillic(ch: string | undefined): boolean {
  return isCyrillic(ch) && ch === ch!.toLowerCase();
}

function formatCase(latin: string, isUpper: boolean, allCaps: boolean): string {
  if (!latin || !isUpper) return latin;
  if (allCaps) return latin.toUpperCase();
  return latin[0]!.toUpperCase() + latin.slice(1);
}

interface RomanizedSpan {
  start: number;
  end: number;
  text: string;
}

function transliterateSpans(text: string): RomanizedSpan[] {
  const chars: Array<{ ch: string; start: number; end: number }> = [];
  let offset = 0;
  for (const ch of text) {
    const end = offset + ch.length;
    chars.push({ ch, start: offset, end });
    offset = end;
  }

  const peekCyrillic = (from: number): string | undefined => {
    for (let index = from; index < chars.length; index += 1) {
      const ch = chars[index]!.ch;
      if (APOSTROPHES.has(ch)) continue;
      return isCyrillic(ch) ? ch : undefined;
    }
    return undefined;
  };

  const spans: RomanizedSpan[] = [];
  let inWord = false;
  let prevCyrillic: string | undefined;

  for (let index = 0; index < chars.length; index += 1) {
    const { ch, start, end } = chars[index]!;
    if (APOSTROPHES.has(ch)) continue;

    if (!isCyrillic(ch)) {
      spans.push({ start, end, text: ch });
      inWord = false;
      prevCyrillic = undefined;
      continue;
    }

    const lower = ch.toLowerCase();
    const isUpper = ch !== lower;
    const nextEntry = chars[index + 1];

    if (lower === "з" && nextEntry !== undefined && nextEntry.ch.toLowerCase() === "г") {
      const nextIsUpper = nextEntry.ch !== nextEntry.ch.toLowerCase();
      const allCaps = isUpper && nextIsUpper;
      spans.push({ start, end: nextEntry.end, text: formatCase("zgh", isUpper, allCaps) });
      inWord = true;
      prevCyrillic = nextEntry.ch;
      index += 1;
      continue;
    }

    const nextCyrillic = peekCyrillic(index + 1);
    const allCaps = isUpper && (
      isUpperCyrillic(nextCyrillic)
      || (!isLowerCyrillic(nextCyrillic) && isUpperCyrillic(prevCyrillic))
    );

    const positional = POSITIONAL_MAP[lower];
    if (positional) {
      spans.push({ start, end, text: formatCase(inWord ? positional[1] : positional[0], isUpper, allCaps) });
      inWord = true;
      prevCyrillic = ch;
      continue;
    }

    const mapped = BASE_MAP[lower];
    if (mapped !== undefined) {
      if (mapped) spans.push({ start, end, text: formatCase(mapped, isUpper, allCaps) });
      inWord = true;
      prevCyrillic = ch;
      continue;
    }

    spans.push({ start, end, text: ch });
    inWord = true;
    prevCyrillic = ch;
  }

  return spans;
}

/**
 * Transliterates Ukrainian Cyrillic text to Latin script using the 2010
 * Cabinet of Ministers of Ukraine national system. Returns `undefined` if
 * the input contains no Cyrillic characters.
 */
export function ukrainianRomanization(text: string): string | undefined {
  if (!CYRILLIC_PATTERN.test(text)) return undefined;
  const result = transliterateSpans(text).map((span) => span.text).join("");
  return LATIN_PATTERN.test(result) ? result : undefined;
}

/**
 * Transliterates a UTF-16 slice `[start, end)` of Ukrainian text using the
 * surrounding text for word-initial, digraph, and casing context.
 */
export function ukrainianRomanizationRange(text: string, start: number, end: number): string {
  if (end <= start) return "";
  if (!CYRILLIC_PATTERN.test(text)) return text.slice(start, end);
  let result = "";
  for (const span of transliterateSpans(text)) {
    if (span.start >= start && span.start < end) result += span.text;
  }
  return result;
}
