'use strict';

const { buildPhraseBreakdownPrompt } = require('./prompt');
const { buildUsageReport } = require('../pricing');
const { getBackendName } = require('../llm-config');
const { callWithTimeout } = require('../llms/timeout');
const log = require('../log');
const {
  SCHEMA_VERSION,
  normalizeIdentityText,
  readingSyllableMismatches,
  validateBreakdownRequest,
  validateBreakdownResponse,
  validateCandidate,
  validateReadingTokens,
} = require('../schema');
const { japanesePronunciation, latinRomanization, parseInlineReading, ukrainianRomanization } = require('../reading');

const MAX_TEXT_LENGTH = 2000;
const MAX_CHUNKS = 32;
const MAX_WORDS = 32;
const MAX_EXAMPLES = 4;
const PHRASE_BREAKDOWN_MAX_TOKENS = 4096;
const PHRASE_BREAKDOWN_TIMEOUT_MS = 15000;

const FIELD_LIMITS = Object.freeze({
  gloss: 500,
  role: 200,
  explanation: 1000,
  wordSurface: 2000,
  wordText: 2000,
  wordTranslation: 500,
  grammarName: 80,
  grammarNote: 1000,
  exampleText: 500,
  exampleTranslation: 500,
  exampleRomanization: 2000,
});

class PhraseBreakdownTimeoutError extends Error {}

function parsePhraseBreakdownRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }
  if (Object.hasOwn(body, 'llm')) {
    return { error: '"llm" is server-controlled and must not be provided' };
  }
  try {
    return { value: validateBreakdownRequest(body) };
  } catch (error) {
    return { error: error.message };
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertExactFields(value, allowed, prefix) {
  const accepted = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!accepted.has(key)) throw new Error(`${prefix}.${key} is not allowed`);
  }
}

function boundedString(value, field, limit) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a nonblank string`);
  }
  if (value.length > limit) {
    throw new Error(`${field} must be at most ${limit} UTF-16 code units`);
  }
  return value;
}

function splitsSurrogatePair(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF;
}

function hasMeaningfulContent(value) {
  return /[^\p{P}\p{White_Space}]/u.test(value);
}

function assertIgnorableGap(gap, label) {
  if (hasMeaningfulContent(gap)) {
    throw new Error(`${label} leaves meaningful source content uncovered`);
  }
}

function alignChunks(source, chunks) {
  let cursor = 0;
  const aligned = chunks.map((chunk, index) => {
    const start = source.indexOf(chunk.text, cursor);
    if (start === -1) {
      throw new Error(`chunks[${index}].text does not occur in source after the preceding chunk`);
    }
    const end = start + chunk.text.length;
    if (splitsSurrogatePair(source, start) || splitsSurrogatePair(source, end)) {
      throw new Error(`chunks[${index}].text splits a UTF-16 surrogate pair`);
    }
    assertIgnorableGap(source.slice(cursor, start), `chunks[${index}]`);
    cursor = end;
    return { start, end, ...chunk };
  });
  assertIgnorableGap(source.slice(cursor), 'chunks');
  return aligned;
}

function parseModelResponse(raw) {
  if (typeof raw !== 'string') throw new Error('Model output must be text');
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw Object.assign(new Error(`Model output is not valid JSON: ${error.message}`), { errorKind: 'invalid_json' });
  }
  if (!isPlainObject(data)) throw new Error('Model output must be a JSON object');
  assertExactFields(data, ['chunks'], 'response');
  if (!Array.isArray(data.chunks) || data.chunks.length < 1 || data.chunks.length > MAX_CHUNKS) {
    throw new Error(`response.chunks must contain 1 to ${MAX_CHUNKS} items`);
  }
  return data;
}

function findSurfaceOccurrence(text, surface, occurrence) {
  let from = 0;
  for (let current = 0; current <= occurrence; current += 1) {
    const start = text.indexOf(surface, from);
    if (start === -1) return undefined;
    if (current === occurrence) {
      const end = start + surface.length;
      if (splitsSurrogatePair(text, start) || splitsSurrogatePair(text, end)) {
        return undefined;
      }
      return { start, end };
    }
    from = start + 1;
  }
  return undefined;
}

function meaningfulBounds(text, start, end) {
  const value = text.slice(start, end);
  const leading = value.match(/^[\p{P}\p{White_Space}]*/u)?.[0].length ?? 0;
  const trailing = value.match(/[\p{P}\p{White_Space}]*$/u)?.[0].length ?? 0;
  return { start: start + leading, end: end - trailing };
}

function usesReadings(lang) {
  return lang === 'ja' || lang === 'zh';
}

function hasHanCharacters(text) {
  return /[\p{Script=Han}々〆]/u.test(text);
}

function isEmptyReading(value) {
  if (value === undefined || value === null) return true;
  if (!Array.isArray(value)) return false;
  if (value.length === 0) return true;
  return value.every(
    (entry) => Array.isArray(entry)
      && entry.length === 2
      && (entry[0] === null || entry[0] === '')
      && (entry[1] === null || entry[1] === ''),
  );
}

function resolveReading(item, text, lang, field, kind, hanErrorMessage) {
  if (!hasHanCharacters(text) && isEmptyReading(item.reading)) {
    return validateReadingTokens([[text, null]], text, field);
  }
  if (!Object.hasOwn(item, 'reading')) {
    throw new Error(`${field} is required for generated ${lang} ${kind}`);
  }
  const reading = validateReadingTokens(item.reading, text, field);
  if (reading.some(([base, annotation]) => annotation === null && /\p{Script=Han}/u.test(base))) {
    throw new Error(hanErrorMessage);
  }
  return reading;
}

function deriveRomanization(lang, reading, supplied, text) {
  const bounded = typeof supplied === 'string' && supplied.length <= 2000 ? supplied : undefined;
  const result = lang === 'ja' && reading !== undefined
    ? japanesePronunciation(reading, bounded)
    : latinRomanization(bounded) || (lang === 'uk' ? ukrainianRomanization(text) : undefined);
  return result && result.length <= 2000 ? result : undefined;
}

function buildWordCandidate(item, itemIndex, chunk, request) {
  const prefix = `chunks[${chunk.index}].words[${itemIndex}]`;
  if (!isPlainObject(item)) throw new Error(`${prefix} must be an object`);
  assertExactFields(
    item,
    ['surface', 'occurrence', 'text', 'translation', 'partOfSpeech', 'senseKey', 'reading', 'romanization'],
    prefix,
  );

  const text = boundedString(item.text, `${prefix}.text`, FIELD_LIMITS.wordText);
  if (usesReadings(request.source.snapshot.lang) && parseInlineReading(text).text !== text) {
    throw new Error(`${prefix}.text must use the reading field instead of inline reading notation`);
  }
  const translation = boundedString(
    item.translation,
    `${prefix}.translation`,
    FIELD_LIMITS.wordTranslation,
  );

  const card = {
    type: 'word',
    lang: request.source.snapshot.lang,
    text,
    translation,
    partOfSpeech: item.partOfSpeech,
    senseKey: item.senseKey,
  };
  if (usesReadings(card.lang)) {
    card.reading = resolveReading(
      item,
      text,
      card.lang,
      `${prefix}.reading`,
      'words',
      `${prefix}.reading must annotate every dictionary-form Han character`,
    );
  }

  const romanization = deriveRomanization(card.lang, card.reading, item.romanization, text);
  if (romanization !== undefined) card.romanization = romanization;

  // Source hints enrich a valid dictionary Word; they do not define its identity.
  // Inflected source text may not contain the dictionary form at all.
  let localSpan;
  if (typeof item.surface === 'string'
    && item.surface.length > 0
    && item.surface.length <= FIELD_LIMITS.wordSurface
    && item.surface === item.surface.trim()
    && hasMeaningfulContent(item.surface)
    && Number.isSafeInteger(item.occurrence)
    && item.occurrence >= 0) {
    localSpan = findSurfaceOccurrence(chunk.text, item.surface, item.occurrence);
  }
  const candidate = {
    card,
    ...(localSpan === undefined ? {} : {
      sources: [{
        snapshot: request.source.snapshot,
        ...(request.source.ref === undefined ? {} : { ref: request.source.ref }),
        span: {
          start: chunk.start + localSpan.start,
          end: chunk.start + localSpan.end,
        },
      }],
    }),
  };
  validateCandidate(candidate, prefix);
  return candidate;
}

function isEquivalentWord(index, words, chunk, sourceText) {
  if (index >= words.length) {
    throw new Error(`chunks[${chunk.index}].equivalentWordIndex must index words`);
  }
  const bounds = meaningfulBounds(sourceText, chunk.start, chunk.end);
  const word = words[index];
  const coversChunk = word.sources?.some(
    (source) => source.span.start === bounds.start && source.span.end === bounds.end,
  );
  if (!coversChunk) return false;
  const encountered = sourceText.slice(bounds.start, bounds.end);
  return normalizeIdentityText(word.card.text) === normalizeIdentityText(encountered);
}

/**
 * Optional teaching extras never fail the analysis: an invalid grammar note or
 * example is dropped and its reason (field path and rule, never content) recorded.
 */
function buildGrammar(value, prefix, dropped) {
  if (value === undefined || value === null) return undefined;
  try {
    if (!isPlainObject(value)) throw new Error(`${prefix} must be an object or null`);
    assertExactFields(value, ['name', 'note'], prefix);
    return {
      name: boundedString(value.name, `${prefix}.name`, FIELD_LIMITS.grammarName),
      note: boundedString(value.note, `${prefix}.note`, FIELD_LIMITS.grammarNote),
    };
  } catch (error) {
    dropped.push(error.message);
    return undefined;
  }
}

function buildExample(item, itemPrefix, lang) {
  if (!isPlainObject(item)) throw new Error(`${itemPrefix} must be an object`);
  assertExactFields(item, ['text', 'translation', 'reading', 'romanization'], itemPrefix);

  const text = boundedString(item.text, `${itemPrefix}.text`, FIELD_LIMITS.exampleText);
  if (usesReadings(lang) && parseInlineReading(text).text !== text) {
    throw new Error(`${itemPrefix}.text must use the reading field instead of inline reading notation`);
  }
  const example = {
    text,
    translation: boundedString(
      item.translation,
      `${itemPrefix}.translation`,
      FIELD_LIMITS.exampleTranslation,
    ),
  };
  if (usesReadings(lang)) {
    example.reading = resolveReading(
      item,
      text,
      lang,
      `${itemPrefix}.reading`,
      'examples',
      `${itemPrefix}.reading must annotate every example Han character`,
    );
  }
  const romanization = deriveRomanization(lang, example.reading, item.romanization, text);
  if (romanization !== undefined) {
    example.romanization = boundedString(
      romanization,
      `${itemPrefix}.romanization`,
      FIELD_LIMITS.exampleRomanization,
    );
  }
  return example;
}

/** Keeps the first valid, distinct examples up to the limit; drops the rest with their reasons. */
function buildExamples(value, prefix, lang, dropped) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    dropped.push(`${prefix} must be null or an array`);
    return undefined;
  }
  const examples = [];
  for (const [itemIndex, item] of value.entries()) {
    const itemPrefix = `${prefix}[${itemIndex}]`;
    if (examples.length === MAX_EXAMPLES) {
      dropped.push(`${itemPrefix} exceeds the limit of ${MAX_EXAMPLES} examples`);
      continue;
    }
    try {
      const example = buildExample(item, itemPrefix, lang);
      if (examples.some((kept) => kept.text === example.text)) {
        throw new Error(`${itemPrefix}.text duplicates an earlier example`);
      }
      examples.push(example);
    } catch (error) {
      dropped.push(error.message);
    }
  }
  return examples.length ? examples : undefined;
}

/**
 * `dropped` collects why optional grammar or examples were left out; the
 * returned analysis is valid without them.
 */
function validatePhraseBreakdownResponse(raw, requestValue, dropped = []) {
  const request = validateBreakdownRequest(requestValue);
  const data = parseModelResponse(raw);
  const sourceText = request.source.snapshot.text;
  const rawChunks = data.chunks.map((value, index) => {
    if (!isPlainObject(value)) throw new Error(`chunks[${index}] must be an object`);
    assertExactFields(
      value,
      ['text', 'gloss', 'role', 'explanation', 'equivalentWordIndex', 'words', 'grammar', 'examples'],
      `chunks[${index}]`,
    );
    if (typeof value.text !== 'string' || value.text.length === 0) {
      throw new Error(`chunks[${index}].text must be a nonempty string`);
    }
    if (value.text.length > MAX_TEXT_LENGTH) {
      throw new Error(`chunks[${index}].text must be at most ${MAX_TEXT_LENGTH} UTF-16 code units`);
    }
    return { text: value.text, value, index };
  });

  const chunks = [];
  const flags = [];
  for (const aligned of alignChunks(sourceText, rawChunks)) {
    const { value, index } = aligned;
    if (!Array.isArray(value.words) || value.words.length > MAX_WORDS) {
      throw new Error(`chunks[${index}].words must be an array with at most ${MAX_WORDS} items`);
    }
    if (value.equivalentWordIndex !== null
      && (typeof value.equivalentWordIndex !== 'number'
        || !Number.isSafeInteger(value.equivalentWordIndex)
        || value.equivalentWordIndex < 0)) {
      throw new Error(`chunks[${index}].equivalentWordIndex must be a nonnegative integer or null`);
    }
    if (!hasMeaningfulContent(aligned.text)) {
      if (value.words.length !== 0 || value.equivalentWordIndex !== null) {
        throw new Error(`chunks[${index}] is punctuation-only and cannot have words or a target`);
      }
      for (const field of ['grammar', 'examples']) {
        const extra = value[field];
        if (extra != null && !(Array.isArray(extra) && extra.length === 0)) {
          dropped.push(`chunks[${index}] is punctuation-only, so its ${field} was dropped`);
        }
      }
      continue;
    }
    const grammar = buildGrammar(value.grammar, `chunks[${index}].grammar`, dropped);
    const examples = buildExamples(
      value.examples,
      `chunks[${index}].examples`,
      request.source.snapshot.lang,
      dropped,
    );

    const gloss = boundedString(value.gloss, `chunks[${index}].gloss`, FIELD_LIMITS.gloss);
    const role = boundedString(value.role, `chunks[${index}].role`, FIELD_LIMITS.role);
    const explanation = boundedString(
      value.explanation,
      `chunks[${index}].explanation`,
      FIELD_LIMITS.explanation,
    );
    const words = value.words.map((item, itemIndex) => {
      const candidate = buildWordCandidate(item, itemIndex, aligned, request);
      if (candidate.sources === undefined) {
        flags.push({
          code: 'word-source-missing',
          chunkIndex: chunks.length,
          wordIndex: itemIndex,
          reason: !Object.hasOwn(item, 'surface') && !Object.hasOwn(item, 'occurrence')
            ? 'omitted'
            : 'unresolved',
        });
      }
      return candidate;
    });
    // Kept and flagged: the web marks the reading instead of losing the Word or example.
    const lang = request.source.snapshot.lang;
    words.forEach((candidate, wordIndex) => {
      if (readingSyllableMismatches(lang, candidate.card.reading).length > 0) {
        flags.push({ code: 'reading-mismatch', chunkIndex: chunks.length, wordIndex });
      }
    });
    (examples ?? []).forEach((example, exampleIndex) => {
      if (readingSyllableMismatches(lang, example.reading).length > 0) {
        flags.push({ code: 'reading-mismatch', chunkIndex: chunks.length, exampleIndex });
      }
    });

    let target;
    // An unsupported equivalence claim cannot replace the exact source Chunk. A null claim is checked too: the
    // model often leaves it null for a chunk that is exactly one of its Words (见到 / 见到), which would show
    // the same item twice. The first Word that passes the same strict test becomes the target.
    const equivalentIndex = value.equivalentWordIndex !== null
      ? (isEquivalentWord(value.equivalentWordIndex, words, aligned, sourceText) ? value.equivalentWordIndex : null)
      : (() => {
        const found = words.findIndex((_word, wordIndex) => isEquivalentWord(wordIndex, words, aligned, sourceText));
        return found < 0 ? null : found;
      })();
    if (equivalentIndex === null) {
      target = {
        kind: 'chunk',
        card: {
          type: 'chunk',
          lang: request.source.snapshot.lang,
          text: aligned.text,
          translation: gloss,
          source: {
            snapshot: request.source.snapshot,
            ...(request.source.ref === undefined ? {} : { ref: request.source.ref }),
            span: { start: aligned.start, end: aligned.end },
          },
          role,
          explanation,
        },
      };
      validateCandidate({ card: target.card }, `chunks[${index}].target`);
    } else {
      target = { kind: 'word', index: equivalentIndex };
    }

    chunks.push({
      start: aligned.start,
      end: aligned.end,
      text: aligned.text,
      gloss,
      role,
      explanation,
      words,
      target,
      ...(grammar === undefined ? {} : { grammar }),
      ...(examples === undefined ? {} : { examples }),
    });
  }

  if (chunks.length === 0) {
    throw new Error('response.chunks must contain at least one meaningful chunk');
  }
  return { schemaVersion: SCHEMA_VERSION, chunks, flags };
}

async function performPhraseBreakdown(
  parsedRequest,
  registry,
  { timeoutMs = PHRASE_BREAKDOWN_TIMEOUT_MS, signal } = {},
) {
  const backendName = getBackendName();
  const handler = registry[backendName];
  if (!handler) throw new Error(`Configured LLM backend is not registered: ${backendName}`);
  const effectiveTimeoutMs = handler.timeoutMs || timeoutMs;
  const prompt = buildPhraseBreakdownPrompt(parsedRequest);

  const startedAt = performance.now();
  let reply;
  try {
    reply = await callWithTimeout(
      handler,
      prompt,
      { maxOutputTokens: PHRASE_BREAKDOWN_MAX_TOKENS, signal },
      effectiveTimeoutMs,
      PhraseBreakdownTimeoutError,
    );
  } catch (error) {
    const isTimeout = error instanceof PhraseBreakdownTimeoutError;
    log.error({
      event: isTimeout ? 'llm_timeout' : 'llm_error',
      failureLevel: 2,
      route: 'phrase-breakdown',
      llm: backendName,
      ...log.errorFields(error, isTimeout ? 'timeout' : 'provider_error'),
    });
    const wrapped = new Error('LLM request failed');
    wrapped.status = 502;
    throw wrapped;
  }
  const durationMs = performance.now() - startedAt;

  try {
    const dropped = [];
    const result = validatePhraseBreakdownResponse(reply && reply.text, parsedRequest, dropped);
    const usage = buildUsageReport(reply.model, reply.usage, durationMs);
    const response = { ...result, usage };
    validateBreakdownResponse(response, parsedRequest);
    // Only the count is logged: logs never carry model output, and the reasons name its fields.
    if (dropped.length) {
      log.warn({ event: 'breakdown_extras_dropped', route: 'phrase-breakdown', llm: backendName, count: dropped.length, failureLevel: 1 });
    }
    const readingMismatches = response.flags.filter((flag) => flag.code === 'reading-mismatch').length;
    if (readingMismatches) {
      log.warn({ event: 'breakdown_reading_mismatch', route: 'phrase-breakdown', llm: backendName, count: readingMismatches, failureLevel: 1 });
    }
    log.info({ event: 'usage', route: 'phrase-breakdown', llm: backendName, ...usage, failureLevel: response.flags.length > 0 || dropped.length > 0 ? 1 : 0 });
    return response;
  } catch (error) {
    log.error({
      event: 'validation_error',
      failureLevel: 2,
      route: 'phrase-breakdown',
      llm: backendName,
      rawBytes: log.byteLength(reply?.text),
      ...log.errorFields(error, 'schema'),
    }, { raw: reply?.text, error });
    const wrapped = new Error('Invalid response from LLM');
    wrapped.status = 502;
    throw wrapped;
  }
}

async function handlePhraseBreakdown(req, res, registry, opts = {}) {
  const parsed = parsePhraseBreakdownRequest(req.body || {});
  if (parsed.error) {
    log.warn({ event: 'request_invalid', route: 'phrase-breakdown', failureLevel: 2 });
    return res.status(400).json({ error: parsed.error });
  }

  try {
    const response = await performPhraseBreakdown(parsed.value, registry, opts);
    return res.status(200).json(response);
  } catch (error) {
    log.error({ event: 'request_failed', route: 'phrase-breakdown', failureLevel: 2, status: error.status || 500 }, { error });
    return res.status(error.status || 500).json({ error: error.message });
  }
}

module.exports = {
  handlePhraseBreakdown,
  performPhraseBreakdown,
  parsePhraseBreakdownRequest,
  validatePhraseBreakdownResponse,
  alignChunks,
  PHRASE_BREAKDOWN_MAX_TOKENS,
  PHRASE_BREAKDOWN_TIMEOUT_MS,
};
