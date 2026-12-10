'use strict';

const {
  PARTS_OF_SPEECH,
  PHRASEBOOK_COUNT_LIMITS,
  validatePhrasebookResponse,
} = require('../schema');
const { computeCostUsd } = require('../pricing');
const {
  getBackendName,
  getPhrasebookGenerationBackendName,
  getPhrasebookGenerationFallbackBackendName,
} = require('../llm-config');
const log = require('../log');
const { isUnbilledRejection } = require('../protection/work');
const {
  parsePhrasebookRequest,
  readGenerationReply,
  unusableSections,
  combineGenerationAttempts,
  validateTranslationResponse,
  ConversationLineError,
  assemblePhrasebook,
  flattenTopic,
  translationKeys,
} = require('./parse');
const {
  buildPhrasebookGenerationPrompt,
  buildPhrasebookTranslationPrompt,
} = require('./prompt');

const PHRASEBOOK_GENERATION_MAX_TOKENS = 6000;
const PHRASEBOOK_TRANSLATION_MAX_TOKENS = 6000;
const PHRASEBOOK_CALL_TIMEOUT_MS = 15000;

const PHRASEBOOK_DEADLINE_MS = 245000;
const GENERATION_VALIDATION_RETRIES = 1;
const TRANSLATION_VALIDATION_RETRIES = 1;
// Provider calls one topic may make in one stage, whatever the reason: a 429 retry, the generation
// fallback and a bad-reply retry all draw on it. `topicWorkLimits` gives admission the resulting bounds.
const TOPIC_STAGE_MAX_CALLS = 3;
const RATE_LIMIT_RETRY_DELAYS_MS = Object.freeze([2000, 4000]);
const PROVIDER_BUSY_RETRY_AFTER_SECONDS = 30;

class PhrasebookTimeoutError extends Error {}
class PhrasebookCancelledError extends Error {}
class PhrasebookValidationError extends Error {}

function reasonForAbort(signal, fallbackMessage) {
  if (signal?.reason instanceof Error) return signal.reason;
  return new PhrasebookCancelledError(fallbackMessage);
}

function linkAbortSignal(source, controller) {
  if (!source) return () => {};
  const forward = () => {
    if (!controller.signal.aborted) {
      controller.abort(reasonForAbort(source, 'Phrasebook request cancelled'));
    }
  };
  if (source.aborted) {
    forward();
    return () => {};
  }
  source.addEventListener('abort', forward, { once: true });
  return () => source.removeEventListener('abort', forward);
}

function abortRace(signal) {
  let listener;
  const promise = new Promise((resolve, reject) => {
    listener = () => reject(reasonForAbort(signal, 'LLM request cancelled'));
    if (signal.aborted) listener();
    else signal.addEventListener('abort', listener, { once: true });
  });
  return {
    promise,
    dispose() {
      if (listener) signal.removeEventListener('abort', listener);
    },
  };
}

async function sleepWithAbort(delayMs, signal) {
  if (signal.aborted) throw reasonForAbort(signal, 'LLM request cancelled');
  const aborted = abortRace(signal);
  let timer;
  try {
    await Promise.race([
      new Promise((resolve) => { timer = setTimeout(resolve, delayMs); }),
      aborted.promise,
    ]);
  } finally {
    clearTimeout(timer);
    aborted.dispose();
  }
}

function isRateLimitError(error) {
  let current = error;
  const seen = new Set();
  while (current && !seen.has(current)) {
    seen.add(current);
    const status = current.status ?? current.statusCode ?? current.response?.status;
    if (Number(status) === 429 || Number(current.code) === 429) return true;
    current = current.cause;
  }
  return false;
}

function createUsageAccumulator() {
  const models = new Set();
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  let unknownCost = false;
  return {
    add(reply) {
      if (typeof reply?.model === 'string' && reply.model) models.add(reply.model);
      const input = reply?.usage?.inputTokens;
      const output = reply?.usage?.outputTokens;
      if (Number.isSafeInteger(input) && input >= 0) inputTokens += input;
      if (Number.isSafeInteger(output) && output >= 0) outputTokens += output;
      const reported = reply?.costUsd ?? reply?.usage?.costUsd;
      const cost = Number.isFinite(reported) && reported >= 0 ? reported
        : Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0
          ? computeCostUsd(reply?.model, { inputTokens: input, outputTokens: output }) : null;
      if (cost === null) unknownCost = true;
      else costUsd += cost;
    },
    unknown() { unknownCost = true; },
    report(fallbackModels, durationMs) {
      return {
        model: [...(models.size ? models : new Set(fallbackModels))].sort().join(' + '),
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        costUsd: unknownCost ? null : costUsd,
        durationMs: Math.max(0, Math.round(durationMs)),
      };
    },
  };
}

/** One provider call under its own timeout. The caller owns every retry. */
async function callLlm({
  handler,
  prompt,
  maxOutputTokens,
  responseJsonSchema,
  reasoning,
  timeoutMs,
  signal,
  usageAccumulator,
  route,
  backendName,
  topicIndex,
  callNumber,
}) {
  if (signal.aborted) throw reasonForAbort(signal, 'LLM request cancelled');
  const callController = new AbortController();
  const unlink = linkAbortSignal(signal, callController);
  const timeout = setTimeout(() => {
    callController.abort(new PhrasebookTimeoutError(`LLM request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  const aborted = abortRace(callController.signal);
  const startedAt = performance.now();

  // One event per provider call: the source for per-topic latency and provider reports.
  const logCall = (outcome, reply, error) => {
    const durationMs = Math.round(performance.now() - startedAt);
    const outputTokens = reply?.usage?.outputTokens;
    (outcome === 'ok' ? log.info : log.warn)({
      event: 'llm_call',
      route,
      llm: backendName,
      ...(topicIndex === undefined ? {} : { topicIndex }),
      attempt: callNumber,
      outcome,
      durationMs,
      ...(reply?.model ? { model: reply.model } : {}),
      ...(reply?.provider ? { provider: reply.provider } : {}),
      ...(Number.isFinite(outputTokens) ? {
        outputTokens,
        outputTokensPerSecond: durationMs > 0 ? Math.round(outputTokens * 1000 / durationMs) : null,
      } : {}),
      ...(error ? log.errorFields(error) : {}),
    }, error ? { raw: reply?.text, error } : undefined);
  };

  try {
    const reply = await Promise.race([
      Promise.resolve().then(() => handler(prompt, {
        maxOutputTokens,
        ...(responseJsonSchema ? { responseJsonSchema } : {}),
        ...(reasoning ? { reasoning } : {}),
        signal: callController.signal,
      })),
      aborted.promise,
    ]);
    usageAccumulator.add(reply);
    logCall('ok', reply);
    return reply;
  } catch (error) {
    if (!isUnbilledRejection(error.status, error.reply?.usage, error.code)) {
      if (error.reply) usageAccumulator.add(error.reply);
      else usageAccumulator.unknown();
    }
    const outcome = callController.signal.aborted
      ? (callController.signal.reason instanceof PhrasebookTimeoutError ? 'timeout' : 'cancelled')
      : (isRateLimitError(error) ? 'rate_limited' : (error.incomplete ? 'incomplete' : 'error'));
    logCall(outcome, error.reply, error);
    if (callController.signal.aborted) throw reasonForAbort(callController.signal, 'LLM request cancelled');
    throw error;
  } finally {
    aborted.dispose();
    clearTimeout(timeout);
    unlink();
  }
}

/** Provider calls and 429 waits one topic has spent in one stage. */
const createCallBudget = () => ({ calls: 0, waits: 0 });

/**
 * Makes provider calls for one topic until one returns or fails. A 429 waits out the next delay (jittered,
 * so parallel topics do not retry in step) and calls again while the topic's budget and `retryDelaysMs`
 * last; the wait is outside the per-call timeout. The caller checks the budget has a call left.
 */
async function callWithinBudget({ budget, retryDelaysMs, diagnostics, ...call }) {
  for (;;) {
    budget.calls++;
    try {
      return await callLlm({ ...call, callNumber: budget.calls });
    } catch (error) {
      if (!isRateLimitError(error) || budget.calls >= TOPIC_STAGE_MAX_CALLS || budget.waits >= retryDelaysMs.length) throw error;
      diagnostics.failureLevel = Math.max(diagnostics.failureLevel, 1);
      const delayMs = Math.round(retryDelaysMs[budget.waits++] * (0.75 + Math.random() * 0.5));
      log.warn({
        event: 'llm_rate_limit_retry',
        failureLevel: 1,
        route: call.route,
        llm: call.backendName,
        attempt: budget.calls,
        delayMs,
      });
      await sleepWithAbort(delayMs, call.signal);
    }
  }
}

/**
 * What one topic can ask of admission in each stage. `calls` is the most provider calls on each backend,
 * as `generateTopic` and `translateTopic` enforce them. `billableCalls` is how many of those can be
 * charged: a 429 is not billed and any other failure ends the topic, so only a reply that fails
 * validation is followed by another paid call. `buildWorkPlan` in `api/src/protection/policy.js`
 * admits the calls and reserves for the billable ones.
 */
function topicWorkLimits({ backendName, generationBackendName, generationFallbackBackendName }) {
  const generationAttempts = Math.min(GENERATION_VALIDATION_RETRIES + 1, TOPIC_STAGE_MAX_CALLS);
  const generationCalls = generationFallbackBackendName ? {
    // The primary is called once per attempt, and each fallback call follows a rate-limited primary call.
    [generationBackendName]: generationAttempts,
    [generationFallbackBackendName]: Math.min(generationAttempts, Math.floor(TOPIC_STAGE_MAX_CALLS / 2)),
  } : { [generationBackendName]: TOPIC_STAGE_MAX_CALLS };
  return [
    { calls: generationCalls, billableCalls: generationAttempts },
    { calls: { [backendName]: TOPIC_STAGE_MAX_CALLS },
      billableCalls: Math.min(TRANSLATION_VALIDATION_RETRIES + 1, TOPIC_STAGE_MAX_CALLS) },
  ];
}

/**
 * One model request per checklist entry, in request order. Each names the
 * phrasebook's other topics so the model leaves their material to them.
 */
function generationTasks({ seed, language, ability, answers, checklist }) {
  return checklist.map((topic, index) => ({
    seed,
    language,
    ability,
    answers,
    topic,
    otherTopics: checklist.filter((_, other) => other !== index),
  }));
}

/**
 * Strict structured-output schema for one English generation call (one untitled topic; code owns the
 * title). Providers enforce its shape and the list sizes the prompt asks for. The parser stays the safety
 * net for a provider that does not: it keeps overruns and flags them (PHRASEBOOK_COUNT_LIMITS), and it
 * owns speaker order, which a schema cannot express.
 */
function buildGenerationResponseJsonSchema() {
  const text = { type: 'string' };
  const speaker = { type: 'string', enum: ['you', 'partner'] };
  const object = (properties, required = Object.keys(properties)) => ({
    type: 'object', additionalProperties: false, required, properties,
  });
  return object({
    thingsToSay: { type: 'array', minItems: 1, maxItems: PHRASEBOOK_COUNT_LIMITS.thingsToSay, items: text },
    likelyExchanges: {
      type: 'array',
      minItems: 1,
      maxItems: PHRASEBOOK_COUNT_LIMITS.likelyExchanges,
      items: object({
        title: text,
        turns: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: object({
            speaker,
            say: text,
            or: { type: 'array', minItems: 1, maxItems: 1, items: text },
          }, ['speaker', 'say']),
        },
      }),
    },
    // Three families of six is the Words size the prompt asks for.
    words: {
      type: 'array',
      maxItems: 3,
      items: object({ title: text, items: { type: 'array', minItems: 2, maxItems: 6, items: text } }),
    },
    exampleConversation: { type: 'array', minItems: 2, maxItems: 10, items: object({ speaker, text }) },
  });
}

/**
 * Generates one topic. A reply that cannot be read at all, or leaves a section unusable, earns one more
 * full-topic attempt while the topic's call budget lasts; each section then comes from the earliest attempt
 * that could use it. A section no attempt could use leaves the topic without it (`section-missing`) rather
 * than failing the request. `fallback`, when configured, takes over an attempt with a single call as soon as
 * the primary backend reports a rate limit, with no backoff on either backend; the next attempt starts at
 * the primary again.
 */
async function generateTopic({
  task,
  topicIndex,
  handler,
  backendName,
  callTimeoutMs,
  fallback,
  signal,
  usageAccumulator,
  retryDelaysMs,
  diagnostics,
}) {
  const prompt = buildPhrasebookGenerationPrompt(task);
  const responseJsonSchema = buildGenerationResponseJsonSchema();
  const budget = createCallBudget();
  const call = (target, delays) => callWithinBudget({
    budget,
    handler: target.handler,
    prompt,
    maxOutputTokens: PHRASEBOOK_GENERATION_MAX_TOKENS,
    responseJsonSchema,
    reasoning: 'minimal',
    timeoutMs: target.callTimeoutMs,
    signal,
    usageAccumulator,
    route: 'phrasebook:generate',
    backendName: target.backendName,
    topicIndex,
    retryDelaysMs: delays,
    diagnostics,
  });
  const primary = { handler, backendName, callTimeoutMs };
  const attempts = [];
  let lastError;
  for (let attempt = 0; attempt <= GENERATION_VALIDATION_RETRIES && budget.calls < TOPIC_STAGE_MAX_CALLS; attempt++) {
    let llm = backendName;
    let reply;
    let problem;
    let attemptError;
    let unusable = [];
    try {
      try {
        reply = await call(primary, fallback ? [] : retryDelaysMs);
      } catch (error) {
        if (!fallback || !isRateLimitError(error) || budget.calls >= TOPIC_STAGE_MAX_CALLS) throw error;
        llm = fallback.backendName;
        diagnostics.failureLevel = Math.max(diagnostics.failureLevel, 1);
        log.warn({ event: 'phrasebook_generation_fallback', failureLevel: 1, from: backendName, to: llm, reason: 'rate_limit', topicIndex });
        reply = await call(fallback, []);
      }
      attempts.push(readGenerationReply(reply.text, task.topic));
      unusable = unusableSections(attempts);
      if (unusable.length === 0) break;
      problem = { errorKind: 'unusable_sections' };
    } catch (error) {
      // A completed but unusable reply (for example cut off at max_tokens) spends the retry like invalid content.
      if (reply === undefined && !error.incomplete) throw error;
      lastError = error;
      attemptError = error;
      problem = log.errorFields(error, 'schema');
    }
    const retrying = attempt < GENERATION_VALIDATION_RETRIES && budget.calls < TOPIC_STAGE_MAX_CALLS;
    diagnostics.failureLevel = Math.max(diagnostics.failureLevel, 1);
    log.error({
      event: 'validation_error',
      failureLevel: retrying || attempts.length > 0 ? 1 : 2,
      route: 'phrasebook:generate',
      llm,
      topicIndex,
      attempt: attempt + 1,
      ...problem,
      ...(unusable.length > 0 ? { sections: unusable } : {}),
      ...(reply === undefined ? {} : { rawBytes: log.byteLength(reply.text) }),
    }, { raw: reply?.text, error: attemptError });
    if (retrying) {
      log.warn({ event: 'phrasebook_generation_retry', failureLevel: 1, llm, topicIndex, attempt: attempt + 1, errorKind: problem.errorKind });
    }
  }
  if (attempts.length === 0) throw new PhrasebookValidationError('Invalid response from LLM', { cause: lastError });
  const generated = combineGenerationAttempts(attempts);
  const { thingsToSay, likelyExchanges, exampleConversation } = generated.topic;
  if (thingsToSay.length + likelyExchanges.length + exampleConversation.length === 0) {
    throw new PhrasebookValidationError('Invalid response from LLM: no usable phrases');
  }
  return generated;
}

async function generateTopics(args) {
  const controller = new AbortController();
  const unlink = linkAbortSignal(args.signal, controller);
  const tasks = generationTasks(args.parsedRequest);
  const topics = new Array(tasks.length);
  const flags = new Array(topics.length);
  let nextIndex = 0;
  const worker = async () => {
    try {
      while (nextIndex < topics.length) {
        if (controller.signal.aborted) throw reasonForAbort(controller.signal, 'Generation cancelled');
        const index = nextIndex++;
        const generated = await generateTopic({ ...args, task: tasks[index], topicIndex: index, signal: controller.signal });
        topics[index] = generated.topic;
        flags[index] = generated.flags;
      }
    } catch (error) {
      if (!controller.signal.aborted) controller.abort(error);
      throw error;
    }
  };
  try {
    const settled = await Promise.allSettled(Array.from({ length: Math.min(4, topics.length) }, worker));
    const failure = settled.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    return { topics, flags };
  } finally {
    unlink();
  }
}

/**
 * Native JSON schema for one translation call. Array counts are pinned to the
 * generated English source so providers cannot omit or add translated items.
 */
function buildTranslationResponseJsonSchema(topic, language) {
  const keys = translationKeys(topic);
  const text = { type: 'string', minLength: 1, maxLength: 2000 };
  const object = (properties, required) => ({ type: 'object', additionalProperties: false, required, properties });
  const romanization = language === 'ja' ? { romanization: text } : {};
  // Each translation carries its English entry's key, so it is matched by key rather than position (owner decision
  // 2026-12-04). Phrases are compact "key|text" strings (ja: "key|text|romanization"): objects per line cost about
  // twice the output tokens, and a schema with one property per key is too complex for Vertex on large Japanese
  // topics. The schema size stays fixed whatever the topic size; code checks keys and completeness.
  const properties = {
    phrases: { type: 'array', items: { type: 'string', minLength: 3, maxLength: 4200 } },
    words: { type: 'array', items: object({
      key: { type: 'string', enum: keys.words.length ? keys.words : ['w0.0'] },
      target: text,
      ...romanization,
      partOfSpeech: { type: 'string', enum: [...PARTS_OF_SPEECH] },
      senseKey: { type: 'string', minLength: 1, maxLength: 120, pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
      source: object({
        phraseKey: { type: 'string', enum: keys.phrases },
        surface: text,
        occurrence: { type: 'integer', minimum: 0 },
      }, ['phraseKey', 'surface', 'occurrence']),
    }, ['key', 'target', ...Object.keys(romanization), 'partOfSpeech', 'senseKey']) },
  };
  return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
}

async function translateTopic({
  parsedRequest,
  topic,
  topicIndex,
  handler,
  backendName,
  callTimeoutMs,
  signal,
  usageAccumulator,
  retryDelaysMs,
  diagnostics,
}) {
  const prompt = buildPhrasebookTranslationPrompt({
    seed: parsedRequest.seed,
    language: parsedRequest.language,
    ability: parsedRequest.ability,
    answers: parsedRequest.answers,
    topic,
  });
  const responseJsonSchema = buildTranslationResponseJsonSchema(
    topic,
    parsedRequest.language,
  );

  const budget = createCallBudget();
  for (let attempt = 0; ; attempt++) {
    let reply;
    try {
      reply = await callWithinBudget({
        budget,
        handler,
        prompt,
        maxOutputTokens: PHRASEBOOK_TRANSLATION_MAX_TOKENS,
        responseJsonSchema,
        timeoutMs: callTimeoutMs,
        signal,
        usageAccumulator,
        route: 'phrasebook:translate',
        backendName,
        topicIndex,
        retryDelaysMs,
        diagnostics,
      });
      const translated = validateTranslationResponse(reply.text, topic, parsedRequest.language);
      diagnostics.failureLevel = Math.max(diagnostics.failureLevel, translated.failureLevel);
      return translated;
    } catch (error) {
      if (!reply && !error.incomplete) throw error;
      const retrying = attempt < TRANSLATION_VALIDATION_RETRIES && budget.calls < TOPIC_STAGE_MAX_CALLS;
      log.error({
        event: 'validation_error',
        failureLevel: retrying ? 1 : 2,
        route: 'phrasebook:translate',
        llm: backendName,
        topicIndex,
        attempt: attempt + 1,
        ...log.errorFields(error, 'schema'),
        ...(error instanceof ConversationLineError ? error.position : {}),
        rawBytes: log.byteLength(reply?.text),
      }, { raw: reply?.text, error });
      if (!retrying) {
        throw new PhrasebookValidationError('Invalid response from LLM', { cause: error });
      }
      diagnostics.failureLevel = 1;
      log.warn({
        event: 'phrasebook_translation_retry',
        failureLevel: 1,
        llm: backendName,
        topicIndex,
        attempt: attempt + 1,
        errorKind: log.errorFields(error, 'schema').errorKind,
      });
    }
  }
}

async function translateTopics(args) {
  const fanoutController = new AbortController();
  const unlink = linkAbortSignal(args.signal, fanoutController);
  const jobs = args.topics.map((topic, topicIndex) => (
    translateTopic({
      ...args,
      topic,
      topicIndex,
      signal: fanoutController.signal,
    }).catch((error) => {
      if (!fanoutController.signal.aborted) fanoutController.abort(error);
      throw error;
    })
  ));

  try {
    const settled = await Promise.allSettled(jobs);
    const failure = settled.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
    return settled.map((result) => result.value);
  } finally {
    unlink();
  }
}

/**
 * Pure pipeline core: generate English topics, fan out translations,
 * and assemble cards (docs/card-schema.md) by index.
 */
async function performPhrasebook(
  parsedRequest,
  registry,
  {
    timeoutMs = PHRASEBOOK_CALL_TIMEOUT_MS,
    deadlineMs = PHRASEBOOK_DEADLINE_MS,
    backendName = getBackendName(),
    generationBackendName = getPhrasebookGenerationBackendName(),
    generationFallbackBackendName = getPhrasebookGenerationFallbackBackendName(generationBackendName),
    signal,
    retryDelaysMs = RATE_LIMIT_RETRY_DELAYS_MS,
  } = {},
) {
  const handler = registry[backendName];
  if (!handler) {
    throw new Error(`Configured LLM backend is not registered: ${backendName}`);
  }
  const generationHandler = registry[generationBackendName];
  if (!generationHandler) {
    throw new Error(`Configured generation backend is not registered: ${generationBackendName}`);
  }
  const fallbackHandler = generationFallbackBackendName ? registry[generationFallbackBackendName] : null;
  if (generationFallbackBackendName && !fallbackHandler) {
    throw new Error(`Configured generation fallback backend is not registered: ${generationFallbackBackendName}`);
  }
  const callTimeoutMs = handler.timeoutMs || timeoutMs;
  const pipelineController = new AbortController();
  const unlink = linkAbortSignal(signal, pipelineController);
  const deadline = setTimeout(() => {
    if (!pipelineController.signal.aborted) {
      pipelineController.abort(new PhrasebookTimeoutError(`Phrasebook request timed out after ${deadlineMs}ms`));
    }
  }, deadlineMs);
  const usageAccumulator = createUsageAccumulator();
  const startedAt = performance.now();
  const diagnostics = { failureLevel: 0 };

  try {
    const generated = await generateTopics({
      parsedRequest,
      handler: generationHandler,
      backendName: generationBackendName,
      callTimeoutMs: generationHandler.timeoutMs || timeoutMs,
      fallback: fallbackHandler ? {
        handler: fallbackHandler,
        backendName: generationFallbackBackendName,
        callTimeoutMs: fallbackHandler.timeoutMs || timeoutMs,
      } : null,
      signal: pipelineController.signal,
      usageAccumulator,
      retryDelaysMs,
      diagnostics,
    });
    const translations = await translateTopics({
      parsedRequest,
      topics: generated.topics,
      handler,
      backendName,
      callTimeoutMs,
      signal: pipelineController.signal,
      usageAccumulator,
      retryDelaysMs,
      diagnostics,
    });
    // Translation can drop entries (soft checks); assembly uses each topic as the translation left it, and an
    // English word-family-merged flag follows its family or is removed with it.
    const generationFlags = generated.flags.map((flags, topicIndex) => (flags ?? []).flatMap((flag) => {
      if (flag.code !== 'word-family-merged') return [flag];
      const familyIndex = translations[topicIndex].familyMap?.get(flag.familyIndex);
      return familyIndex === undefined ? [] : [{ ...flag, familyIndex }];
    }));
    let response;
    let usage;
    let validatedResponse;
    try {
      response = assemblePhrasebook({
        seed: parsedRequest.seed,
        language: parsedRequest.language,
        topics: translations.map((translation, topicIndex) => translation.topic ?? generated.topics[topicIndex]),
        generationFlags,
        translations,
      });

      const elapsedMs = performance.now() - startedAt;
      usage = usageAccumulator.report([generationBackendName, backendName], elapsedMs);
      validatedResponse = validatePhrasebookResponse({ ...response, usage });
    } catch (error) {
      log.error({ event: 'validation_error', failureLevel: 2, route: 'phrasebook:assemble', llm: backendName, ...log.errorFields(error, 'schema') });
      throw new PhrasebookValidationError('Invalid response from LLM', { cause: error });
    }
    if (validatedResponse.flags.length > 0) diagnostics.failureLevel = 1;
    // One event per response flag (overruns, repairs, missing sections, unresolved word sources).
    for (const flag of validatedResponse.flags) log.warn({ event: 'phrasebook_flag', failureLevel: 1, ...flag });
    const cardCount = validatedResponse.groups.reduce(
      (count, group) => count + group.thingsToSay.length + group.exampleConversation.length
        + group.likelyExchanges.reduce((sum, exchange) => sum + exchange.lines.reduce((turns, line) => turns + line.responses.length, 0), 0)
        + group.words.reduce((sum, family) => sum + family.items.length, 0),
      0,
    );
    log.info({
      event: 'phrasebook_ok',
      failureLevel: diagnostics.failureLevel,
      llm: backendName,
      language: parsedRequest.language,
      groups: response.groups.length,
      cards: cardCount,
      seedLength: parsedRequest.seed.length,
    });
    log.info({ event: 'usage', route: 'phrasebook', llm: backendName, ...usage, failureLevel: diagnostics.failureLevel });
    return validatedResponse;
  } catch (error) {
    const elapsedMs = performance.now() - startedAt;
    const usage = usageAccumulator.report([generationBackendName, backendName], elapsedMs);
    log.info({ event: 'usage', route: 'phrasebook:failed', llm: backendName, ...usage, failureLevel: 2 });

    if (error instanceof PhrasebookValidationError) {
      error.status = 502;
      throw error;
    }
    if (error instanceof PhrasebookTimeoutError || error instanceof PhrasebookCancelledError) {
      log.error({ event: 'llm_timeout', route: 'phrasebook', llm: backendName, ...log.errorFields(error, error instanceof PhrasebookTimeoutError ? 'timeout' : 'cancelled'), failureLevel: 2 });
    } else {
      log.error({ event: 'llm_error', route: 'phrasebook', llm: backendName, ...log.errorFields(error, isRateLimitError(error) ? 'rate_limited' : 'provider_error'), failureLevel: 2 });
    }
    // Every provider that could take the call refused it: tell the client when to try again.
    const rateLimited = isRateLimitError(error);
    const wrapped = new Error(rateLimited ? 'Generation providers are busy' : 'LLM request failed', { cause: error });
    wrapped.status = 502;
    if (rateLimited) {
      Object.assign(wrapped, { status: 503, code: 'PROVIDER_BUSY', retryAfterSeconds: PROVIDER_BUSY_RETRY_AFTER_SECONDS });
    }
    throw wrapped;
  } finally {
    clearTimeout(deadline);
    unlink();
    if (!pipelineController.signal.aborted) {
      pipelineController.abort(new PhrasebookCancelledError('Phrasebook request complete'));
    }
  }
}

/**
 * Express/Cloud Functions handler for POST /phrasebook.
 */
async function handlePhrasebook(req, res, registry, opts = {}) {
  const parsed = parsePhrasebookRequest(req.body || {});
  if (parsed.error) {
    log.warn({ event: 'request_invalid', route: 'phrasebook', failureLevel: 2 });
    return res.status(400).json({
      error: parsed.error,
      ...(parsed.supported ? { supported: parsed.supported } : {}),
    });
  }

  const requestController = new AbortController();
  const onRequestAborted = () => {
    if (!requestController.signal.aborted) {
      requestController.abort(new PhrasebookCancelledError('Client disconnected'));
    }
  };
  if (typeof req.once === 'function') req.once('aborted', onRequestAborted);
  // IncomingMessage's "aborted" does not fire when the body was already read.
  // A disconnect while generating instead closes the unfinished response.
  const onResponseClosed = () => {
    if (!res.writableEnded) onRequestAborted();
  };
  if (typeof res.once === 'function') res.once('close', onResponseClosed);
  const unlink = linkAbortSignal(opts.signal, requestController);

  try {
    const response = await performPhrasebook(parsed.value, registry, {
      ...opts,
      signal: requestController.signal,
    });
    return res.status(200).json(response);
  } catch (error) {
    log.error({ event: 'request_failed', route: 'phrasebook', failureLevel: 2, status: error.status || 500 }, { error });
    if (!error.retryAfterSeconds) return res.status(error.status || 500).json({ error: error.message });
    res.setHeader('Retry-After', String(error.retryAfterSeconds));
    return res.status(error.status).json({ error: error.message, code: error.code, retryAfterSeconds: error.retryAfterSeconds });
  } finally {
    unlink();
    if (typeof req.removeListener === 'function') req.removeListener('aborted', onRequestAborted);
    if (typeof res.removeListener === 'function') res.removeListener('close', onResponseClosed);
  }
}

module.exports = {
  handlePhrasebook,
  performPhrasebook,
  topicWorkLimits,
  generationTasks,
  buildGenerationResponseJsonSchema,
  buildTranslationResponseJsonSchema,
  isRateLimitError,
  PHRASEBOOK_GENERATION_MAX_TOKENS,
  PHRASEBOOK_TRANSLATION_MAX_TOKENS,
  PHRASEBOOK_CALL_TIMEOUT_MS,
  PHRASEBOOK_DEADLINE_MS,
  GENERATION_VALIDATION_RETRIES,
  TRANSLATION_VALIDATION_RETRIES,
  TOPIC_STAGE_MAX_CALLS,
  RATE_LIMIT_RETRY_DELAYS_MS,
  PhrasebookTimeoutError,
  PhrasebookCancelledError,
  PhrasebookValidationError,
};
