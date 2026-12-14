'use strict';

const { toRomaji } = require('wanakana');

const CJK_RUN_SOURCE = '[\\p{Script=Han}々〆ヶ]+';
const INLINE_READING_RE = new RegExp(`(${CJK_RUN_SOURCE})\\[([^\\[\\]]+)\\]`, 'gu');
const STRAY_BRACKET_GROUP_RE = /\[[^\[\]]*\]/gu;
const LONE_BRACKET_RE = /[\[\]]/gu;

function stripStrayBrackets(text) {
  return text.replace(STRAY_BRACKET_GROUP_RE, '').replace(LONE_BRACKET_RE, '');
}

function appendUnannotated(tokens, text) {
  const cleaned = stripStrayBrackets(text);
  if (!cleaned) return;
  const previous = tokens[tokens.length - 1];
  if (previous?.[1] === null) {
    previous[0] += cleaned;
  } else {
    tokens.push([cleaned, null]);
  }
}

function parseInlineReading(value) {
  const tokens = [];
  let cursor = 0;
  for (const match of value.matchAll(INLINE_READING_RE)) {
    appendUnannotated(tokens, value.slice(cursor, match.index));
    const annotation = match[2].trim();
    if (annotation) tokens.push([match[1], annotation]);
    else appendUnannotated(tokens, match[1]);
    cursor = match.index + match[0].length;
  }
  appendUnannotated(tokens, value.slice(cursor));
  return {
    text: tokens.map(([base]) => base).join(''),
    reading: tokens,
  };
}

function latinRomanization(value) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.normalize('NFC').trim().replace(/\s+/gu, ' ');
  return /\p{Script=Latin}/u.test(normalized)
    && /^[\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Sc}°+=×÷±−<>~^]+$/u.test(normalized)
    ? normalized : undefined;
}

function japanesePronunciation(reading, supplied, { capitalize = false } = {}) {
  const normalized = latinRomanization(supplied);
  if (normalized && normalized.length <= 2000) return normalized;
  const kana = reading
    .map(([base, annotation]) => annotation ? ` ${annotation}` : base)
    .join('');
  const romaji = toRomaji(kana).trim().replace(/ha(?=$|[\s\p{P}])/gu, 'wa');
  const candidate = capitalize && romaji
    ? romaji.charAt(0).toUpperCase() + romaji.slice(1)
    : romaji;
  const fallback = latinRomanization(candidate);
  return fallback && fallback.length <= 2000 ? fallback : undefined;
}

const CYRILLIC_RE = /\p{Script=Cyrillic}/u;
const UKRAINIAN_APOSTROPHES = new Set(["'", '\u2019', '\u02BC']);

// Official Cabinet of Ministers of Ukraine (2010, Resolution No. 55) transliteration table.
const UKRAINIAN_BASE = Object.freeze({
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'h',
  ґ: 'g',
  д: 'd',
  е: 'e',
  ж: 'zh',
  з: 'z',
  и: 'y',
  і: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ь: '',
});

const UKRAINIAN_INITIAL = Object.freeze({
  є: 'ye',
  ї: 'yi',
  й: 'y',
  ю: 'yu',
  я: 'ya',
});

const UKRAINIAN_NON_INITIAL = Object.freeze({
  є: 'ie',
  ї: 'i',
  й: 'i',
  ю: 'iu',
  я: 'ia',
});

function isUpperCaseLetter(ch) {
  return ch !== undefined && ch !== ch.toLowerCase() && ch === ch.toUpperCase();
}

function isLowerCaseLetter(ch) {
  return ch !== undefined && ch !== ch.toUpperCase() && ch === ch.toLowerCase();
}

function adjacentCyrillic(chars, index, step) {
  const target = chars[index + step];
  if (target === undefined) return undefined;
  if (CYRILLIC_RE.test(target)) return target;
  if (UKRAINIAN_APOSTROPHES.has(target)) {
    const beyond = chars[index + step * 2];
    if (beyond !== undefined && CYRILLIC_RE.test(beyond)) return beyond;
  }
  return undefined;
}

function applyCase(mapped, isUpper, prevLetter, nextLetter) {
  if (!isUpper || !mapped) return mapped;
  if (mapped.length === 1) return mapped.toUpperCase();
  const allCaps = isUpperCaseLetter(nextLetter)
    || (isUpperCaseLetter(prevLetter) && !isLowerCaseLetter(nextLetter));
  return allCaps ? mapped.toUpperCase() : mapped.charAt(0).toUpperCase() + mapped.slice(1);
}

/**
 * Deterministic Ukrainian Cyrillic -> Latin transliteration using the official
 * Cabinet of Ministers of Ukraine (2010) rules. Returns `undefined` when the
 * input contains no Cyrillic letters or cannot produce a valid Latin string.
 */
function ukrainianRomanization(text) {
  if (typeof text !== 'string') return undefined;
  const normalized = text.normalize('NFC');
  if (!CYRILLIC_RE.test(normalized)) return undefined;

  const chars = Array.from(normalized);
  let out = '';
  let inWord = false;

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (UKRAINIAN_APOSTROPHES.has(ch)) {
      const next = chars[i + 1];
      if (inWord && next !== undefined && CYRILLIC_RE.test(next)) {
        // Word-internal Ukrainian apostrophe: omit without ending the word.
        continue;
      }
      inWord = false;
      if (ch !== '\u02BC') out += ch;
      continue;
    }

    if (!CYRILLIC_RE.test(ch)) {
      inWord = false;
      out += ch;
      continue;
    }

    const lower = ch.toLowerCase();
    const isUpper = isUpperCaseLetter(ch);
    const next = chars[i + 1];

    // Special digraph: зг -> zgh (case-preserving).
    if (lower === 'з' && next !== undefined && next.toLowerCase() === 'г') {
      const nextUpper = isUpperCaseLetter(next);
      if (isUpper && nextUpper) out += 'ZGH';
      else if (isUpper) out += 'Zgh';
      else if (nextUpper) out += 'zGh';
      else out += 'zgh';
      inWord = true;
      i += 1;
      continue;
    }

    let mapped;
    if (Object.hasOwn(UKRAINIAN_INITIAL, lower)) {
      mapped = inWord ? UKRAINIAN_NON_INITIAL[lower] : UKRAINIAN_INITIAL[lower];
    } else if (Object.hasOwn(UKRAINIAN_BASE, lower)) {
      mapped = UKRAINIAN_BASE[lower];
    } else {
      // Unrecognized Cyrillic character: preserve so latinRomanization rejects it.
      out += ch;
      inWord = true;
      continue;
    }

    if (mapped) {
      const prevLetter = inWord ? adjacentCyrillic(chars, i, -1) : undefined;
      const nextLetter = adjacentCyrillic(chars, i, 1);
      out += applyCase(mapped, isUpper, prevLetter, nextLetter);
    }
    inWord = true;
  }

  const result = latinRomanization(out);
  return result && result.length <= 2000 ? result : undefined;
}

module.exports = {
  parseInlineReading,
  latinRomanization,
  japanesePronunciation,
  ukrainianRomanization,
};
