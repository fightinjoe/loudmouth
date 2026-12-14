import type { ReadingToken, Snapshot } from "@catchphrase/card-schema";

const HAN_PATTERN = /\p{Script=Han}/u;
const KANA_PATTERN = /[\u3040-\u309F\u30A0-\u30FF]/u;
const ASCII_LETTER_PATTERN = /[A-Za-z]/u;
const ASCII_CONSONANT_PATTERN = /^[bcdfghjklmnpqrstvwxyz]/u;
const VOWEL_OR_Y_PATTERN = /^[aeiouyāīūēō]/u;

const MACRON_MAP: Readonly<Record<string, string>> = {
  a: "ā",
  i: "ī",
  u: "ū",
  e: "ē",
  o: "ō",
};

const PUNCTUATION_MAP: Readonly<Record<string, string>> = {
  "。": ".",
  "、": ",",
  "？": "?",
  "！": "!",
  "「": '"',
  "」": '"',
  "『": '"',
  "』": '"',
  "（": "(",
  "）": ")",
  "・": " ",
  "\u3000": " ",
};

const DIGRAPH_MAP: Readonly<Record<string, string>> = {
  きゃ: "kya", きゅ: "kyu", きょ: "kyo",
  しゃ: "sha", しゅ: "shu", しょ: "sho", しぇ: "she",
  ちゃ: "cha", ちゅ: "chu", ちょ: "cho", ちぇ: "che",
  にゃ: "nya", にゅ: "nyu", にょ: "nyo",
  ひゃ: "hya", ひゅ: "hyu", ひょ: "hyo",
  みゃ: "mya", みゅ: "myu", みょ: "myo",
  りゃ: "rya", りゅ: "ryu", りょ: "ryo",
  ぎゃ: "gya", ぎゅ: "gyu", ぎょ: "gyo",
  じゃ: "ja", じゅ: "ju", じょ: "jo", じぇ: "je",
  ぢゃ: "ja", ぢゅ: "ju", ぢょ: "jo",
  びゃ: "bya", びゅ: "byu", びょ: "byo",
  ぴゃ: "pya", ぴゅ: "pyu", ぴょ: "pyo",
  ふぁ: "fa", ふぃ: "fi", ふぇ: "fe", ふぉ: "fo", ふゅ: "fyu",
  てぃ: "ti", でぃ: "di", とぅ: "tu", どぅ: "du",
  うぃ: "wi", うぇ: "we", うぉ: "wo",
  ゔぁ: "va", ゔぃ: "vi", ゔぇ: "ve", ゔぉ: "vo", ゔゅ: "vyu",
  つぁ: "tsa", つぃ: "tsi", つぇ: "tse", つぉ: "tso",
};

const SINGLE_MAP: Readonly<Record<string, string>> = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
  は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
  や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
  わ: "wa", ゐ: "i", ゑ: "e", を: "o",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ゔ: "vu",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
  ゃ: "ya", ゅ: "yu", ょ: "yo", ゎ: "wa",
};

function toHiragana(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code >= 0x30A1 && code <= 0x30F6) {
    return String.fromCharCode(code - 0x60);
  }
  return ch;
}

function isWordEnd(nextChar: string | undefined): boolean {
  if (nextChar === undefined) return true;
  if (/\s/u.test(nextChar)) return true;
  return Object.hasOwn(PUNCTUATION_MAP, nextChar) || /[.,!?;:'"()[\]]/u.test(nextChar);
}

interface KanaSegment {
  text: string;
  /** True for unannotated kana tokens where trailing particles (は/へ/を) can occur. */
  allowsParticles: boolean;
}

function capitalizeFirst(value: string): string {
  const match = ASCII_LETTER_PATTERN.exec(value);
  if (!match) return value;
  const index = match.index;
  return value.slice(0, index) + value[index]!.toUpperCase() + value.slice(index + 1);
}

function convertSegments(segments: readonly KanaSegment[], capitalize: boolean): string {
  const chars: Array<{ raw: string; hira: string; allowsParticles: boolean }> = [];
  for (const segment of segments) {
    for (const raw of segment.text) {
      chars.push({ raw, hira: toHiragana(raw), allowsParticles: segment.allowsParticles });
    }
  }

  let result = "";
  let pendingSokuon = false;

  const emitSyllable = (syllable: string): void => {
    if (pendingSokuon) {
      pendingSokuon = false;
      if (syllable.startsWith("ch")) result += "t";
      else if (ASCII_CONSONANT_PATTERN.test(syllable)) result += syllable[0]!;
    }
    result += syllable;
  };

  for (let index = 0; index < chars.length; index += 1) {
    const entry = chars[index]!;
    const { raw, hira, allowsParticles } = entry;

    if (raw === "ー") {
      pendingSokuon = false;
      const last = result.at(-1);
      if (last && Object.hasOwn(MACRON_MAP, last)) {
        result = result.slice(0, -1) + MACRON_MAP[last]!;
      }
      continue;
    }

    if (hira === "っ") {
      pendingSokuon = true;
      continue;
    }

    if (hira === "ん") {
      pendingSokuon = false;
      const next = chars[index + 1];
      let nextRomaji = "";
      if (next) {
        const nextPair = next.hira + (chars[index + 2]?.hira ?? "");
        nextRomaji = DIGRAPH_MAP[nextPair] ?? SINGLE_MAP[next.hira] ?? next.raw;
      }
      result += VOWEL_OR_Y_PATTERN.test(nextRomaji) ? "n'" : "n";
      continue;
    }

    const next = chars[index + 1];
    const pair = next ? hira + next.hira : "";
    if (pair && Object.hasOwn(DIGRAPH_MAP, pair)) {
      emitSyllable(DIGRAPH_MAP[pair]!);
      index += 1;
      continue;
    }

    if (allowsParticles && hira === "を") {
      pendingSokuon = false;
      if (result.length > 0 && !/[\s"'(]$/u.test(result)) result += " ";
      result += "o";
      if (next && !isWordEnd(next.raw)) result += " ";
      continue;
    }

    if (allowsParticles && (hira === "は" || hira === "へ") && isWordEnd(next?.raw)) {
      const prev = chars[index - 1];
      const precededByKanaOrWord = prev !== undefined && (KANA_PATTERN.test(prev.raw) || /[A-Za-z0-9]/u.test(prev.raw));
      const standalone = chars.filter((c) => !isWordEnd(c.raw)).length === 1;
      if (precededByKanaOrWord || standalone) {
        pendingSokuon = false;
        if (result.length > 0 && !/[\s"'(]$/u.test(result)) result += " ";
        result += hira === "は" ? "wa" : "e";
        continue;
      }
    }

    if (Object.hasOwn(SINGLE_MAP, hira)) {
      emitSyllable(SINGLE_MAP[hira]!);
      continue;
    }

    pendingSokuon = false;
    if (Object.hasOwn(PUNCTUATION_MAP, raw)) {
      result += PUNCTUATION_MAP[raw]!;
      continue;
    }

    result += raw;
  }

  return capitalize ? capitalizeFirst(result) : result;
}

/**
 * Converts hiragana/katakana text to modified Hepburn romaji.
 */
export function kanaToRomaji(kana: string, { capitalize = false } = {}): string {
  return convertSegments([{ text: kana, allowsParticles: true }], capitalize);
}

/**
 * Converts a UTF-16 slice `[start, end)` of a Japanese snapshot into modified
 * Hepburn romaji using its `reading` tokens. Returns `undefined` if the slice
 * cuts across a kanji reading token or contains unannotated kanji.
 */
export function japaneseRomanizationRange(
  snapshot: Snapshot,
  start: number,
  end: number,
  { capitalize = false } = {},
): string | undefined {
  if (end <= start) return "";
  const segments: KanaSegment[] = [];

  if (snapshot.reading) {
    let offset = 0;
    for (const [base, annotation] of snapshot.reading) {
      const tokenStart = offset;
      const tokenEnd = offset + base.length;
      offset = tokenEnd;
      const from = Math.max(start, tokenStart);
      const to = Math.min(end, tokenEnd);
      if (to <= from) continue;
      if (annotation !== null) {
        // Never split an annotated kanji token's reading across a partial slice.
        if (from !== tokenStart || to !== tokenEnd) return undefined;
        segments.push({ text: annotation, allowsParticles: false });
      } else {
        const piece = snapshot.text.slice(from, to);
        if (HAN_PATTERN.test(piece)) return undefined;
        segments.push({ text: piece, allowsParticles: true });
      }
    }
  } else {
    const slice = snapshot.text.slice(start, end);
    if (HAN_PATTERN.test(slice)) return undefined;
    segments.push({ text: slice, allowsParticles: true });
  }

  return convertSegments(segments, capitalize);
}

/**
 * Resolves romaji for a Japanese item, preferring stored `romanization` and
 * falling back to its `reading` tokens or kana text.
 */
export function japaneseRomanization(
  item: { text: string; reading?: readonly ReadingToken[]; romanization?: string },
  { capitalize = false } = {},
): string | undefined {
  if (item.romanization !== undefined) return item.romanization;
  return japaneseRomanizationRange(
    {
      lang: "ja",
      text: item.text,
      translation: "",
      ...(item.reading ? { reading: [...item.reading] } : {}),
    },
    0,
    item.text.length,
    { capitalize },
  );
}
