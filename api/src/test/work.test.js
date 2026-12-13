'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runWithWork, wrapRegistry, trackedFetch, recordProviderReply, recordProviderFailure } = require('../protection/work');
const { serializeInput, readBoundedJson, measureInput, MAX_INPUT_BYTES, MAX_RESPONSE_BYTES } = require('../llms/bounds');
const { callWithTimeout } = require('../llms/timeout');
const { performPhrasebookImage } = require('../phrasebook-image');
const { parseRouteInput, buildWorkPlan, getPricingStatus, TRANSLATION_SOURCE_BYTES } = require('../protection/policy');
const { PRICING, callBoundMicros, INPUT_FRAMING_TOKENS } = require('../pricing');
const { buildContextPrompt } = require('../context/prompt');
const { buildTopicsPrompt } = require('../topics/prompt');
const { buildPhrasebookGenerationPrompt, buildPhrasebookTranslationPrompt } = require('../phrasebook/prompt');
const { performPhrasebook, generationTasks, buildGenerationResponseJsonSchema } = require('../phrasebook');
const { performContext } = require('../context');
const { performTopics } = require('../topics');
const { performPhrasebookTitle } = require('../phrasebook-title');
const { performPhraseBreakdown } = require('../phrase-breakdown');
const { REQUESTS } = require('../../scripts/staging-acceptance');

const model = 'gemini-3.5-flash-lite';
const prompt = { instructions: 'Return JSON', input: '{}' };
const reply = () => ({ model, text: '{}', usage: { inputTokens: 10, outputTokens: 5 } });
const plan = (extra = {}) => ({ maxAttempts: 1, deadlineMs: 1000,
  backendLimits: { [model]: { maxAttempts: 1, maxOutputTokens: 256 } }, ...extra });
const options = { maxOutputTokens: 256 };
const imageRequest = { stamps: Array.from({ length: 8 }, (_, i) => ({ subject: `stamp ${i}`, size: 'medium' })) };

function environment(t, values) {
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

test('policy reuses parsers, admits every call the retry policy allows, reserves for the billable ones from the actual request and requires fresh pricing', t => {
  environment(t, { PRICING_VERIFIED_AT: new Date().toISOString(), IMAGE_RESERVE_MICROS: undefined,
    LLM_BACKEND_DEFAULT: model, PHRASEBOOK_GENERATION_BACKEND: 'deepseek-v4.1-flash' });
  const parsed = parseRouteInput('/phrasebook', { seed: 'Dinner', language: 'ja', answers: {},
    checklist: Array.from({ length: 6 }, (_, index) => `Topic ${index}`) });
  assert.ok(parsed.value);
  const work = buildWorkPlan('/phrasebook', parsed.value);
  assert.equal(work.weight, 60);
  // Per topic: two DeepSeek generation calls, one Flash Lite fallback call and three Flash Lite translation calls.
  assert.equal(work.maxAttempts, 36);
  // Generation prompts are built from the request; a translation adds the enforced English allowance.
  const schema = buildGenerationResponseJsonSchema();
  const generation = generationTasks(parsed.value).map(task => measureInput(buildPhrasebookGenerationPrompt(task), schema));
  const { seed, language, ability, answers } = parsed.value;
  const translation = measureInput(buildPhrasebookTranslationPrompt({ seed, language, ability, answers, topic: {} }), {}) + TRANSLATION_SOURCE_BYTES;
  assert.equal(TRANSLATION_SOURCE_BYTES, 6000 * 8);
  assert.deepEqual(work.backendLimits, {
    'deepseek-v4.1-flash': { maxAttempts: 12, maxOutputTokens: 6000, maxInputBytes: Math.max(...generation), inputPer1M: 0.25, outputPer1M: 0.9 },
    [model]: { maxAttempts: 24, maxOutputTokens: 6000, maxInputBytes: translation, inputPer1M: 0.3, outputPer1M: 2.5 } });
  assert.equal(work.deadlineMs, 245000);
  // Per topic at most two calls per stage are billed: one on each generation model, two translations.
  const bound = (id, inputBytes) => callBoundMicros({ inputBytes, maxOutputTokens: 6000, ...PRICING[id] });
  const sum = list => list.reduce((total, value) => total + value, 0);
  const deepSeek = 'deepseek/deepseek-v4.1-flash';
  assert.equal(work.reserveMicros, Math.ceil(1.25 * sum(generation.map(bytes => bound(model, bytes) + bound(deepSeek, bytes) + 2 * bound(model, translation)))));
  // Far below the old bound, which priced every call at 131,072 input tokens.
  assert.ok(work.reserveMicros < 800_000, String(work.reserveMicros));
  // A translation backend that is not the fallback still admits the fallback's calls.
  process.env.LLM_BACKEND_DEFAULT = 'g-flash';
  const alternate = buildWorkPlan('/phrasebook', parsed.value);
  assert.deepEqual(Object.fromEntries(Object.entries(alternate.backendLimits)
    .map(([name, limit]) => [name, [limit.maxAttempts, limit.maxInputBytes]])),
  { 'deepseek-v4.1-flash': [12, Math.max(...generation)], [model]: [6, Math.max(...generation)], 'g-flash': [18, translation] });
  assert.equal(alternate.reserveMicros, Math.ceil(1.25 * sum(generation.map(bytes => bound(model, bytes) + bound(deepSeek, bytes) + 2 * bound('gemini-3.8-flash', translation)))));
  process.env.LLM_BACKEND_DEFAULT = model;
  assert.ok(parseRouteInput('/phrasebook-image', {}).error);
  assert.throws(() => buildWorkPlan('/phrasebook-image', imageRequest), { code: 'ADMISSION_UNAVAILABLE' });
  assert.equal(buildWorkPlan('/phrasebook-image', imageRequest, { imageReserveMicros: 42500 }).imageBoundMicros, 42500);
  // Every plan carries the pricing expiry, which the accepted ledger log turns into days left.
  const { expiresAt } = getPricingStatus();
  assert.ok(Number.isFinite(expiresAt));
  assert.equal(buildWorkPlan('/phrasebook-image', imageRequest, { imageReserveMicros: 42500 }).pricingExpiresAt, expiresAt);
  assert.equal(work.pricingExpiresAt, expiresAt);
  const context = buildWorkPlan('/context', { seed: 'Dinner', language: 'ja' });
  assert.equal(context.weight, 10);
  const contextBytes = measureInput(buildContextPrompt({ seed: 'Dinner', language: 'ja' }));
  assert.equal(context.backendLimits[model].maxInputBytes, contextBytes);
  assert.equal(context.reserveMicros, Math.ceil(1.25 * callBoundMicros({ inputBytes: contextBytes, maxOutputTokens: 2000, ...PRICING[model] })));
  const topicsInput = { seed: 'Dinner', language: 'ja', ability: 'basics', answers: { Who: 'Friends' }, draftTopics: [{ label: 'Order food', checked: true }] };
  const topics = buildWorkPlan('/topics', topicsInput);
  assert.equal(topics.weight, 3);
  const topicsBytes = measureInput(buildTopicsPrompt(topicsInput));
  assert.equal(topics.backendLimits[model].maxInputBytes, topicsBytes);
  assert.equal(topics.reserveMicros, Math.ceil(1.25 * callBoundMicros({ inputBytes: topicsBytes, maxOutputTokens: 600, ...PRICING[model] })));
  assert.equal(buildWorkPlan('/phrasebook-title', { seed: 'Dinner' }).weight, 2);
  assert.equal(buildWorkPlan('/phrase-breakdown', parseRouteInput('/phrase-breakdown', REQUESTS['/phrase-breakdown']).value).weight, 5);
  assert.throws(() => buildWorkPlan('/phrase-breakdown', {}), { code: 'ADMISSION_UNAVAILABLE' });
  assert.equal(getPricingStatus({ now: Date.now() + 31 * 86400000 }).valid, false);
  process.env.PRICING_VERIFIED_AT = 'invalid';
  assert.throws(() => buildWorkPlan('/context', {}), { code: 'ADMISSION_UNAVAILABLE' });
});

test('work preserves metadata, enforces attempts/output caps and accounts failed paid replies', async () => {
  let calls = 0;
  const provider = async () => { calls++; recordProviderReply(reply()); throw new Error('Invalid paid content'); };
  provider.timeoutMs = 100;
  provider.maxOutputTokens = 256;
  const registry = wrapRegistry({ [model]: provider });
  assert.equal(registry[model].timeoutMs, 100);
  assert.equal(registry[model].maxOutputTokens, 256);
  await runWithWork(plan(), async record => {
    await assert.rejects(registry[model](prompt, { maxOutputTokens: 257 }), /output budget/);
    assert.equal(calls, 0);
    await assert.rejects(registry[model](prompt, options), /Invalid paid content/);
    await assert.rejects(registry[model](prompt, options), /attempt budget/);
    const snapshot = record.snapshot();
    assert.equal(snapshot.terminal, true);
    assert.equal(snapshot.usageComplete, true);
    assert.equal(snapshot.unresolved, false);
    assert.equal(snapshot.knownCostMicros, 16);
  });
  assert.equal(calls, 1);
});

test('missing usage retains liability but terminal replies can release capacity', async () => {
  const registry = wrapRegistry({ [model]: async () => ({ model, text: '{}', usage: { costUsd: 0.01 } }) });
  await runWithWork(plan(), async record => {
    await registry[model](prompt, options);
    assert.equal(record.snapshot().usageComplete, false);
    assert.equal(record.snapshot().terminal, true);
    assert.equal(record.snapshot().knownCostMicros, 10000);
  });
});

test('timeout races retain outstanding attempts and cancellation prevents another start', async () => {
  let finish;
  let signal;
  const registry = wrapRegistry({ [model]: async (_prompt, opts) => {
    signal = opts.signal;
    return new Promise(resolve => { finish = resolve; });
  } });
  let record;
  await runWithWork(plan(), async work => {
    record = work;
    await assert.rejects(callWithTimeout(registry[model], prompt, options, 5, Error), /timed out/);
    assert.equal(signal.aborted, true);
    assert.equal(record.snapshot().terminal, false);
    assert.equal(record.snapshot().unresolved, true);
  });
  finish(reply());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(record.snapshot().terminal, true);
  assert.equal(record.snapshot().usageComplete, true);
  const cancelled = new AbortController();
  cancelled.abort(new Error('Disconnected'));
  await runWithWork({ ...plan(), signal: cancelled.signal }, async work => {
    await assert.rejects(registry[model](prompt, options), /cancelled/);
    assert.equal(work.snapshot().items.length, 0);
  });
});

test('transport rejection is unresolved even after its local promise rejects', async () => {
  const registry = wrapRegistry({ [model]: async () => { throw new Error('Connection reset'); } });
  await runWithWork(plan(), async record => {
    await assert.rejects(registry[model](prompt, options));
    assert.equal(record.snapshot().terminal, false);
    assert.equal(record.snapshot().unresolved, true);
  });
});

test('concurrent work scopes never mix costs', async () => {
  const registry = wrapRegistry({ [model]: async (_prompt, opts) => {
    await new Promise(resolve => setImmediate(resolve));
    return { ...reply(), usage: { inputTokens: opts.maxOutputTokens, outputTokens: 0 } };
  } });
  const snapshots = await Promise.all([10, 100].map(maxOutputTokens => runWithWork(plan(), async record => {
    await registry[model](prompt, { maxOutputTokens });
    return record.snapshot();
  })));
  assert.deepEqual(snapshots.map(value => value.knownCostMicros), [3, 30]);
});

test('byte bounds reject oversized inputs before calls and bounded fetch JSON before decoding', async () => {
  assert.throws(() => serializeInput({ input: 'x'.repeat(MAX_INPUT_BYTES) }), /byte limit/);
  let calls = 0;
  const registry = wrapRegistry({ [model]: async () => { calls++; return reply(); } });
  await runWithWork(plan(), async record => {
    await assert.rejects(registry[model]({ ...prompt, input: 'x'.repeat(MAX_INPUT_BYTES) }, options), /byte limit/);
    assert.equal(calls, 0);
    assert.equal(record.snapshot().items.length, 0);
  });
  await assert.rejects(readBoundedJson(new Response('x'.repeat(MAX_RESPONSE_BYTES + 1))), /byte limit/);
  const oversized = wrapRegistry({ [model]: async () => ({ ...reply(), text: 'x'.repeat(MAX_RESPONSE_BYTES) }) });
  await runWithWork(plan(), async record => {
    await assert.rejects(oversized[model](prompt, options), /byte limit/);
    assert.equal(record.snapshot().usageComplete, true);
  });
});

test('image charge is retained before sheet validation fails', async t => {
  environment(t, { OPENROUTER_API_KEY: 'test-only' });
  const fetchImpl = trackedFetch(async () => new Response(JSON.stringify({
    usage: { cost: 0.025 }, choices: [{ message: { images: [{ image_url: { url: 'data:image/png;base64,AAAA' } }] } }],
  }), { status: 200 }));
  await runWithWork(plan({ image: true, backendLimits: {} }), async record => {
    await assert.rejects(performPhrasebookImage(imageRequest, { fetchImpl }), /illustration failed/);
    assert.equal(record.snapshot().knownCostMicros, 25000);
    assert.equal(record.snapshot().usageComplete, true);
    assert.equal(record.snapshot().terminal, true);
  });
});

test('a resumed process cannot start attempts after its absolute deadline', async () => {
  let calls = 0;
  const registry = wrapRegistry({ [model]: async () => { calls++; return reply(); } });
  await runWithWork({ ...plan(), createdAt: Date.now() - 2000 }, async record => {
    await assert.rejects(registry[model](prompt, options), /deadline exceeded/);
    assert.equal(record.snapshot().items.length, 0);
  });
  assert.equal(calls, 0);
});

test('SDK HTTP timeout and server errors retain unresolved capacity', async () => {
  for (const status of [408, 500, 502, 503, 504]) {
    const registry = wrapRegistry({ [model]: async () => {
      const error = Object.assign(new Error('Upstream failure'), { status });
      recordProviderFailure(error);
      throw error;
    } });
    await runWithWork(plan(), async record => {
      await assert.rejects(registry[model](prompt, options));
      assert.equal(record.snapshot().terminal, false, `HTTP ${status}`);
      assert.equal(record.snapshot().unresolved, true, `HTTP ${status}`);
    });
  }
});

test('a provider 429 without usage is a known zero charge, so a retried request settles', async t => {
  environment(t, { OPENROUTER_API_KEY: 'test-only' });
  let calls = 0;
  const retried = wrapRegistry({ [model]: async () => {
    if (++calls > 1) return reply();
    const error = Object.assign(new Error('Rejected'), { status: 429 });
    recordProviderFailure(error);
    throw error;
  } });
  await runWithWork(plan({ maxAttempts: 2, backendLimits: { [model]: { maxAttempts: 2, maxOutputTokens: 256 } } }), async record => {
    await assert.rejects(retried[model](prompt, options));
    assert.deepEqual(record.snapshot().items[0], { backend: model, knownCostMicros: 0, usageComplete: true, terminal: true, unresolved: false,
      inputBytes: measureInput(prompt), maxOutputTokens: 256, boundMicros: null });
    await retried[model](prompt, options);
    assert.equal(record.snapshot().usageComplete, true);
    assert.equal(record.snapshot().terminal, true);
  });

  const { callDeepSeek } = require('../llms/openrouter');
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }));
  await runWithWork(plan(), async record => {
    await assert.rejects(wrapRegistry({ [model]: callDeepSeek })[model](prompt, options));
    assert.equal(record.snapshot().usageComplete, true);
    assert.equal(record.snapshot().knownCostMicros, 0);
  });

  // A 429 that reports usage keeps the reported charge.
  const charged = wrapRegistry({ [model]: async () => {
    throw Object.assign(new Error('Rejected'), { status: 429, reply: { model, usage: { inputTokens: 1000, outputTokens: 500 } } });
  } });
  await runWithWork(plan(), async record => {
    await assert.rejects(charged[model](prompt, options));
    assert.ok(record.snapshot().knownCostMicros > 0);
  });

  const fetchImpl = trackedFetch(async () => new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }));
  await runWithWork(plan({ image: true, backendLimits: {} }), async record => {
    await assert.rejects(performPhrasebookImage(imageRequest, { fetchImpl }));
    assert.equal(record.snapshot().usageComplete, true);
    assert.equal(record.snapshot().terminal, true);
  });
});

test('OpenRouter timeout JSON and HTML errors never prove remote termination', async t => {
  environment(t, { OPENROUTER_API_KEY: 'test-only' });
  const { callDeepSeek } = require('../llms/openrouter');
  const registry = wrapRegistry({ [model]: callDeepSeek });
  for (const status of [408, 504]) {
    for (const body of [JSON.stringify({ error: { code: status } }), '<html>Gateway timeout</html>']) {
      t.mock.method(globalThis, 'fetch', async () => new Response(body, { status }));
      await runWithWork(plan(), async record => {
        await assert.rejects(registry[model](prompt, options));
        assert.equal(record.snapshot().terminal, false);
        assert.equal(record.snapshot().unresolved, true);
      });
    }
  }
});

test('image timeout responses retain capacity even with reported partial charges', async t => {
  environment(t, { OPENROUTER_API_KEY: 'test-only' });
  for (const body of [JSON.stringify({ error: { code: 504 }, usage: { cost: 0.025 } }),
    '<html>Gateway timeout</html>']) {
    const fetchImpl = trackedFetch(async () => new Response(body, { status: 504 }));
    await runWithWork(plan({ image: true, backendLimits: {} }), async record => {
      await assert.rejects(performPhrasebookImage(imageRequest, { fetchImpl }));
      assert.equal(record.snapshot().terminal, false);
      assert.equal(record.snapshot().unresolved, true);
      assert.equal(record.snapshot().knownCostMicros, body.startsWith('{') ? 25000 : 0);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Per-attempt bounds and the admission reserve against the prompts the routes really build.

const pricing = { valid: true, pricingVersion: 'test' };
const LANGUAGE_CHARACTERS = { es: 'ñ', cs: 'ř', uk: 'ж', ja: '語', zh: '中' };
// Characters JSON writes longer than UTF-8: a quote (2 bytes, 4 inside a JSON string in a JSON
// string), a control character (6 bytes) and a 4-byte emoji.
const EXTRA_CHARACTERS = { quote: '"', control: '\u0001', emoji: '🎉' };

// The largest field-valid request of each route, written with one character repeated.
function largestRequest(route, char, language) {
  // Limits count UTF-16 units, so a 2-unit emoji is repeated half as often.
  const text = n => char.repeat(Math.floor(n / char.length));
  const answers = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [text(198) + i, text(500)]));
  return {
    '/phrasebook-title': { seed: text(200) },
    '/context': { seed: text(200), language, ability: 'conversational' },
    '/topics': { seed: text(200), language, ability: 'conversational', answers, draftTopics: Array.from({ length: 6 }, (_, i) => ({ label: text(118) + i, checked: true })) },
    '/phrasebook': { seed: text(200), language, ability: 'conversational', answers, checklist: Array.from({ length: 6 }, (_, i) => text(118) + i) },
    '/phrase-breakdown': { schemaVersion: 2, source: { snapshot: { lang: language, text: char === '"' ? text(1999) + 'a' : text(2000), translation: text(2000) } },
      context: { generation: { seed: text(200), ability: 'basics', answers }, groupTitle: text(500), speaker: 'you' } },
  }[route];
}
function cases() {
  const list = [];
  for (const [language, char] of Object.entries(LANGUAGE_CHARACTERS)) list.push({ language, char, label: language });
  for (const [label, char] of Object.entries(EXTRA_CHARACTERS)) list.push({ language: 'ja', char, label });
  return list;
}

// The most an attempt on `backend` can be charged under `plan`: its enforced input limit and output cap.
function limitBound(plan, backend) {
  const limit = plan.backendLimits[backend];
  return callBoundMicros({ inputBytes: limit.maxInputBytes, maxOutputTokens: limit.maxOutputTokens, inputPer1M: limit.inputPer1M, outputPer1M: limit.outputPer1M });
}

test('a text attempt records its measured input, output cap and bound when it starts; an image records its fixed price', async t => {
  environment(t, { OPENROUTER_API_KEY: 'test-only' });
  const limits = { [model]: { maxAttempts: 1, maxOutputTokens: 256, maxInputBytes: 10_000, inputPer1M: 0.3, outputPer1M: 2.5 } };
  const registry = wrapRegistry({ [model]: async () => { throw new Error('Connection reset'); } });
  const schema = { type: 'object' };
  await runWithWork(plan({ backendLimits: limits }), async record => {
    await assert.rejects(registry[model](prompt, { ...options, responseJsonSchema: schema }));
    const [item] = record.snapshot().items;
    assert.equal(item.inputBytes, measureInput(prompt, schema));
    assert.equal(item.maxOutputTokens, 256);
    assert.equal(item.boundMicros, Math.ceil((item.inputBytes + INPUT_FRAMING_TOKENS) * 0.3 + 256 * 2.5));
    assert.deepEqual([item.unresolved, item.usageComplete], [true, false]);
  });
  const fetchImpl = trackedFetch(async () => new Response('<html>Gateway timeout</html>', { status: 504 }));
  await runWithWork(plan({ image: true, backendLimits: {}, imageBoundMicros: 42500 }), async record => {
    await assert.rejects(performPhrasebookImage(imageRequest, { fetchImpl }));
    assert.equal(record.snapshot().items[0].boundMicros, 42500);
  });
});

test('a call whose measured input exceeds its admitted limit is refused before the provider', async () => {
  let calls = 0;
  const registry = wrapRegistry({ [model]: async () => { calls++; return reply(); } });
  const limits = { [model]: { maxAttempts: 1, maxOutputTokens: 256, maxInputBytes: measureInput(prompt) - 1, inputPer1M: 0.3, outputPer1M: 2.5 } };
  await runWithWork(plan({ backendLimits: limits }), async record => {
    await assert.rejects(registry[model](prompt, options), /input budget/);
    assert.equal(record.snapshot().items.length, 0);
  });
  assert.equal(calls, 0);
});

test('every single-call route measures its real prompt within the reserve, for maximum-length inputs in every language', async t => {
  environment(t, { LLM_BACKEND_DEFAULT: model });
  const routes = { '/context': performContext, '/topics': performTopics, '/phrasebook-title': performPhrasebookTitle, '/phrase-breakdown': performPhraseBreakdown };
  for (const [route, perform] of Object.entries(routes)) {
    for (const { language, char, label } of cases()) {
      const parsed = parseRouteInput(route, largestRequest(route, char, language));
      assert.equal(parsed.error, undefined, `${route} ${label}`);
      const work = buildWorkPlan(route, parsed.value, { pricing });
      const seen = [];
      const registry = wrapRegistry({ [model]: async promptValue => { seen.push(promptValue); throw new Error('Connection reset'); } });
      await runWithWork(work, async record => {
        await assert.rejects(perform(parsed.value, registry));
        const [item] = record.snapshot().items;
        assert.equal(seen.length, 1, `${route} ${label}: the call started`);
        // Exact: admission built and measured the same prompt.
        assert.equal(item.inputBytes, work.backendLimits[model].maxInputBytes, `${route} ${label}`);
        assert.ok(item.inputBytes <= MAX_INPUT_BYTES);
        assert.ok(Math.ceil(item.boundMicros * 1.25) <= work.reserveMicros, `${route} ${label}`);
      });
    }
  }
});

test('/phrasebook measures every real generation and translation prompt within the reserve, for maximum-length inputs in every language', async t => {
  environment(t, { LLM_BACKEND_DEFAULT: model, PHRASEBOOK_GENERATION_BACKEND: 'deepseek-v4.1-flash' });
  const sentence = i => `Could you tell me whether the "special" includes coffee and a pastry, number ${i}?`;
  // An English reply with every list at the schema's maximum.
  const english = JSON.stringify({ thingsToSay: Array.from({ length: 8 }, (_, i) => sentence(i)),
    likelyExchanges: Array.from({ length: 4 }, (_, e) => ({ title: `Asking about the menu ${e}`,
      turns: Array.from({ length: 4 }, (_, i) => ({ speaker: i % 2 ? 'partner' : 'you', say: sentence(i), or: [sentence(i + 10)] })) })),
    words: Array.from({ length: 3 }, (_, f) => ({ title: `Food ${f}`, items: Array.from({ length: 6 }, (_, w) => `espresso ${w}`) })),
    exampleConversation: Array.from({ length: 10 }, (_, i) => ({ speaker: i % 2 ? 'partner' : 'you', text: sentence(i) })) });
  for (const { language, char, label } of cases()) {
    const parsed = parseRouteInput('/phrasebook', largestRequest('/phrasebook', char, language));
    assert.equal(parsed.error, undefined, label);
    const work = buildWorkPlan('/phrasebook', parsed.value, { pricing });
    const generate = async () => ({ model: 'deepseek/deepseek-v4.1-flash', text: english, usage: { inputTokens: 1, outputTokens: 1 } });
    let translations = 0;
    const translate = async () => { translations++; throw new Error('Connection reset'); };
    const registry = wrapRegistry({ 'deepseek-v4.1-flash': generate, [model]: translate });
    await runWithWork(work, async record => {
      await assert.rejects(performPhrasebook(parsed.value, registry, { backendName: model, generationBackendName: 'deepseek-v4.1-flash', retryDelaysMs: [] }));
      const items = record.snapshot().items;
      const generations = items.filter(item => item.backend === 'deepseek-v4.1-flash');
      assert.equal(generations.length, 6, label);
      assert.ok(translations >= 1, `${label}: a translation started`);
      for (const item of items) {
        assert.ok(item.inputBytes <= work.backendLimits[item.backend].maxInputBytes, `${label} ${item.backend}`);
        assert.ok(item.boundMicros <= limitBound(work, item.backend), `${label} ${item.backend}`);
      }
      // The largest real translation prompt leaves most of the English allowance unused.
      const largest = Math.max(...items.filter(item => item.backend === model).map(item => item.inputBytes));
      assert.ok(largest < work.backendLimits[model].maxInputBytes - TRANSLATION_SOURCE_BYTES / 2, `${label}: ${largest}`);
      // The dearest billable calls of each topic at their bounds, times the margin, fit the reserve:
      // one call on each generation backend at the topic's real prompt, two translations at the limit.
      const flash = work.backendLimits[model];
      const worst = generations.reduce((sum, item) => sum + item.boundMicros + callBoundMicros({ inputBytes: item.inputBytes,
        maxOutputTokens: 6000, inputPer1M: flash.inputPer1M, outputPer1M: flash.outputPer1M }) + 2 * limitBound(work, model), 0);
      assert.ok(work.reserveMicros >= Math.ceil(worst * 1.25), `${label}: ${work.reserveMicros} against ${worst}`);
    });
  }
});

test('a translation whose English is larger than the allowance is refused before the provider', async t => {
  environment(t, { LLM_BACKEND_DEFAULT: model, PHRASEBOOK_GENERATION_BACKEND: 'deepseek-v4.1-flash' });
  const long = i => `${'A very long sentence about ordering coffee. '.repeat(44)}${i}`.slice(0, 1990) + i;
  const english = JSON.stringify({ thingsToSay: Array.from({ length: 8 }, (_, i) => long(i)),
    likelyExchanges: Array.from({ length: 4 }, (_, e) => ({ title: `Exchange ${e}`,
      turns: Array.from({ length: 4 }, (_, i) => ({ speaker: i % 2 ? 'partner' : 'you', say: long(i), or: [long(i + 10)] })) })),
    words: [], exampleConversation: Array.from({ length: 10 }, (_, i) => ({ speaker: i % 2 ? 'partner' : 'you', text: long(i) })) });
  const parsed = parseRouteInput('/phrasebook', REQUESTS['/phrasebook']);
  const work = buildWorkPlan('/phrasebook', parsed.value, { pricing });
  let translations = 0;
  const registry = wrapRegistry({
    'deepseek-v4.1-flash': async () => ({ model: 'deepseek/deepseek-v4.1-flash', text: english, usage: { inputTokens: 1, outputTokens: 1 } }),
    [model]: async () => { translations++; return reply(); } });
  await runWithWork(work, async record => {
    await assert.rejects(performPhrasebook(parsed.value, registry, { backendName: model, generationBackendName: 'deepseek-v4.1-flash', retryDelaysMs: [] }),
      error => error.status === 502);
    assert.equal(translations, 0);
    assert.deepEqual(record.snapshot().items.map(item => item.backend), ['deepseek-v4.1-flash']);
  });
});
