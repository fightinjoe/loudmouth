'use strict';

const { createHash } = require('node:crypto');
const { PRICING, callBoundMicros } = require('../pricing');
const { measureInput } = require('../llms/bounds');
const { getBackendName, getPhrasebookGenerationBackendName, getPhrasebookGenerationFallbackBackendName, LLM_REGISTRY } = require('../llm-config');
const { parseContextRequest, CONTEXT_MAX_TOKENS, CONTEXT_TIMEOUT_MS } = require('../context');
const { parseTopicsRequest, TOPICS_MAX_TOKENS, TOPICS_TIMEOUT_MS } = require('../topics');
const { parsePhrasebookTitleRequest, PHRASEBOOK_TITLE_MAX_TOKENS, PHRASEBOOK_TITLE_TIMEOUT_MS } = require('../phrasebook-title');
const { parsePhraseBreakdownRequest, PHRASE_BREAKDOWN_MAX_TOKENS, PHRASE_BREAKDOWN_TIMEOUT_MS } = require('../phrase-breakdown');
const { parsePhrasebookRequest } = require('../phrasebook/parse');
const { topicWorkLimits, generationTasks, buildGenerationResponseJsonSchema,
  PHRASEBOOK_GENERATION_MAX_TOKENS, PHRASEBOOK_TRANSLATION_MAX_TOKENS } = require('../phrasebook');
const { buildPhrasebookGenerationPrompt, buildPhrasebookTranslationPrompt } = require('../phrasebook/prompt');
const { buildContextPrompt } = require('../context/prompt');
const { buildTopicsPrompt } = require('../topics/prompt');
const { buildPhrasebookTitlePrompt } = require('../phrasebook-title/prompt');
const { buildPhraseBreakdownPrompt } = require('../phrase-breakdown/prompt');
const { PHRASEBOOK_MAX_TOPICS } = require('../schema');
const { parsePhrasebookImageRequest } = require('../phrasebook-image');
const { GENAI_MODEL, GENAI_FLASH_MODEL } = require('../llms/genai');
const { DEEPSEEK_MODEL, OPENROUTER_GEMINI_MODEL } = require('../llms/openrouter');
const MODELS = { 'gemini-3.5-flash-lite': GENAI_MODEL, 'openrouter-gemini-3.5-flash-lite': OPENROUTER_GEMINI_MODEL,
  'g-flash': GENAI_FLASH_MODEL, 'deepseek-v4.1-flash': DEEPSEEK_MODEL };
const PARSERS = { '/context': parseContextRequest, '/topics': parseTopicsRequest,
  '/phrasebook-title': parsePhrasebookTitleRequest,
  '/phrase-breakdown': parsePhraseBreakdownRequest, '/phrasebook': parsePhrasebookRequest };

function parseRouteInput(path, body) {
  if (path === '/phrasebook-image') {
    try { return { value: parsePhrasebookImageRequest(body) }; }
    catch (error) { return { error: error.message }; }
  }
  return PARSERS[path] ? PARSERS[path](body) : { error: 'Unknown route' };
}

function knownRate(backend) {
  const rate = PRICING[MODELS[backend]];
  return rate && [rate.inputPer1M, rate.outputPer1M].every(value => Number.isFinite(value) && value >= 0);
}

function getPricingStatus({ now = Date.now() } = {}) {
  const verifiedAt = process.env.PRICING_VERIFIED_AT || '';
  const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(verifiedAt) ? Date.parse(verifiedAt) : NaN;
  const canonical = Number.isFinite(time) && new Date(time).toISOString().replace('.000Z', 'Z')
    === verifiedAt.replace('.000Z', 'Z');
  const expiresAt = canonical ? time + 30 * 86400000 : null;
  let modelsValid = false;
  try { modelsValid = knownRate(getBackendName()) && knownRate(getPhrasebookGenerationBackendName()); } catch { /* Invalid config fails closed. */ }
  const pricingVersion = createHash('sha256').update(JSON.stringify({ rates: PRICING,
    imageReserveMicros: process.env.IMAGE_RESERVE_MICROS || null, verifiedAt })).digest('hex');
  return { pricingVersion, expiresAt, valid: Boolean(modelsValid && expiresAt && time <= now && now < expiresAt) };
}

function unavailable() {
  return Object.assign(new Error('Model admission pricing is unavailable'), {
    status: 503, code: 'ADMISSION_UNAVAILABLE', retryAfterSeconds: 30,
  });
}

// The generated English topic and the translation reply schema inside one translation call, in
// measured bytes. A generation reply holds at most PHRASEBOOK_GENERATION_MAX_TOKENS tokens; English JSON
// averages about 4 bytes per token measured with its escapes, so 8 bytes per token leaves twice that.
// The count is not a tokenizer fact, so it is enforced: `runWithWork` refuses a translation call whose
// measured input is larger than its backend's `maxInputBytes`, before any provider work.
const ENGLISH_BYTES_PER_TOKEN = 8;
const TRANSLATION_SOURCE_BYTES = PHRASEBOOK_GENERATION_MAX_TOKENS * ENGLISH_BYTES_PER_TOKEN;

function rates(name) {
  const rate = PRICING[MODELS[name]];
  return { inputPer1M: rate.inputPer1M, outputPer1M: rate.outputPer1M };
}

// The measured input of a prompt the route builds from the parsed request.
function measured(build, responseJsonSchema) {
  try { return measureInput(build(), responseJsonSchema); } catch { throw unavailable(); }
}

// The most one topic can be charged in a stage: its backends from the dearest down, each up to its call
// limit. `price(name)` is one call's bound on that backend (`callBoundMicros` in src/pricing.js).
function stageMicros({ calls, billableCalls }, price) {
  const prices = Object.entries(calls).map(([name, limit]) => [price(name), limit])
    .sort((a, b) => b[0] - a[0]);
  let left = billableCalls;
  let micros = 0;
  for (const [each, limit] of prices) {
    const used = Math.min(left, limit);
    micros += used * each;
    left -= used;
  }
  return micros;
}

/*
 * The admission reserve is a true upper bound on what the admitted work can be billed:
 *   reserve = ceil(1.25 x sum over billable calls of callBoundMicros(input bytes, output cap)).
 * Each call's input bound is derived from the actual request and the fixed prompt templates:
 * - /context, /topics, /phrasebook-title, /phrase-breakdown and /phrasebook English generation build their
 *   prompt from the request alone, so admission builds the same prompt (and reply schema) with the
 *   route's own builder and measures it exactly as `runWithWork` measures the call.
 * - /phrasebook translation also carries the generated English topic and a reply schema that depends
 *   on it. Its bound is the translation prompt built from the request with an empty topic and schema,
 *   plus TRANSLATION_SOURCE_BYTES, which `runWithWork` enforces.
 * Each backend's `maxInputBytes` is the largest of its calls' bounds, and `runWithWork` refuses a call
 * that measures more, so no call can be billed for more input than was reserved. Call counts and the
 * 1.25 margin are unchanged. docs/api-design.md#api-protection describes the same rule.
 */
// The overrides exist for the local development launcher, which reserves nothing; the router passes none.
function buildWorkPlan(path, parsedRequest, {
  pricing = getPricingStatus(), imageReserveMicros = Number(process.env.IMAGE_RESERVE_MICROS),
} = {}) {
  if (!pricing.valid) throw unavailable();
  if (path === '/phrasebook-image') {
    if (!Number.isSafeInteger(imageReserveMicros) || imageReserveMicros <= 0) throw unavailable();
    // One stamp sheet is billed almost the same every time (one image's output tokens and a short prompt),
    // so the verified reserve is its bound: an image attempt whose bill is unknown is charged it.
    return { weight: 8, reserveMicros: imageReserveMicros, maxAttempts: 1, deadlineMs: 120000,
      pricingVersion: pricing.pricingVersion, pricingExpiresAt: pricing.expiresAt, backendLimits: {}, image: true,
      imageBoundMicros: imageReserveMicros };
  }
  if (!parsedRequest || typeof parsedRequest !== 'object') throw unavailable();
  const backend = getBackendName();
  let weight;
  let deadlineMs;
  const backendLimits = {};
  let estimateMicros = 0;
  function include(name, attempts, maxOutputTokens, maxInputBytes) {
    if (!knownRate(name)) throw unavailable();
    const existing = backendLimits[name];
    backendLimits[name] = { maxAttempts: (existing?.maxAttempts || 0) + attempts, maxOutputTokens,
      maxInputBytes: Math.max(existing?.maxInputBytes || 0, maxInputBytes), ...rates(name) };
  }
  const bound = (name, inputBytes, maxOutputTokens) => {
    const micros = callBoundMicros({ inputBytes, maxOutputTokens, ...rates(name) });
    if (micros === null) throw unavailable();
    return micros;
  };
  if (path === '/phrasebook') {
    const count = parsedRequest.checklist?.length;
    if (!Number.isInteger(count) || count < 1 || count > PHRASEBOOK_MAX_TOPICS) throw unavailable();
    weight = 10 * count;
    deadlineMs = 245000;
    const generationBackendName = getPhrasebookGenerationBackendName();
    const [generation, translation] = topicWorkLimits({ backendName: backend, generationBackendName,
      generationFallbackBackendName: getPhrasebookGenerationFallbackBackendName(generationBackendName) });
    const schema = buildGenerationResponseJsonSchema();
    const generationBytes = generationTasks(parsedRequest)
      .map(task => measured(() => buildPhrasebookGenerationPrompt(task), schema));
    const { seed, language, ability, answers } = parsedRequest;
    const translationBytes = measured(() => buildPhrasebookTranslationPrompt({ seed, language, ability, answers, topic: {} }), {})
      + TRANSLATION_SOURCE_BYTES;
    for (const [name, calls] of Object.entries(generation.calls)) {
      include(name, calls * count, PHRASEBOOK_GENERATION_MAX_TOKENS, Math.max(...generationBytes));
    }
    for (const [name, calls] of Object.entries(translation.calls)) {
      include(name, calls * count, PHRASEBOOK_TRANSLATION_MAX_TOKENS, translationBytes);
    }
    for (const inputBytes of generationBytes) {
      estimateMicros += stageMicros(generation, name => bound(name, inputBytes, PHRASEBOOK_GENERATION_MAX_TOKENS));
      // A translation call can measure up to its backend's enforced limit.
      estimateMicros += stageMicros(translation,
        name => bound(name, backendLimits[name].maxInputBytes, PHRASEBOOK_TRANSLATION_MAX_TOKENS));
    }
  } else {
    const routes = { '/context': [10, CONTEXT_MAX_TOKENS, CONTEXT_TIMEOUT_MS, () => buildContextPrompt(parsedRequest)],
      '/topics': [3, TOPICS_MAX_TOKENS, TOPICS_TIMEOUT_MS, () => buildTopicsPrompt(parsedRequest)],
      '/phrasebook-title': [2, PHRASEBOOK_TITLE_MAX_TOKENS, PHRASEBOOK_TITLE_TIMEOUT_MS, () => buildPhrasebookTitlePrompt(parsedRequest)],
      '/phrase-breakdown': [5, PHRASE_BREAKDOWN_MAX_TOKENS, PHRASE_BREAKDOWN_TIMEOUT_MS, () => buildPhraseBreakdownPrompt(parsedRequest)] };
    const route = routes[path];
    if (!route) throw unavailable();
    weight = route[0];
    deadlineMs = Math.min(245000, LLM_REGISTRY[backend].timeoutMs || route[2]);
    const inputBytes = measured(route[3]);
    include(backend, 1, route[1], inputBytes);
    estimateMicros = bound(backend, inputBytes, route[1]);
  }
  const maxAttempts = Object.values(backendLimits).reduce((sum, limit) => sum + limit.maxAttempts, 0);
  const reserveMicros = Math.ceil(estimateMicros * 1.25);
  if (!Number.isSafeInteger(reserveMicros) || reserveMicros <= 0) throw unavailable();
  // pricingExpiresAt feeds the pricing-expiry warning in the accepted ledger log (src/protection/ledger.js).
  return { weight, reserveMicros, maxAttempts, deadlineMs, pricingVersion: pricing.pricingVersion,
    pricingExpiresAt: pricing.expiresAt, backendLimits };
}

module.exports = { parseRouteInput, buildWorkPlan, getPricingStatus, TRANSLATION_SOURCE_BYTES, ENGLISH_BYTES_PER_TOKEN };
