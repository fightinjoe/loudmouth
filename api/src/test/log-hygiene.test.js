'use strict';

// API logs must not carry content: no learner text, provider output, error messages, stacks or tokens.
// Every scenario puts a canary in the seed, the provider reply and the provider error, then checks
// that no log line contains it and that no event has a content field.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const BACKEND = 'gemini-3.5-flash-lite';
process.env.LLM_BACKEND_DEFAULT = BACKEND;

const log = require('../log');
const { handleContext } = require('../context');
const { handleTopics } = require('../topics');
const { handlePhrasebookTitle } = require('../phrasebook-title');
const { handlePhraseBreakdown } = require('../phrase-breakdown');
const { handlePhrasebookImage } = require('../phrasebook-image');
const { performPhrasebook, handlePhrasebook } = require('../phrasebook');

const CANARY = 'CANARY-7f3a';
const SEED = `ordering ${CANARY} at the pharmacy`;
const CONTENT_FIELDS = ['seed', 'raw', 'error', 'stack', 'message', 'text', 'prompt'];

const makeRes = () => ({
  statusCode: null,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
  setHeader() {},
});
const reply = text => ({ text, model: BACKEND, usage: { inputTokens: 10, outputTokens: 5 } });
const providerError = () => Object.assign(new Error(`provider echoed ${CANARY}`), { status: 400, code: 'bad_request' });

/** Runs `scenario` with console output captured; returns the parsed events and checks them for content. */
async function capture(t, scenario) {
  const lines = [];
  for (const method of ['log', 'warn', 'error']) t.mock.method(console, method, line => lines.push(line));
  await scenario();
  for (const method of ['log', 'warn', 'error']) console[method].mock.restore();
  for (const line of lines) assert.ok(!String(line).includes(CANARY), `log line carries content: ${line}`);
  const events = lines.map(line => JSON.parse(line));
  for (const event of events) {
    for (const field of CONTENT_FIELDS) assert.ok(!Object.hasOwn(event, field), `${event.event} has "${field}"`);
  }
  return events;
}
const find = (events, name, route) => events.find(event => event.event === name && (route === undefined || event.route === route));

test('/context logs lengths and error kinds, never the seed, reply or error text', async (t) => {
  const overflow = JSON.stringify({
    artwork: { color: CANARY, stamps: Array.from({ length: 9 }, (_, i) => ({ subject: `${CANARY} ${i}`, size: CANARY, accent: CANARY })) },
    questions: Array.from({ length: 7 }, (_, i) => ({ label: `${CANARY} ${i}`, options: ['a', 'b'] })),
    checklist: Array.from({ length: 3 }, (_, i) => ({ label: `${CANARY} ${i}`, checked: true })),
  });
  const run = (handler, opts) => handleContext({ body: { seed: SEED, language: 'es' } }, makeRes(), { [BACKEND]: handler }, opts);

  let events = await capture(t, () => run(async () => reply(overflow)));
  assert.equal(find(events, 'context_ok').seedLength, SEED.length);
  assert.equal(find(events, 'context_clamped').seedLength, SEED.length);

  events = await capture(t, () => run(async () => reply(`Sure! ${CANARY}`)));
  assert.equal(find(events, 'validation_error').errorKind, 'invalid_json');
  assert.equal(find(events, 'validation_error').rawBytes, Buffer.byteLength(`Sure! ${CANARY}`));

  events = await capture(t, () => run(async () => reply(JSON.stringify({ questions: CANARY }))));
  assert.equal(find(events, 'validation_error').errorKind, 'schema');

  events = await capture(t, () => run(async () => { throw providerError(); }));
  assert.deepEqual(
    (({ errorKind, status, providerCode }) => ({ errorKind, status, providerCode }))(find(events, 'llm_error')),
    { errorKind: 'provider_error', status: 400, providerCode: 'bad_request' },
  );

  events = await capture(t, () => run(() => new Promise(() => {}), { timeoutMs: 5 }));
  assert.equal(find(events, 'llm_timeout').errorKind, 'timeout');

  events = await capture(t, () => handleContext({ body: { seed: SEED, language: CANARY } }, makeRes(), {}));
  assert.ok(find(events, 'request_invalid', 'context'));
});

test('/topics logs lengths and error kinds, never the seed, answers, reply or error text', async (t) => {
  const overflow = JSON.stringify({
    checklist: Array.from({ length: 8 }, (_, i) => ({ label: `${CANARY} ${i}`, checked: true })),
  });
  const body = {
    seed: SEED,
    language: 'es',
    ability: 'basics',
    answers: { [`Question ${CANARY}`]: `Answer ${CANARY}` },
    draftTopics: [{ label: `Topic ${CANARY}`, checked: true }],
  };
  const run = (handler, opts) => handleTopics({ body }, makeRes(), { [BACKEND]: handler }, opts);

  let events = await capture(t, () => run(async () => reply(overflow)));
  assert.equal(find(events, 'topics_ok').seedLength, SEED.length);
  assert.equal(find(events, 'topics_clamped').seedLength, SEED.length);

  events = await capture(t, () => run(async () => reply(`Sure! ${CANARY}`)));
  assert.equal(find(events, 'validation_error').errorKind, 'invalid_json');
  assert.equal(find(events, 'validation_error').rawBytes, Buffer.byteLength(`Sure! ${CANARY}`));

  events = await capture(t, () => run(async () => reply(JSON.stringify({ checklist: CANARY }))));
  assert.equal(find(events, 'validation_error').errorKind, 'schema');

  events = await capture(t, () => run(async () => { throw providerError(); }));
  assert.deepEqual(
    (({ errorKind, status, providerCode }) => ({ errorKind, status, providerCode }))(find(events, 'llm_error')),
    { errorKind: 'provider_error', status: 400, providerCode: 'bad_request' },
  );

  events = await capture(t, () => run(() => new Promise(() => {}), { timeoutMs: 5 }));
  assert.equal(find(events, 'llm_timeout').errorKind, 'timeout');

  events = await capture(t, () => handleTopics({ body: { ...body, language: CANARY } }, makeRes(), {}));
  assert.ok(find(events, 'request_invalid', 'topics'));
});

test('/phrasebook-title logs no seed, reply or error text', async (t) => {
  const run = handler => handlePhrasebookTitle({ body: { seed: SEED } }, makeRes(), { [BACKEND]: handler });
  let events = await capture(t, () => run(async () => reply(`not json ${CANARY}`)));
  assert.equal(find(events, 'validation_error').errorKind, 'invalid_json');
  events = await capture(t, () => run(async () => reply(JSON.stringify({ title: `${CANARY}\nsecond line` }))));
  assert.equal(find(events, 'validation_error').errorKind, 'schema');
  events = await capture(t, () => run(async () => { throw providerError(); }));
  assert.equal(find(events, 'llm_error').providerCode, 'bad_request');
});

test('rejected request bodies are logged without the parser message', async (t) => {
  let events = await capture(t, () => handlePhraseBreakdown({ body: {
    schemaVersion: 2, source: { snapshot: { lang: 'es', text: 'sí', translation: 'yes' }, [CANARY]: true },
  } }, makeRes(), {}));
  assert.ok(find(events, 'request_invalid', 'phrase-breakdown'));
  events = await capture(t, () => handlePhrasebookImage({ body: { stamps: [{ subject: CANARY, size: 'small' }], [CANARY]: true } }, makeRes()));
  assert.ok(find(events, 'request_invalid', 'phrasebook-image'));
  events = await capture(t, () => handlePhrasebook({ body: {
    seed: SEED, language: 'es', ability: 'basics', answers: { [CANARY]: '' }, checklist: ['Prepare'],
  } }, makeRes(), {}));
  assert.ok(find(events, 'request_invalid', 'phrasebook'));
});

test('/phrasebook logs lengths and error kinds, never the seed, replies or error text', async (t) => {
  const generationBackendName = 'deepseek-v4.1-flash';
  const topic = {
    thingsToSay: [`I need ${CANARY}.`],
    likelyExchanges: [{ title: 'Asking', turns: [{ speaker: 'you', say: 'Do you have it?' }, { speaker: 'partner', say: 'Yes.' }] }],
    words: [],
    exampleConversation: [{ speaker: 'partner', text: 'Next?' }, { speaker: 'you', text: 'Me.' }],
  };
  const translation = { phrases: ['s0|Necesito esto.', 'x0.0.0|¿Lo tiene?', 'x0.1.0|Sí.', 'c0|¿Siguiente?', 'c1|Yo.'], words: [] };
  const request = { seed: SEED, language: 'es', ability: 'basics', answers: {}, checklist: ['Prepare'] };
  const run = (generate, translate) => performPhrasebook(request, { [generationBackendName]: generate, [BACKEND]: translate }, {
    backendName: BACKEND, generationBackendName, generationFallbackBackendName: null, retryDelaysMs: [],
  }).catch(error => error);

  let events = await capture(t, () => run(async () => reply(JSON.stringify(topic)), async () => reply(JSON.stringify(translation))));
  assert.equal(find(events, 'phrasebook_ok').seedLength, SEED.length);

  events = await capture(t, () => run(async () => reply(`Sure! ${CANARY}`), async () => reply(JSON.stringify(translation))));
  const invalid = find(events, 'validation_error', 'phrasebook:generate');
  assert.equal(invalid.errorKind, 'invalid_json');
  assert.equal(invalid.rawBytes, Buffer.byteLength(`Sure! ${CANARY}`));
  assert.equal(find(events, 'phrasebook_generation_retry').errorKind, 'invalid_json');

  events = await capture(t, () => run(async () => reply(JSON.stringify(topic)), async () => reply(JSON.stringify({ phrases: [CANARY], words: [] }))));
  assert.equal(find(events, 'validation_error', 'phrasebook:translate').errorKind, 'schema');
  assert.equal(find(events, 'phrasebook_translation_retry').errorKind, 'schema');

  events = await capture(t, () => run(async () => { throw providerError(); }, async () => reply(JSON.stringify(translation))));
  assert.equal(find(events, 'llm_call', 'phrasebook:generate').providerCode, 'bad_request');
  assert.equal(find(events, 'llm_error', 'phrasebook').errorKind, 'provider_error');
});

test('errorFields keeps only identifier-like names and codes', () => {
  assert.deepEqual(log.errorFields(new SyntaxError(CANARY)), { errorKind: 'invalid_json', errorName: 'SyntaxError' });
  assert.deepEqual(log.errorFields(Object.assign(new Error(CANARY), { incomplete: true, status: 502 })), { errorKind: 'incomplete', errorName: 'Error', status: 502 });
  assert.deepEqual(log.errorFields(Object.assign(new Error(CANARY), { code: `${CANARY} said no`, name: `${CANARY} name` }), 'schema'), { errorKind: 'schema' });
  assert.deepEqual(log.errorFields(Object.assign(new Error(CANARY), { code: 429, errorKind: 'not-a-kind' })), { errorKind: 'provider_error', errorName: 'Error', providerCode: 429 });
});
