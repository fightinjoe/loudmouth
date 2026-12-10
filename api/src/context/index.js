/**
 * /context handler. See docs/api/context.md.
 *
 * First step of the prompt-first guided-creation split: given a seed
 * (situation, activity, or topic) and a target language, one model call
 * returns clarifying questions, a checklist, and a seed-based artwork plan
 * (base colour and eight stamp subjects) for /phrasebook-image.
 * The client's selections feed the /phrasebook endpoint together with the
 * seed.
 *
 * REQUEST FLOW
 *   POST /context { seed, language }
 *        │  1. PARSE: validate                                  → 400
 *        ▼
 *   buildContextPrompt({ seed, language })
 *        │  2. GENERATE — one LLM call, 15s timeout                 → 502
 *        ▼
 *   validateContextResponse(raw)
 *        │  3. FINISH: parse + validate + clamp caps                → 502
 *        ▼
 *   200 { questions, checklist, artwork, usage }
 */

const { buildContextPrompt } = require('./prompt');
const { buildUsageReport } = require('../pricing');
const { getBackendName } = require('../llm-config');
const { callWithTimeout } = require('../llms/timeout');
const log = require('../log');

const { sanitizeAbility } = require('../ability');
const { PHRASEBOOK_MAX_TOPICS, STAMP_COUNT, MAX_STAMP_ACCENTS, ARTWORK_COLORS, STAMP_SIZES, validateContextArtwork, validateContextResult } = require('../schema');
const { signArtworkToken } = require('../phrasebook-image/token');

const LANGUAGES = ['zh', 'ja', 'es', 'cs', 'uk'];
const MAX_SEED_LENGTH = 200;

// Preserve the setup call's 2,000-token budget, including its artwork plan.
const CONTEXT_MAX_TOKENS = 2000;

// Latency is the primary metric (<10s). gemini-3.5-flash-lite measured
// 1.1-1.6s on the v03 baseline; the shared 15s timeout is a hard backstop.
const CONTEXT_TIMEOUT_MS = 15000;

// Prompt asks for 2-5 questions (2-5 options each) and 4-6 checklist items;
// the service clamps overflow rather than failing the call.
const MAX_QUESTIONS = 5;
const MAX_OPTIONS = 5;

class ContextTimeoutError extends Error {}

/**
 * @param {object} body   parsed request body
 * @returns {{ error: string, supported?: string[] }|{ value: { seed: string, language: string } }}
 */
function parseContextRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const { seed, language } = body;
  if (Object.hasOwn(body, 'llm')) {
    return { error: '"llm" is server-controlled and must not be provided' };
  }

  if (typeof seed !== 'string' || seed.trim() === '') {
    return { error: '"seed" is required and must be a non-empty string' };
  }
  if (seed.length > MAX_SEED_LENGTH) {
    return { error: `"seed" must be at most ${MAX_SEED_LENGTH} characters` };
  }
  if (!LANGUAGES.includes(language)) {
    return { error: `"language" must be one of: ${LANGUAGES.join(', ')}`, supported: LANGUAGES };
  }

  const ability = sanitizeAbility(body.ability);
  return { value: { seed: seed.trim(), language, ...(ability ? { ability } : {}) } };
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim() !== '';
}

const trimmed = (value) => (typeof value === 'string' ? value.trim() : value);

// Artwork is decorative and must not fail setup over a style choice: these replace a missing or unknown
// colour or stamp size.
const FALLBACK_COLOR = 'green';
const FALLBACK_SIZE = 'medium';

/**
 * Trims the artwork plan, keeps the first STAMP_COUNT stamps and the first
 * MAX_STAMP_ACCENTS accents, replaces a missing or unknown colour with
 * FALLBACK_COLOR and an unknown stamp size with FALLBACK_SIZE (each with a
 * warning), then applies the shared contract (`validateContextArtwork`).
 * A missing plan, fewer stamps, a missing, blank or overlong subject, or an
 * overlong accent throws. A null or blank accent means no accent. Stamps
 * beyond the eighth are discarded unexamined.
 */
function normalizeArtwork(artwork, warnings) {
  if (!artwork || typeof artwork !== 'object' || Array.isArray(artwork) || !Array.isArray(artwork.stamps)) {
    throw new Error('"artwork" must be an object with a stamps array');
  }
  if (artwork.stamps.length < STAMP_COUNT) throw new Error(`"artwork.stamps" must contain ${STAMP_COUNT} stamps`);
  if (artwork.stamps.length > STAMP_COUNT) warnings.push(`clamped ${artwork.stamps.length} stamps to ${STAMP_COUNT}`);
  let color = trimmed(artwork.color);
  if (!ARTWORK_COLORS.includes(color)) {
    warnings.push(`artwork.color: replaced a missing or unknown colour with ${FALLBACK_COLOR}`);
    color = FALLBACK_COLOR;
  }
  let accents = 0;
  const stamps = artwork.stamps.slice(0, STAMP_COUNT).map((stamp, i) => {
    if (!stamp || typeof stamp !== 'object' || Array.isArray(stamp)) throw new Error(`artwork.stamps[${i}] must be an object`);
    let size = trimmed(stamp.size);
    if (!STAMP_SIZES.includes(size)) {
      warnings.push(`artwork.stamps[${i}].size: replaced a missing or unknown size with ${FALLBACK_SIZE}`);
      size = FALLBACK_SIZE;
    }
    const projected = { subject: trimmed(stamp.subject), size };
    const accent = trimmed(stamp.accent);
    if (accent === undefined || accent === null || accent === '') return projected;
    if (++accents > MAX_STAMP_ACCENTS) {
      warnings.push(`artwork.stamps[${i}]: dropped an accent beyond ${MAX_STAMP_ACCENTS}`);
      return projected;
    }
    return { ...projected, accent };
  });
  return validateContextArtwork({ color, stamps }, 'artwork');
}

/**
 * Parses and validates the model's JSON. Overflow (too many questions,
 * options, checklist items, stamps or stamp accents) is clamped with a
 * warning; structural violations throw.
 *
 * @param {string} raw   model output text
 * @returns {{ response: { questions: object[], checklist: object[], artwork: object }, warnings: string[] }}
 */
function validateContextResponse(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw Object.assign(new Error(`Model output is not valid JSON: ${err.message}`), { errorKind: 'invalid_json' });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Model output must be a JSON object');
  }
  if (!Array.isArray(data.questions) || data.questions.length === 0) {
    throw new Error('"questions" must be a non-empty array');
  }
  if (!Array.isArray(data.checklist) || data.checklist.length === 0) {
    throw new Error('"checklist" must be a non-empty array');
  }

  const warnings = [];

  const seenQuestionLabels = new Set();
  let questions = data.questions.map((q, i) => {
    if (!q || typeof q !== 'object') throw new Error(`questions[${i}] must be an object`);
    if (!isNonEmptyString(q.label)) throw new Error(`questions[${i}].label must be a non-empty string`);
    const label = q.label.trim();
    if (label.length > 200) throw new Error(`questions[${i}].label must be at most 200 characters`);
    if (seenQuestionLabels.has(label)) throw new Error(`questions[${i}].label duplicates an earlier question`);
    seenQuestionLabels.add(label);
    if (!Array.isArray(q.options) || q.options.length < 2 || !q.options.every(isNonEmptyString)) {
      throw new Error(`questions[${i}].options must be an array of at least 2 non-empty strings`);
    }
    let options = q.options.map((o) => o.trim());
    if (options.some((o) => o.length > 500)) {
      throw new Error(`questions[${i}].options entries must be at most 500 characters`);
    }
    if (options.length > MAX_OPTIONS) {
      warnings.push(`questions[${i}]: clamped ${options.length} options to ${MAX_OPTIONS}`);
      options = options.slice(0, MAX_OPTIONS);
    }
    return { label, options };
  });
  if (questions.length > MAX_QUESTIONS) {
    warnings.push(`clamped ${questions.length} questions to ${MAX_QUESTIONS}`);
    questions = questions.slice(0, MAX_QUESTIONS);
  }

  let checklist = data.checklist.map((item, i) => {
    if (!item || typeof item !== 'object') throw new Error(`checklist[${i}] must be an object`);
    if (!isNonEmptyString(item.label)) throw new Error(`checklist[${i}].label must be a non-empty string`);
    const label = item.label.trim();
    if (label.length > 120) throw new Error(`checklist[${i}].label must be at most 120 characters`);
    if (typeof item.checked !== 'boolean') throw new Error(`checklist[${i}].checked must be a boolean`);
    return { label, checked: item.checked };
  });
  if (checklist.length > PHRASEBOOK_MAX_TOPICS) {
    warnings.push(`clamped ${checklist.length} checklist items to ${PHRASEBOOK_MAX_TOPICS}`);
    checklist = checklist.slice(0, PHRASEBOOK_MAX_TOPICS);
  }

  const artwork = normalizeArtwork(data.artwork, warnings);

  return { response: { questions, checklist, artwork }, warnings };
}

/**
 * Pure core: runs GENERATE + FINISH for an already-parsed request. Reused by
 * the route handler and any future eval harness.
 *
 * @param {{ seed: string, language: string }} parsedRequest
 * @param {Record<string, Function>} registry   LLM_REGISTRY
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<object>} { questions, checklist, artwork, usage }
 */
async function performContext(
  parsedRequest,
  registry,
  { timeoutMs = CONTEXT_TIMEOUT_MS, signal } = {},
) {
  const { seed, language, ability } = parsedRequest;
  const backendName = getBackendName();
  const handler = registry[backendName];
  if (!handler) {
    throw new Error(`Configured LLM backend is not registered: ${backendName}`);
  }
  const effectiveTimeoutMs = handler.timeoutMs || timeoutMs;

  const prompt = buildContextPrompt({ seed, language, ability });

  const startedAt = performance.now();
  let reply;
  try {
    reply = await callWithTimeout(
      handler, prompt, { maxOutputTokens: CONTEXT_MAX_TOKENS, signal }, effectiveTimeoutMs, ContextTimeoutError,
    );
  } catch (err) {
    if (err instanceof ContextTimeoutError) {
      log.error({ event: 'llm_timeout', route: 'context', llm: backendName, ...log.errorFields(err, 'timeout'), failureLevel: 2 });
    } else {
      log.error({ event: 'llm_error', route: 'context', llm: backendName, ...log.errorFields(err), failureLevel: 2 });
    }
    const wrapped = new Error('LLM request failed');
    wrapped.status = 502;
    throw wrapped;
  }
  const durationMs = performance.now() - startedAt;

  const usageReport = buildUsageReport(reply.model, reply.usage, durationMs);
  let result;
  let validated;
  try {
    result = validateContextResponse(reply.text);
    const artwork = { ...result.response.artwork, token: signArtworkToken(result.response.artwork.stamps) };
    validated = validateContextResult({ ...result.response, artwork, usage: usageReport });
  } catch (err) {
    log.error({ event: 'validation_error', route: 'context', llm: backendName, rawBytes: log.byteLength(reply.text), ...log.errorFields(err, 'schema'), failureLevel: 2 }, { raw: reply.text, error: err });
    const wrapped = new Error('Invalid response from LLM');
    wrapped.status = 502;
    throw wrapped;
  }

  if (result.warnings.length > 0) {
    log.warn({ event: 'context_clamped', llm: backendName, seedLength: seed.length, warnings: result.warnings, failureLevel: 1 });
  }

  const { questions, checklist } = validated;
  const failureLevel = result.warnings.length > 0 ? 1 : 0;
  log.info({ event: 'context_ok', llm: backendName, language, questions: questions.length, checklist: checklist.length, seedLength: seed.length, failureLevel });
  log.info({ event: 'usage', route: 'context', llm: backendName, ...usageReport, failureLevel });

  return validated;
}

/**
 * @param {object} req
 * @param {object} res
 * @param {Record<string, Function>} registry   LLM_REGISTRY
 * @param {{ timeoutMs?: number }} [opts]        override for tests
 */
async function handleContext(req, res, registry, opts = {}) {
  const parsed = parseContextRequest(req.body || {});
  if (parsed.error) {
    log.warn({ event: 'request_invalid', route: 'context', failureLevel: 2 });
    return res.status(400).json({
      error: parsed.error,
      ...(parsed.supported ? { supported: parsed.supported } : {}),
    });
  }

  try {
    const response = await performContext(parsed.value, registry, opts);
    return res.status(200).json(response);
  } catch (err) {
    const status = err.status || 500;
    log.error({ event: 'request_failed', route: 'context', failureLevel: 2, status }, { error: err });
    return res.status(status).json({ error: err.message });
  }
}

module.exports = {
  handleContext,
  performContext,
  parseContextRequest,
  validateContextResponse,
  CONTEXT_MAX_TOKENS,
  CONTEXT_TIMEOUT_MS,
  ContextTimeoutError,
};
