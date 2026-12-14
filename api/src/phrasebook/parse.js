'use strict';

const { randomUUID } = require('node:crypto');
const {
  LANGS,
  PARTS_OF_SPEECH,
  PHRASEBOOK_MAX_TOPICS,
  PHRASEBOOK_SCHEMA_VERSION,
  phrasebookCountOverruns,
  phrasebookReadingMismatches,
  validateCard,
  validateCandidate,
} = require('../schema');
const {
  parseInlineReading,
  latinRomanization,
  japanesePronunciation,
  ukrainianRomanization,
} = require('../reading');

const LANGUAGES = LANGS;
const { ABILITIES, DEFAULT_ABILITY, sanitizeAbility } = require('../ability');
const log = require('../log');

const MAX_SEED_LENGTH = 200;
const MAX_ANSWERS = 5;
const MAX_ANSWER_LABEL_LENGTH = 200;
const MAX_ANSWER_VALUE_LENGTH = 500;
const MIN_CHECKLIST_ITEMS = 1;
const MAX_CHECKLIST_ITEM_LENGTH = 120;

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePhrasebookRequest(body) {
  if (!isObject(body)) {
    return { error: 'Request body must be a JSON object' };
  }
  if (Object.hasOwn(body, 'llm')) {
    return { error: 'Field "llm" is not accepted; the LLM backend is configured by the server' };
  }

  const { seed, language, ability, answers, checklist } = body;
  if (typeof seed !== 'string' || !seed.trim()) {
    return { error: '"seed" is required and must be a non-empty string' };
  }
  const normalizedSeed = seed.trim();
  if (normalizedSeed.length > MAX_SEED_LENGTH) {
    return { error: `"seed" must be at most ${MAX_SEED_LENGTH} characters` };
  }
  if (!LANGUAGES.includes(language)) {
    return { error: `"language" must be one of: ${LANGUAGES.join(', ')}`, supported: LANGUAGES };
  }
  if (!isObject(answers)) {
    return { error: '"answers" is required and must be a JSON object' };
  }

  const answerEntries = Object.entries(answers);
  if (answerEntries.length > MAX_ANSWERS) {
    return { error: `"answers" must contain at most ${MAX_ANSWERS} entries` };
  }
  const normalizedAnswers = Object.create(null);
  for (const [rawLabel, rawValue] of answerEntries) {
    const label = rawLabel.trim();
    if (!label) {
      return { error: 'Every "answers" key must be non-empty' };
    }
    if (label.length > MAX_ANSWER_LABEL_LENGTH) {
      return { error: `Every "answers" key must be at most ${MAX_ANSWER_LABEL_LENGTH} characters` };
    }
    if (typeof rawValue !== 'string' || !rawValue.trim()) {
      return { error: `Answer for "${label}" must be a non-empty string` };
    }
    const value = rawValue.trim();
    if (value.length > MAX_ANSWER_VALUE_LENGTH) {
      return { error: `Answer for "${label}" must be at most ${MAX_ANSWER_VALUE_LENGTH} characters` };
    }
    if (Object.hasOwn(normalizedAnswers, label)) {
      return { error: `Duplicate answer key after trimming: "${label}"` };
    }
    normalizedAnswers[label] = value;
  }

  if (!Array.isArray(checklist)
    || checklist.length < MIN_CHECKLIST_ITEMS
    || checklist.length > PHRASEBOOK_MAX_TOPICS) {
    return { error: `"checklist" must contain ${MIN_CHECKLIST_ITEMS} to ${PHRASEBOOK_MAX_TOPICS} topics` };
  }
  const normalizedChecklist = [];
  for (let index = 0; index < checklist.length; index++) {
    const rawTopic = checklist[index];
    if (typeof rawTopic !== 'string' || !rawTopic.trim()) {
      return { error: `"checklist" item ${index} must be a non-empty string` };
    }
    const topic = rawTopic.trim();
    if (topic.length > MAX_CHECKLIST_ITEM_LENGTH) {
      return { error: `"checklist" item ${index} must be at most ${MAX_CHECKLIST_ITEM_LENGTH} characters` };
    }
    normalizedChecklist.push(topic);
  }

  return {
    value: {
      seed: normalizedSeed,
      language,
      ability: sanitizeAbility(ability) || DEFAULT_ABILITY,
      answers: normalizedAnswers,
      checklist: normalizedChecklist,
    },
  };
}

function parseModelJson(raw) {
  if (typeof raw !== 'string') {
    throw Object.assign(new Error(`Expected string from LLM, got ${typeof raw}`), { errorKind: 'invalid_json' });
  }
  const cleaned = raw.trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw Object.assign(new Error(`JSON parse failed: ${err.message}`), { errorKind: 'invalid_json' });
  }
  if (!isObject(parsed)) {
    throw new Error('Response must be a JSON object');
  }
  return parsed;
}

const GENERATION_SECTIONS = Object.freeze(['thingsToSay', 'likelyExchanges', 'words', 'exampleConversation']);
const isBoundedString = value => typeof value === 'string' && value.trim() !== '' && value.length <= 2000;
const isBoundedTitle = value => isBoundedString(value) && value.length <= MAX_CHECKLIST_ITEM_LENGTH;
const hasOnlyFields = (value, allowed) => isObject(value) && Object.keys(value).every(field => allowed.includes(field));

/**
 * Keeps alternating or repeated turns; returns the kept turns and a flag for each repeated speaker. An
 * exchange turn (`options`) is `say` plus optional `or` alternatives, read as one ordered response array.
 */
function readTurns(lines, section, options, dropped, exchangeIndex) {
  const kept = [];
  for (const line of lines) {
    const usable = hasOnlyFields(line, options ? ['speaker', 'say', 'or'] : ['speaker', 'text'])
      && (line.speaker === 'you' || line.speaker === 'partner');
    if (usable && options && (line.or === undefined || Array.isArray(line.or))) {
      const responses = [line.say, ...(line.or ?? [])];
      const text = responses.filter(isBoundedString);
      // A turn with no usable response is one dropped entry; otherwise each invalid response is.
      const drops = text.length > 0 ? responses.length - text.length : 1;
      for (let index = 0; index < drops; index++) dropped(section, 'invalid-entry');
      if (text.length > 0) kept.push({ speaker: line.speaker, text });
    } else if (usable && !options && isBoundedString(line.text)) {
      kept.push({ speaker: line.speaker, text: line.text });
    } else dropped(section, 'invalid-entry');
  }
  const repeats = [];
  kept.forEach((line, lineIndex) => {
    if (lineIndex > 0 && line.speaker === kept[lineIndex - 1].speaker) {
      repeats.push({ code: 'speaker-repeated', section, ...(exchangeIndex === undefined ? {} : { exchangeIndex }), lineIndex });
    }
  });
  return { lines: kept, repeats };
}

function readThingsToSay(value) {
  if (!Array.isArray(value)) return null;
  const flags = [];
  const kept = value.filter(isBoundedString);
  for (let index = kept.length; index < value.length; index++) flags.push({ code: 'content-dropped', section: 'thingsToSay', reason: 'invalid-entry' });
  return kept.length > 0 ? { value: kept, flags } : null;
}

function readLikelyExchanges(value) {
  if (!Array.isArray(value)) return null;
  const flags = [];
  const dropped = (section, reason) => flags.push({ code: 'content-dropped', section, reason });
  const kept = [];
  for (const exchange of value) {
    if (!hasOnlyFields(exchange, ['title', 'turns']) || !isBoundedTitle(exchange.title) || !Array.isArray(exchange.turns)) {
      dropped('likelyExchanges', 'invalid-entry');
      continue;
    }
    const { lines, repeats } = readTurns(exchange.turns, 'likelyExchanges', true, dropped, kept.length);
    if (lines.length < 2) {
      dropped('likelyExchanges', 'too-few-turns');
      continue;
    }
    kept.push({ title: exchange.title, lines });
    flags.push(...repeats);
  }
  return kept.length > 0 ? { value: kept, flags } : null;
}

/** Invalid words are dropped; a family left with one word gives it to another family, or is dropped when none remains. */
function readWords(value) {
  if (!Array.isArray(value)) return null;
  const flags = [];
  const dropped = reason => flags.push({ code: 'content-dropped', section: 'words', reason });
  const families = [];
  for (const family of value) {
    if (!hasOnlyFields(family, ['title', 'items']) || !isBoundedTitle(family.title) || !Array.isArray(family.items)) {
      dropped('invalid-entry');
      continue;
    }
    const items = family.items.filter(isBoundedString);
    for (let index = items.length; index < family.items.length; index++) dropped('invalid-entry');
    if (items.length > 0) families.push({ title: family.title, items });
  }
  const singles = families.filter(family => family.items.length === 1);
  let kept = families.filter(family => family.items.length > 1);
  if (kept.length === 0 && singles.length > 1) kept = [singles.shift()];
  for (const single of singles) {
    if (kept.length === 0) {
      dropped('single-word-family');
      continue;
    }
    // The nearest earlier kept family in reply order, else the first later one.
    const position = families.indexOf(single);
    const target = [...kept].reverse().find(family => families.indexOf(family) < position) ?? kept[0];
    target.items.push(single.items[0]);
    flags.push({ code: 'word-family-merged', section: 'words', target });
  }
  kept.sort((a, b) => families.indexOf(a) - families.indexOf(b));
  for (const flag of flags) {
    if (flag.code === 'word-family-merged') {
      flag.familyIndex = kept.indexOf(flag.target);
      delete flag.target;
    }
  }
  return { value: kept, flags };
}

function readExampleConversation(value) {
  if (!Array.isArray(value)) return null;
  const flags = [];
  const { lines, repeats } = readTurns(value, 'exampleConversation', false, (section, reason) => flags.push({ code: 'content-dropped', section, reason }));
  return lines.length >= 2 ? { value: lines, flags: [...flags, ...repeats] } : null;
}

/**
 * Reads one English reply (one untitled topic; code owns the title) item by item. Throws only when the reply
 * cannot be used at all: invalid JSON or a wrong set of top-level fields. Otherwise each section is its
 * repaired content with flags, or null when it is unusable (missing, wrong type, or below its minimum after
 * drops) and needs another attempt. Counts have minimums only here: overruns are kept and flagged during
 * assembly (PHRASEBOOK_COUNT_LIMITS); the response schema sent to the provider is what caps them.
 */
function readGenerationReply(raw, title) {
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_CHECKLIST_ITEM_LENGTH) {
    throw new Error('title must be a bounded, nonblank topic title');
  }
  const parsed = parseModelJson(raw);
  assertExactFields(parsed, GENERATION_SECTIONS, 'response');
  return {
    title,
    sections: {
      thingsToSay: readThingsToSay(parsed.thingsToSay),
      likelyExchanges: readLikelyExchanges(parsed.likelyExchanges),
      words: readWords(parsed.words),
      exampleConversation: readExampleConversation(parsed.exampleConversation),
    },
  };
}

/** Sections no attempt could use; another attempt can fill them. */
function unusableSections(attempts) {
  return GENERATION_SECTIONS.filter(section => attempts.every(attempt => attempt.sections[section] === null));
}

/**
 * Builds one topic from read attempts of the same topic: each section comes from the earliest attempt that
 * could use it, with that attempt's flags. A section no attempt could use is left empty with `section-missing`.
 */
function combineGenerationAttempts(attempts) {
  const topic = { title: attempts[0].title };
  const flags = [];
  for (const section of GENERATION_SECTIONS) {
    const found = attempts.map(attempt => attempt.sections[section]).find(Boolean);
    topic[section] = found ? found.value : [];
    flags.push(...(found ? found.flags : [{ code: 'section-missing', section }]));
  }
  return { topic, flags };
}

/**
 * One attempt for one topic: the repaired topic, its flags (without group indexes), and failure level 1 when
 * anything was repaired. Evaluation tools use it; the route combines attempts itself.
 */
function validateGenerationResponse(raw, title) {
  const { topic, flags } = combineGenerationAttempts([readGenerationReply(raw, title)]);
  return { topic, flags, failureLevel: flags.length > 0 ? 1 : 0 };
}

// One shared traversal defines translation indexes and assembly indexes.
function flattenTopic(topic) {
  return {
    phrases: [
      ...topic.thingsToSay,
      ...topic.likelyExchanges.flatMap(exchange => exchange.lines.flatMap(line => line.text)),
      ...topic.exampleConversation.map(line => line.text),
    ],
    words: topic.words.flatMap(family => family.items),
  };
}

function boundedString(value, prefix) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) {
    throw new Error(`${prefix} must be a nonblank string of at most 2000 characters`);
  }
  return value;
}

function assertExactFields(value, allowed, prefix) {
  if (!isObject(value)) throw new Error(`${prefix} must be an object`);
  for (const field of Object.keys(value)) {
    if (!allowed.includes(field)) throw new Error(`${prefix}.${field} is not allowed`);
  }
}

function translatedString(value, prefix) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${prefix} must be a non-empty string`);
  }
  const normalized = value.trim();
  if (normalized.length > 2000) throw new Error(`${prefix} must be at most 2000 characters`);
  if (!parseInlineReading(normalized).text.trim()) {
    throw new Error(`${prefix} is empty after removing stray reading brackets`);
  }
  return normalized;
}

function validateSourceLocation(value, prefix, phrases) {
  assertExactFields(value, ['phraseIndex', 'surface', 'occurrence'], prefix);
  if (!Number.isSafeInteger(value.phraseIndex) || value.phraseIndex < 0 || value.phraseIndex >= phrases.length) {
    throw new Error(`${prefix}.phraseIndex must reference a translated phrase`);
  }
  boundedString(value.surface, `${prefix}.surface`);
  if (value.surface !== value.surface.trim() || !/[\p{L}\p{N}]/u.test(value.surface)
    || parseInlineReading(value.surface).text !== value.surface) {
    throw new Error(`${prefix}.surface must be exact, unpadded target content without reading markup`);
  }
  if (!Number.isSafeInteger(value.occurrence) || value.occurrence < 0) {
    throw new Error(`${prefix}.occurrence must be a nonnegative integer`);
  }
  locateSurface(parseInlineReading(phrases[value.phraseIndex]).text, value, prefix);
  return { phraseIndex: value.phraseIndex, surface: value.surface, occurrence: value.occurrence };
}

/**
 * Keys for every English phrase and Word, in `flattenTopic` order. The translation input carries them and the
 * model returns them with each translation, so a translation stays with its English line even when the model
 * skips or reorders entries; keys never reach the response.
 */
function translationKeys(topic) {
  return {
    phrases: [
      ...topic.thingsToSay.map((_, i) => `s${i}`),
      ...topic.likelyExchanges.flatMap((exchange, e) => exchange.lines.flatMap((line, l) => line.text.map((_, o) => `x${e}.${l}.${o}`))),
      ...topic.exampleConversation.map((_, i) => `c${i}`),
    ],
    words: topic.words.flatMap((family, f) => family.items.map((_, i) => `w${f}.${i}`)),
  };
}

/**
 * The English topic as the translation model reads it: every phrase and Word as `{key, text}`. A missing section is
 * empty: admission (`buildWorkPlan` in api/src/protection/policy.js) measures the prompt built from an empty topic.
 */
function keyedTranslationTopic(topic) {
  const { title, thingsToSay = [], likelyExchanges = [], words = [], exampleConversation = [] } = topic ?? {};
  return {
    title,
    thingsToSay: thingsToSay.map((text, i) => ({ key: `s${i}`, text })),
    likelyExchanges: likelyExchanges.map((exchange, e) => ({
      title: exchange.title,
      lines: exchange.lines.map((line, l) => ({
        speaker: line.speaker,
        options: line.text.map((text, o) => ({ key: `x${e}.${l}.${o}`, text })),
      })),
    })),
    words: words.map((family, f) => ({
      title: family.title,
      items: family.items.map((text, i) => ({ key: `w${f}.${i}`, text })),
    })),
    exampleConversation: exampleConversation.map((line, i) => ({ key: `c${i}`, speaker: line.speaker, text: line.text })),
  };
}

/**
 * A phrase entry is the string "key|text", or "key|text|romanization" for Japanese; it becomes `{key, text,
 * romanization?}`. The key ends at the first "|"; a Japanese romanization follows the last one.
 */
function phraseEntry(value, language) {
  if (typeof value !== 'string') return undefined;
  const split = value.indexOf('|');
  if (split < 1) return undefined;
  const key = value.slice(0, split).trim();
  let text = value.slice(split + 1);
  let romanization;
  if (language === 'ja') {
    const last = text.lastIndexOf('|');
    if (last >= 0) { romanization = text.slice(last + 1).trim(); text = text.slice(0, last); }
  }
  return { key, text, ...(romanization === undefined ? {} : { romanization }) };
}

/** Indexes keyed reply entries by key; unknown, duplicate and malformed entries are noted and ignored. */
function entriesByKey(list, keys, section, repairs) {
  const known = new Set(keys);
  const byKey = new Map();
  for (const entry of list) {
    const key = isObject(entry) ? entry.key : undefined;
    if (typeof key !== 'string' || !known.has(key)) { repairs.push(`${section}: unknown key ignored`); continue; }
    if (byKey.has(key)) { repairs.push(`${section}: duplicate key ${key} ignored`); continue; }
    byKey.set(key, entry);
  }
  return byKey;
}

// A conversation line (an exchange turn's main line or an example line) cannot be dropped without breaking the
// conversation, so a broken one still rejects the attempt (owner decision 2026-12-03: a "translation unavailable"
// display is planned instead). `position` names the line by section, indexes and key, and says whether its
// translation was missing or invalid; it carries no content, so it is logged with the rejection.
class ConversationLineError extends Error {
  constructor(message, position) {
    super(message);
    this.position = position;
  }
}

const SENSE_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function senseKeySlug(value) {
  return String(value ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 120).replace(/-+$/u, '');
}

// An exchange turn's first response ("x<e>.<l>.0") or an example line ("c<i>"): a line the conversation needs.
function isConversationKey(key) {
  return /^c\d+$/u.test(key) || /^x\d+\.\d+\.0$/u.test(key);
}

function unannotatedHan(target) {
  return parseInlineReading(target).reading.some(([base, annotation]) => annotation === null && /\p{Script=Han}/u.test(base));
}

/**
 * Reads one topic's keyed translation with soft checks (owner decision 2026-12-03: content checks are soft; only a
 * topic with nothing usable fails). Each translation is matched to its English entry by `key` (owner decision
 * 2026-12-04), never by position. An unreadable reply or unknown top-level fields reject the attempt. Item problems
 * are repaired or dropped:
 * - unknown, duplicate or malformed keys are ignored; an English entry whose key is missing has no translation;
 * - a part of speech in the wrong case is lowercased, an unknown one becomes "other"; a malformed `senseKey` is
 *   rebuilt from it or from the English Word;
 * - a Word without a translation, with an invalid target, unknown fields, or (ja, zh) a Han character without a
 *   reading is dropped, and a family left with one Word is dropped;
 * - a Things to say line or an alternative exchange response without a usable translation, or (ja, zh) with a Han
 *   character without a reading, is dropped; a conversation line whose only problem is a missing reading is kept
 *   without that reading (interim, owner decision 2026-12-04);
 * - a conversation line without a usable translation rejects the attempt (see `ConversationLineError`).
 * Each drop adds a `content-dropped` flag, and an emptied Things to say adds `section-missing`. The result carries
 * the English topic without the dropped entries; assembly must use it.
 */
function validateTranslationResponse(raw, topic, language) {
  const parsed = parseModelJson(raw);
  const english = flattenTopic(topic);
  const keys = translationKeys(topic);
  const cjk = language === 'ja' || language === 'zh';
  assertExactFields(parsed, ['phrases', 'words'], 'response');
  for (const section of ['phrases', 'words']) {
    if (!Array.isArray(parsed[section])) throw new Error(`"${section}" must be an array`);
  }
  const repairs = [];
  const romanizationField = language === 'ja' ? ['romanization'] : [];
  const phraseEntries = entriesByKey(parsed.phrases.map(value => phraseEntry(value, language)), keys.phrases, 'phrases', repairs);
  const wordEntries = entriesByKey(parsed.words, keys.words, 'words', repairs);
  const phraseRomanizations = [];
  const phraseDropReasons = [];
  const phraseTargets = keys.phrases.map((key, index) => {
    const entry = phraseEntries.get(key);
    try {
      if (entry === undefined) throw new Error('no translation');
      assertExactFields(entry, ['key', 'text', ...romanizationField], `phrases.${key}`);
      const target = translatedString(entry.text, `phrases.${key}`);
      buildCard({ language, target, type: 'phrase', translation: english.phrases[index] });
      if (cjk && unannotatedHan(target)) {
        // Interim (owner decision 2026-12-04): a conversation line whose only problem is a missing reading is kept
        // without that reading, because dropping it would reject the topic; other phrases are dropped.
        if (!isConversationKey(key)) throw new Error(`phrases.${key} must annotate every Han character`);
        repairs.push(`phrases.${key} kept without every reading`);
      }
      phraseRomanizations[index] = entry.romanization;
      return target;
    } catch (error) {
      repairs.push(`phrases.${key} dropped`); // no error text: logs carry no provider content
      phraseDropReasons[index] = entry === undefined ? 'missing' : 'invalid';
      return null;
    }
  });
  const wordRomanizations = [];
  const words = keys.words.map((key, index) => {
    const prefix = `words.${key}`;
    try {
      const value = wordEntries.get(key);
      if (value === undefined) throw new Error('no translation');
      assertExactFields(value, ['key', 'target', 'partOfSpeech', 'senseKey', 'source', ...romanizationField], prefix);
      const target = translatedString(value.target, `${prefix}.target`);
      let partOfSpeech = value.partOfSpeech;
      if (!PARTS_OF_SPEECH.includes(partOfSpeech)) {
        const lower = String(partOfSpeech ?? '').trim().toLowerCase();
        partOfSpeech = PARTS_OF_SPEECH.includes(lower) ? lower : 'other';
        repairs.push(`${prefix}.partOfSpeech repaired`);
      }
      let senseKey = value.senseKey;
      if (typeof senseKey !== 'string' || senseKey.length > 120 || !SENSE_KEY_PATTERN.test(senseKey)) {
        senseKey = senseKeySlug(senseKey) || senseKeySlug(english.words[index]) || 'word';
        repairs.push(`${prefix}.senseKey rebuilt`);
      }
      buildCard({ language, target, type: 'word', translation: english.words[index], partOfSpeech, senseKey });
      wordRomanizations[index] = value.romanization;
      return { target, partOfSpeech, senseKey, ...(Object.hasOwn(value, 'source') ? { rawSource: value.source } : {}) };
    } catch (error) {
      repairs.push(`${prefix} dropped`);
      return null;
    }
  });

  // Repairs are logged before a rejected conversation line propagates, so a rejected attempt shows them too.
  let result;
  try {
    result = applyTranslationDrops(topic, phraseTargets, phraseDropReasons, words, { phraseRomanizations, wordRomanizations }, language, keys);
  } finally {
    if (repairs.length) {
      log.warn({ event: 'phrasebook_translation_repair', failureLevel: 1, repairs: repairs.slice(0, 20), count: repairs.length, ...(result ? {} : { rejected: true }) });
    }
  }
  if (repairs.length) result.failureLevel = 1;
  return result;
}

/** Removes dropped entries from the English topic and the translation together, keeping indexes aligned. */
function applyTranslationDrops(topic, phraseTargets, phraseDropReasons, words, romanizations, language, keys) {
  const flags = [];
  const dropped = section => ({ code: 'content-dropped', section, reason: 'invalid-entry' });
  const phraseMap = new Map(); // original flat phrase index -> kept index
  const keptPhrases = [];
  const keepPhrase = index => {
    phraseMap.set(index, keptPhrases.length);
    keptPhrases.push(index);
  };
  let index = 0;
  const thingsToSay = topic.thingsToSay.filter(() => {
    const ok = phraseTargets[index] !== null;
    if (ok) keepPhrase(index); else flags.push(dropped('thingsToSay'));
    index++;
    return ok;
  });
  const likelyExchanges = topic.likelyExchanges.map((exchange, exchangeIndex) => ({
    ...exchange,
    lines: exchange.lines.map((line, lineIndex) => {
      const text = line.text.filter((_, option) => {
        const ok = phraseTargets[index] !== null;
        if (!ok && option === 0) {
          throw new ConversationLineError(`likelyExchanges[${exchangeIndex}].lines[${lineIndex}] has no usable translation`, {
            section: 'likelyExchanges', exchangeIndex, lineIndex, phraseKey: keys.phrases[index], dropReason: phraseDropReasons[index],
          });
        }
        if (ok) keepPhrase(index); else flags.push(dropped('likelyExchanges'));
        index++;
        return ok;
      });
      return { ...line, text };
    }),
  }));
  const exampleConversation = topic.exampleConversation.map((line, lineIndex) => {
    if (phraseTargets[index] === null) {
      throw new ConversationLineError(`exampleConversation[${lineIndex}] has no usable translation`, {
        section: 'exampleConversation', lineIndex, phraseKey: keys.phrases[index], dropReason: phraseDropReasons[index],
      });
    }
    keepPhrase(index++);
    return line;
  });
  if (topic.thingsToSay.length > 0 && thingsToSay.length === 0) flags.push({ code: 'section-missing', section: 'thingsToSay' });
  if (thingsToSay.length + likelyExchanges.length + exampleConversation.length === 0) {
    throw new ConversationLineError('topic has no usable phrases after translation');
  }

  const keptWords = [];
  let wordIndex = 0;
  const families = [];
  const familyMap = new Map(); // original family index -> kept index, for word-family-merged flags
  for (const [familyIndex, family] of topic.words.entries()) {
    const items = [];
    const entries = [];
    for (const item of family.items) {
      const word = words[wordIndex];
      if (word === null) flags.push(dropped('words'));
      else { items.push(item); entries.push({ index: wordIndex, word }); }
      wordIndex++;
    }
    if (items.length >= 2) {
      familyMap.set(familyIndex, families.length);
      families.push({ ...family, items });
      keptWords.push(...entries);
    } else if (items.length === 1) {
      flags.push({ code: 'content-dropped', section: 'words', reason: 'single-word-family' });
    }
  }

  const phrases = keptPhrases.map(original => phraseTargets[original]);
  const result = { failureLevel: flags.length ? 1 : 0, flags, phrases };
  result.words = keptWords.map(({ word }, newIndex) => {
    const { rawSource, ...rest } = word;
    if (rawSource === undefined) return rest;
    try {
      if (!isObject(rawSource)) throw new Error('source must be an object');
      assertExactFields(rawSource, ['phraseKey', 'surface', 'occurrence'], `words[${newIndex}].source`);
      const mapped = phraseMap.get(keys.phrases.indexOf(rawSource.phraseKey));
      if (mapped === undefined) throw new Error('source phrase was dropped or does not exist');
      const { phraseKey, ...location } = rawSource;
      const source = validateSourceLocation({ ...location, phraseIndex: mapped }, `words[${newIndex}].source`, phrases);
      return { ...rest, source };
    } catch {
      result.flags.push({ code: 'vocab-source-missing', wordIndex: newIndex, reason: 'unresolved' });
      result.failureLevel = 1;
      return rest;
    }
  });
  if (language === 'ja') {
    // Each kept entry's own romanization; a missing or non-Latin one is rebuilt from its readings.
    for (const [field, kept, targets, supplied, capitalize] of [
      ['phraseRomanizations', keptPhrases, result.phrases, romanizations.phraseRomanizations, true],
      ['wordRomanizations', keptWords.map(entry => entry.index), result.words.map(({ target }) => target), romanizations.wordRomanizations, false],
    ]) {
      result[field] = targets.map((target, keptIndex) => {
        const value = supplied[kept[keptIndex]];
        const normalized = latinRomanization(typeof value === 'string' && value.length <= 2000 ? value : undefined);
        if (normalized) return normalized;
        const fallback = japanesePronunciation(parseInlineReading(target).reading, undefined, { capitalize });
        result.failureLevel = 1;
        log.warn({
          event: 'phrasebook_romanization_fallback', failureLevel: 1, field, index: keptIndex,
          reason: value === undefined ? 'missing_entry' : 'invalid_entry', available: !!fallback,
        });
        return fallback;
      });
    }
  }
  result.topic = { ...topic, thingsToSay, likelyExchanges, words: families, exampleConversation };
  result.familyMap = familyMap;
  return result;
}

function buildCard({
  language,
  target,
  romanization,
  translation,
  type,
  partOfSpeech,
  senseKey,
}) {
  const parsed = language === 'ja' || language === 'zh' ? parseInlineReading(target) : { text: target, reading: undefined };
  const card = {
    type,
    lang: language,
    text: parsed.text,
    translation,
    ...(type === 'word' ? { partOfSpeech, senseKey } : {}),
  };
  if ((language === 'ja' || language === 'zh')
    && type === 'word'
    && parsed.reading.some(([base, annotation]) => (
      annotation === null && /\p{Script=Han}/u.test(base)
    ))) {
    throw new Error(`${type} card.reading must annotate every dictionary-form Han character`);
  }

  if (language === 'ja' || language === 'zh') card.reading = parsed.reading;
  if (language === 'ja' && romanization) card.romanization = romanization;
  if (language === 'uk') {
    const ukRomanization = romanization || ukrainianRomanization(parsed.text);
    if (ukRomanization) card.romanization = ukRomanization;
  }

  return validateCard(card, `${type} card`);
}

function snapshotForPhrase(card) {
  return {
    lang: card.lang,
    text: card.text,
    translation: card.translation,
    ...(card.reading === undefined ? {} : { reading: card.reading }),
    ...(card.romanization === undefined ? {} : { romanization: card.romanization }),
  };
}

function splitsSurrogatePair(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff
    && after >= 0xdc00 && after <= 0xdfff;
}


function locateSurface(text, source, prefix) {
  let start = -1;
  let from = 0;
  for (let index = 0; index <= source.occurrence; index++) {
    start = text.indexOf(source.surface, from);
    if (start < 0) {
      throw new Error(`${prefix} does not select an existing surface occurrence`);
    }
    from = start + 1;
  }
  const end = start + source.surface.length;
  if (splitsSurrogatePair(text, start) || splitsSurrogatePair(text, end)) {
    throw new Error(`${prefix} must not split a UTF-16 surrogate pair`);
  }
  return { start, end };
}

/** `generationFlags[i]` holds topic i's English repair flags from combineGenerationAttempts. */
function assemblePhrasebook({ seed, language, topics, generationFlags = [], translations }) {
  if (translations.length !== topics.length) throw new Error('Translation result count does not match topic count');
  const flags = [];
  const groups = topics.map((topic, topicIndex) => {
    const translated = translations[topicIndex];
    const source = flattenTopic(topic);
    const phrases = source.phrases.map((english, index) => ({
      id: randomUUID(),
      card: buildCard({
        language, target: translated.phrases[index], type: 'phrase', translation: english,
        romanization: translated.phraseRomanizations?.[index],
      }),
    }));
    let phraseIndex = 0;
    const thingsToSay = topic.thingsToSay.map(() => phrases[phraseIndex++]);
    const likelyExchanges = topic.likelyExchanges.map(exchange => ({
      id: randomUUID(), title: exchange.title,
      lines: exchange.lines.map(line => ({
        speaker: line.speaker, responses: line.text.map(() => phrases[phraseIndex++]),
      })),
    }));
    const exampleConversation = topic.exampleConversation.map(line => ({
      ...phrases[phraseIndex++], speaker: line.speaker,
    }));
    let wordIndex = 0;
    const words = topic.words.map(family => ({
      id: randomUUID(), title: family.title,
      items: family.items.map(english => {
        const index = wordIndex++;
        const translatedWord = translated.words[index];
        const card = buildCard({
          language, target: translatedWord.target, romanization: translated.wordRomanizations?.[index],
          translation: english, type: 'word', partOfSpeech: translatedWord.partOfSpeech, senseKey: translatedWord.senseKey,
        });
        const hint = translatedWord.source;
        const phrase = hint === undefined ? undefined : phrases[hint.phraseIndex];
        return validateCandidate({
          card,
          ...(hint === undefined ? {} : {
            sources: [{
              snapshot: snapshotForPhrase(phrase.card), ref: { occurrenceId: phrase.id },
              span: locateSurface(phrase.card.text, hint, `words[${index}].source`),
            }],
          }),
        }, `group[${topicIndex}].words[${index}]`);
      }),
    }));
    for (const { code, ...flag } of generationFlags[topicIndex] ?? []) flags.push({ code, groupIndex: topicIndex, ...flag });
    for (const flag of translated.flags || []) flags.push({ ...flag, groupIndex: topicIndex });
    const group = { id: randomUUID(), title: topic.title, thingsToSay, likelyExchanges, words, exampleConversation };
    for (const overrun of phrasebookCountOverruns(group)) flags.push({ code: 'count-overrun', groupIndex: topicIndex, ...overrun });
    // The card is kept: a reading that misses a syllable is still mostly right and the learner sees a marker.
    for (const mismatch of phrasebookReadingMismatches(group)) flags.push({ code: 'reading-mismatch', groupIndex: topicIndex, ...mismatch });
    return group;
  });
  return { schemaVersion: PHRASEBOOK_SCHEMA_VERSION, title: seed, groups, flags };
}

module.exports = {
  parsePhrasebookRequest,
  readGenerationReply,
  unusableSections,
  combineGenerationAttempts,
  validateGenerationResponse,
  validateTranslationResponse,
  ConversationLineError,
  translationKeys,
  keyedTranslationTopic,
  assemblePhrasebook,
  flattenTopic,
  LANGUAGES,
  ABILITIES,
  MAX_SEED_LENGTH,
  MAX_ANSWERS,
  MAX_ANSWER_LABEL_LENGTH,
  MAX_ANSWER_VALUE_LENGTH,
  MIN_CHECKLIST_ITEMS,
  MAX_CHECKLIST_ITEM_LENGTH,
};
