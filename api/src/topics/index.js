/**
 * /topics handler.
 *
 * Second step of the prompt-first guided-creation split: after the learner
 * answers the clarifying questions from /context, one fast model call revises
 * the /context draft topics to reflect the learner's answers and ability.
 *
 * REQUEST FLOW
 *   POST /topics { seed, language, ability, answers, draftTopics }
 *        │  1. PARSE: validate                                  → 400
 *        ▼
 *   buildTopicsPrompt({ seed, language, ability, answers, draftTopics })
 *        │  2. GENERATE — one LLM call, 15s timeout             → 502
 *        ▼
 *   validateTopicsModelResponse(raw) + validateTopicsResponse(...)
 *        │  3. FINISH: parse + validate + clamp caps            → 502
 *        ▼
 *   200 { checklist, usage }
 */

const { buildTopicsPrompt } = require('./prompt');
const { buildUsageReport } = require('../pricing');
const { getBackendName } = require('../llm-config');
const { callWithTimeout } = require('../llms/timeout');
const { ABILITIES } = require('../ability');
const { PHRASEBOOK_MAX_TOPICS, validateTopicsResponse: validateTopicsContract } = require('../schema');
const log = require('../log');

const LANGUAGES = Object.freeze(['zh', 'ja', 'es', 'cs', 'uk']);
const MAX_SEED_LENGTH = 200;
const MAX_ANSWERS = 5;
const MAX_ANSWER_LABEL_LENGTH = 200;
const MAX_ANSWER_VALUE_LENGTH = 500;
const MAX_TOPIC_LABEL_LENGTH = 120;
const ALLOWED_REQUEST_FIELDS = Object.freeze(['seed', 'language', 'ability', 'answers', 'draftTopics']);

const TOPICS_MAX_TOKENS = 600;
const TOPICS_TIMEOUT_MS = 15000;

class TopicsTimeoutError extends Error {}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * @param {object} body   parsed request body
 * @returns {{ error: string, supported?: readonly string[] }|{ value: { seed: string, language: string, ability: string, answers: Record<string, string>, draftTopics: { label: string, checked: boolean }[] } }}
 */
function parseTopicsRequest(body) {
  if (!isObject(body)) {
    return { error: 'Request body must be a JSON object' };
  }
  if (Object.hasOwn(body, 'llm')) {
    return { error: '"llm" is server-controlled and must not be provided' };
  }
  for (const key of Object.keys(body)) {
    if (!ALLOWED_REQUEST_FIELDS.includes(key)) {
      return { error: `Unknown field "${key}"` };
    }
  }

  const { seed, language, ability, answers, draftTopics } = body;
  if (!isNonEmptyString(seed)) {
    return { error: '"seed" is required and must be a non-empty string' };
  }
  if (seed.length > MAX_SEED_LENGTH) {
    return { error: `"seed" must be at most ${MAX_SEED_LENGTH} characters` };
  }
  if (!LANGUAGES.includes(language)) {
    return { error: `"language" must be one of: ${LANGUAGES.join(', ')}`, supported: LANGUAGES };
  }
  if (!ABILITIES.includes(ability)) {
    return { error: `"ability" must be one of: ${ABILITIES.join(', ')}` };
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
    if (rawLabel.length > MAX_ANSWER_LABEL_LENGTH) {
      return { error: `Every "answers" key must be at most ${MAX_ANSWER_LABEL_LENGTH} characters` };
    }
    if (!isNonEmptyString(rawValue)) {
      return { error: `Answer for "${label}" must be a non-empty string` };
    }
    if (rawValue.length > MAX_ANSWER_VALUE_LENGTH) {
      return { error: `Answer for "${label}" must be at most ${MAX_ANSWER_VALUE_LENGTH} characters` };
    }
    if (Object.hasOwn(normalizedAnswers, label)) {
      return { error: `Duplicate answer key after trimming: "${label}"` };
    }
    normalizedAnswers[label] = rawValue.trim();
  }

  if (!Array.isArray(draftTopics) || draftTopics.length < 1 || draftTopics.length > PHRASEBOOK_MAX_TOPICS) {
    return { error: `"draftTopics" must contain 1 to ${PHRASEBOOK_MAX_TOPICS} topics` };
  }
  const normalizedDraftTopics = [];
  for (let index = 0; index < draftTopics.length; index += 1) {
    const item = draftTopics[index];
    if (!isObject(item)) {
      return { error: `draftTopics[${index}] must be an object` };
    }
    for (const key of Object.keys(item)) {
      if (key !== 'label' && key !== 'checked') {
        return { error: `draftTopics[${index}].${key} is not allowed` };
      }
    }
    if (!isNonEmptyString(item.label)) {
      return { error: `draftTopics[${index}].label must be a non-empty string` };
    }
    if (item.label.length > MAX_TOPIC_LABEL_LENGTH) {
      return { error: `draftTopics[${index}].label must be at most ${MAX_TOPIC_LABEL_LENGTH} characters` };
    }
    if (typeof item.checked !== 'boolean') {
      return { error: `draftTopics[${index}].checked must be a boolean` };
    }
    normalizedDraftTopics.push({ label: item.label.trim(), checked: item.checked });
  }

  return {
    value: {
      seed: seed.trim(),
      language,
      ability,
      answers: normalizedAnswers,
      draftTopics: normalizedDraftTopics,
    },
  };
}

/**
 * Parses and validates the model's JSON. Overflow beyond PHRASEBOOK_MAX_TOPICS
 * is clamped with a warning; structural violations or duplicate topic labels throw.
 *
 * @param {string} raw   model output text
 * @returns {{ response: { checklist: { label: string, checked: boolean }[] }, warnings: string[] }}
 */
function validateTopicsResponse(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw Object.assign(new Error(`Model output is not valid JSON: ${err.message}`), { errorKind: 'invalid_json' });
  }
  if (!isObject(data)) {
    throw new Error('Model output must be a JSON object');
  }
  if (!Array.isArray(data.checklist) || data.checklist.length === 0) {
    throw new Error('"checklist" must be a non-empty array');
  }

  const warnings = [];
  const seenLabels = new Set();
  let checklist = data.checklist.map((item, i) => {
    if (!isObject(item)) throw new Error(`checklist[${i}] must be an object`);
    if (!isNonEmptyString(item.label)) throw new Error(`checklist[${i}].label must be a non-empty string`);
    const label = item.label.trim();
    if (label.length > MAX_TOPIC_LABEL_LENGTH) {
      throw new Error(`checklist[${i}].label must be at most ${MAX_TOPIC_LABEL_LENGTH} characters`);
    }
    if (seenLabels.has(label)) {
      throw new Error(`checklist[${i}].label duplicates an earlier topic`);
    }
    seenLabels.add(label);
    if (typeof item.checked !== 'boolean') throw new Error(`checklist[${i}].checked must be a boolean`);
    return { label, checked: item.checked };
  });

  if (checklist.length > PHRASEBOOK_MAX_TOPICS) {
    warnings.push(`clamped ${checklist.length} checklist items to ${PHRASEBOOK_MAX_TOPICS}`);
    checklist = checklist.slice(0, PHRASEBOOK_MAX_TOPICS);
  }

  return { response: { checklist }, warnings };
}

/**
 * Pure core: runs GENERATE + FINISH for an already-parsed request.
 *
 * @param {{ seed: string, language: string, ability: string, answers: Record<string, string>, draftTopics: { label: string, checked: boolean }[] }} parsedRequest
 * @param {Record<string, Function>} registry   LLM_REGISTRY
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ checklist: { label: string, checked: boolean }[], usage: object }>}
 */
async function performTopics(
  parsedRequest,
  registry,
  { timeoutMs = TOPICS_TIMEOUT_MS, signal } = {},
) {
  const { seed, language, ability, answers, draftTopics } = parsedRequest;
  const backendName = getBackendName();
  const handler = registry[backendName];
  if (!handler) {
    throw new Error(`Configured LLM backend is not registered: ${backendName}`);
  }
  const effectiveTimeoutMs = handler.timeoutMs || timeoutMs;

  const prompt = buildTopicsPrompt({ seed, language, ability, answers, draftTopics });

  const startedAt = performance.now();
  let reply;
  try {
    reply = await callWithTimeout(
      handler, prompt, { maxOutputTokens: TOPICS_MAX_TOKENS, signal }, effectiveTimeoutMs, TopicsTimeoutError,
    );
  } catch (err) {
    if (err instanceof TopicsTimeoutError) {
      log.error({ event: 'llm_timeout', route: 'topics', llm: backendName, ...log.errorFields(err, 'timeout'), failureLevel: 2 });
    } else {
      log.error({ event: 'llm_error', route: 'topics', llm: backendName, ...log.errorFields(err), failureLevel: 2 });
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
    result = validateTopicsResponse(reply.text);
    validated = validateTopicsContract({ ...result.response, usage: usageReport });
  } catch (err) {
    log.error({ event: 'validation_error', route: 'topics', llm: backendName, rawBytes: log.byteLength(reply.text), ...log.errorFields(err, 'schema'), failureLevel: 2 }, { raw: reply.text, error: err });
    const wrapped = new Error('Invalid response from LLM');
    wrapped.status = 502;
    throw wrapped;
  }

  if (result.warnings.length > 0) {
    log.warn({ event: 'topics_clamped', llm: backendName, seedLength: seed.length, warnings: result.warnings, failureLevel: 1 });
  }

  const { checklist } = validated;
  const failureLevel = result.warnings.length > 0 ? 1 : 0;
  log.info({ event: 'topics_ok', llm: backendName, language, checklist: checklist.length, seedLength: seed.length, failureLevel });
  log.info({ event: 'usage', route: 'topics', llm: backendName, ...usageReport, failureLevel });

  return validated;
}

/**
 * @param {object} req
 * @param {object} res
 * @param {Record<string, Function>} registry   LLM_REGISTRY
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [opts]   override for tests
 */
async function handleTopics(req, res, registry, opts = {}) {
  const parsed = parseTopicsRequest(req.body || {});
  if (parsed.error) {
    log.warn({ event: 'request_invalid', route: 'topics', failureLevel: 2 });
    return res.status(400).json({
      error: parsed.error,
      ...(parsed.supported ? { supported: parsed.supported } : {}),
    });
  }

  try {
    const response = await performTopics(parsed.value, registry, opts);
    return res.status(200).json(response);
  } catch (err) {
    const status = err.status || 500;
    log.error({ event: 'request_failed', route: 'topics', failureLevel: 2, status }, { error: err });
    return res.status(status).json({ error: err.message });
  }
}

module.exports = {
  handleTopics,
  performTopics,
  parseTopicsRequest,
  validateTopicsResponse,
  TOPICS_MAX_TOKENS,
  TOPICS_TIMEOUT_MS,
  TopicsTimeoutError,
};
