'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { performPhrasebook, handlePhrasebook, buildGenerationResponseJsonSchema } = require('../phrasebook');
const { parsePhrasebookRequest, validateGenerationResponse, validateTranslationResponse, assemblePhrasebook, flattenTopic } = require('../phrasebook/parse');
const { cardIdentity } = require('../schema');
const { computeCostUsd } = require('../pricing');

const backendName = 'gemini-3.5-flash-lite';
const generationBackendName = 'deepseek-v4.1-flash';
const input = { seed: 'a beach trip', language: 'es', ability: 'basics', answers: {}, checklist: ['Prepare', 'Prepare'] };
const first = {
  title: 'Prepare', thingsToSay: ['Is a deposit required?', 'I rent boards.'],
  likelyExchanges: [{ title: 'Renting', lines: [
    { speaker: 'you', text: ['I rent boards.'] },
    { speaker: 'partner', text: ['Here is a board.', 'No boards are available.'] },
    { speaker: 'you', text: ['I will pay.', 'I can pay later.'] },
  ] }],
  words: [{ title: 'Equipment and payment', items: ['rent', 'board', 'deposit'] }],
  exampleConversation: [{ speaker: 'you', text: 'Can I rent this?' }, { speaker: 'partner', text: 'Yes, pay a deposit.' }],
};
const second = {
  title: 'Prepare', thingsToSay: ['I do not eat fish.'],
  likelyExchanges: [{ title: 'Checking food', lines: [{ speaker: 'you', text: ['Is this fish?'] }, { speaker: 'partner', text: ['Yes.'] }] }],
  words: [],
  exampleConversation: [{ speaker: 'partner', text: 'Is this for you?' }, { speaker: 'you', text: 'No.' }],
};
const firstTranslation = {
  phrases: ['¿Se necesita un depósito?', 'Alquilo tablas.', 'Alquilo tablas.', 'Aquí tiene una tabla.', 'No hay tablas.', 'Pagaré.', 'Puedo pagar luego.', '¿Puedo alquilar esto?', 'Sí, pague un depósito.'],
  words: [
    { target: 'alquilar', partOfSpeech: 'verb', senseKey: 'rent', source: { phraseIndex: 2, surface: 'Alquilo', occurrence: 0 } },
    { target: 'tabla', partOfSpeech: 'noun', senseKey: 'board', source: { phraseIndex: 4, surface: 'tablas', occurrence: 0 } },
    { target: 'depósito', partOfSpeech: 'noun', senseKey: 'deposit', source: { phraseIndex: 8, surface: 'depósito', occurrence: 0 } },
  ],
};
const secondTranslation = { phrases: ['No como pescado.', '¿Es pescado?', 'Sí.', '¿Es para usted?', 'No.'], words: [] };
const reply = (data, model = backendName, usage = { inputTokens: 10, outputTokens: 5 }) => ({ text: typeof data === 'string' ? data : JSON.stringify(data), model, usage });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const data = prompt => JSON.parse(prompt.input);
const run = (generate, translate, options = {}, request = input) => performPhrasebook(request, {
  [generationBackendName]: generate,
  [backendName]: translate,
}, { backendName, generationBackendName, ...options });
// The model reply for a topic: no title, exchange turns as {speaker, say, or?}.
const raw = ({ title, likelyExchanges, ...rest }) => ({
  ...rest,
  likelyExchanges: likelyExchanges.map(({ lines, ...exchange }) => ({
    ...exchange,
    turns: lines.map(({ text, ...turn }) => ({ ...turn, say: text[0], ...(text.length > 1 ? { or: text.slice(1) } : {}) })),
  })),
});
const isGeneration = prompt => Array.isArray(data(prompt).otherTopics);
const normalized = topic => validateGenerationResponse(JSON.stringify(raw(topic)), topic.title).topic;
const assemble = (topic, translation, language = 'es') => assemblePhrasebook({ seed: input.seed, language, topics: [normalized(topic)], translations: [validateTranslationResponse(JSON.stringify(translation), topic, language)] });

function healthyGeneration(topics = [first, second]) {
  let index = 0;
  return async () => reply(raw(topics[index++]), 'deepseek/deepseek-v4.1-flash');
}
const healthyTranslation = async prompt => reply(data(prompt).topic.thingsToSay[0] === first.thingsToSay[0] ? firstTranslation : secondTranslation);

test('duplicate titles remain distinct and out-of-order topics retain all independent sections', async () => {
  let next = 0;
  let completedGeneration = 0;
  const finished = [];
  const result = await run(async () => {
    const index = next++;
    await pause(index === 0 ? 15 : 1);
    completedGeneration++;
    return reply(raw([first, second][index]), 'deepseek/deepseek-v4.1-flash');
  }, async prompt => {
    assert.equal(completedGeneration, 2, 'translation waits for the complete English stage');
    const isFirst = data(prompt).topic.thingsToSay[0] === first.thingsToSay[0];
    await pause(isFirst ? 15 : 1);
    finished.push(isFirst ? 0 : 1);
    return reply(isFirst ? firstTranslation : secondTranslation);
  });
  assert.deepEqual(finished, [1, 0]);
  assert.equal(result.schemaVersion, 4);
  const group = result.groups[0];
  assert.notEqual(group.id, result.groups[1].id);
  assert.deepEqual(result.groups.map(group => group.thingsToSay.map(item => item.card.text)), [firstTranslation.phrases.slice(0, 2), secondTranslation.phrases.slice(0, 1)]);
  assert.deepEqual(group.likelyExchanges[0].lines.map(line => line.responses.map(item => item.card.text)), [
    ['Alquilo tablas.'], ['Aquí tiene una tabla.', 'No hay tablas.'], ['Pagaré.', 'Puedo pagar luego.'],
  ]);
  assert.deepEqual(group.exampleConversation.map(item => item.card.text), firstTranslation.phrases.slice(7));
  assert.notEqual(group.thingsToSay[1].id, group.likelyExchanges[0].lines[0].responses[0].id);
  assert.equal(cardIdentity(group.thingsToSay[1].card), cardIdentity(group.likelyExchanges[0].lines[0].responses[0].card));
  assert.deepEqual(result.groups[1].words, []);
  assert.deepEqual(result.flags, []);
  assert.equal(group.words[0].items[0].sources[0].ref.occurrenceId, group.likelyExchanges[0].lines[0].responses[0].id);
  assert.equal(group.words[0].items[1].sources[0].ref.occurrenceId, group.likelyExchanges[0].lines[1].responses[1].id);
  assert.equal(group.words[0].items[2].sources[0].ref.occurrenceId, group.exampleConversation[1].id);
  assert.equal(result.usage.inputTokens, 40);
});

test('six topics use at most four indexed generation workers with no early translation', async () => {
  const topics = Array.from({ length: 6 }, (_, index) => ({ ...second, title: `Topic ${index}` }));
  let active = 0, maximum = 0, finished = 0;
  const result = await run(async prompt => {
    const title = data(prompt).topic;
    active++;
    maximum = Math.max(maximum, active);
    await pause(title === 'Topic 0' ? 15 : 1);
    active--;
    finished++;
    return reply(raw(second));
  }, async () => {
    assert.equal(finished, 6);
    return reply(secondTranslation);
  }, {}, { ...input, checklist: topics.map(topic => topic.title) });
  assert.equal(maximum, 4);
  assert.deepEqual(result.groups.map(group => group.title), topics.map(topic => topic.title));
});

test('Gemini generation uses the same per-topic contract and has no fallback of its own', async () => {
  let generated = 0;
  const result = await performPhrasebook(input, { [backendName]: async prompt => {
    if (isGeneration(prompt)) {
      assert.deepEqual(data(prompt).otherTopics, ['Prepare']);
      return reply(raw([first, second][generated++]));
    }
    return healthyTranslation(prompt);
  } }, { backendName, generationBackendName: backendName });
  assert.equal(generated, 2);
  assert.equal(result.groups[1].thingsToSay[0].card.text, secondTranslation.phrases[0]);
});

test('invalid generation and translation retry only their logical topic', async () => {
  const request = { ...input, checklist: ['First', 'Second'] };
  const counts = { First: 0, Second: 0, firstTranslation: 0, secondTranslation: 0 };
  const result = await run(async prompt => {
    const title = data(prompt).topic;
    if (++counts[title] === 1 && title === 'First') return reply('{bad');
    return reply(raw(title === 'First' ? first : second));
  }, async prompt => {
    if (data(prompt).topic.title === 'First') {
      return reply(++counts.firstTranslation === 1 ? { ...firstTranslation, phrases: [] } : firstTranslation);
    }
    counts.secondTranslation++;
    return reply(secondTranslation);
  }, {}, request);
  assert.deepEqual(counts, { First: 2, Second: 1, firstTranslation: 2, secondTranslation: 1 });
  assert.equal(result.usage.inputTokens, 60);
});

test('a truncated English reply spends the validation retry; a provider failure does not', async () => {
  const truncated = () => Object.assign(new Error('OpenRouter returned an empty, truncated, or incomplete completion'), {
    status: 502, incomplete: true, reply: { model: 'deepseek/deepseek-v4.1-flash', usage: { inputTokens: 1, outputTokens: 6000 } },
  });
  let calls = 0;
  const result = await run(async () => {
    if (++calls === 1) throw truncated();
    return reply(raw(second));
  }, async () => reply(secondTranslation), {}, { ...input, checklist: [second.title] });
  assert.equal(calls, 2);
  assert.equal(result.groups.length, 1);
  calls = 0;
  await assert.rejects(run(async () => { calls++; throw truncated(); }, async () => reply(secondTranslation), {}, { ...input, checklist: [second.title] }), error => error.status === 502);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(run(async () => { calls++; throw Object.assign(new Error('OpenRouter request failed'), { status: 500 }); }, async () => reply(secondTranslation), {}, { ...input, checklist: [second.title] }));
  assert.equal(calls, 1);
});

test('count overruns keep every item and flag each section above its limit', async (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', line => warnings.push(JSON.parse(line)));
  const turns = count => Array.from({ length: count }, (_, turn) => ({ speaker: turn % 2 ? 'partner' : 'you', text: [`Turn ${turn}`] }));
  const family = (count, title) => ({ title, items: Array.from({ length: count }, (_, i) => `${title} ${i}`) });
  const topic = {
    title: 'Prepare',
    thingsToSay: Array.from({ length: 9 }, (_, i) => `Need ${i}`),
    likelyExchanges: [
      { title: 'Long', lines: turns(7) },
      { title: 'Options', lines: [{ speaker: 'you', text: ['A', 'B', 'C', 'D'] }, { speaker: 'partner', text: ['E'] }] },
      { title: 'Tolerated', lines: turns(6) },
      { title: 'Short', lines: turns(2) },
      { title: 'Extra', lines: turns(2) },
    ],
    words: [family(10, 'A'), family(9, 'B')],
    exampleConversation: turns(13).map(line => ({ speaker: line.speaker, text: line.text[0] })),
  };
  const source = flattenTopic(normalized(topic));
  const translation = { phrases: source.phrases.map((_, i) => `Frase ${i}`), words: source.words.map((_, i) => ({ target: `palabra ${i}`, partOfSpeech: 'noun', senseKey: `word-${i}` })) };
  const result = await run(async () => reply(raw(topic)), async () => reply(translation), {}, { ...input, checklist: [topic.title] });
  const group = result.groups[0];
  assert.equal(group.thingsToSay.length, 9);
  assert.deepEqual(group.likelyExchanges.map(exchange => exchange.lines.length), [7, 2, 6, 2, 2]);
  assert.equal(group.likelyExchanges[1].lines[0].responses.length, 4);
  assert.equal(group.exampleConversation.length, 13);
  assert.deepEqual(group.words.map(item => item.items.length), [10, 9]);
  const overrun = (section, received, limit, location = {}) => ({ code: 'count-overrun', groupIndex: 0, section, received, limit, ...location });
  assert.deepEqual(result.flags, [
    overrun('thingsToSay', 9, 8),
    overrun('likelyExchanges', 5, 4),
    overrun('exchangeTurns', 7, 6, { exchangeIndex: 0 }),
    overrun('responses', 4, 3, { exchangeIndex: 1, lineIndex: 0 }),
    overrun('exampleConversation', 13, 12),
    overrun('words', 19, 18),
  ]);
  assert.deepEqual(warnings.filter(entry => entry.event === 'phrasebook_flag' && entry.code === 'count-overrun').map(entry => entry.section),
    ['thingsToSay', 'likelyExchanges', 'exchangeTurns', 'responses', 'exampleConversation', 'words']);
});

test('English repair drops empty items, merges lone words, keeps repeated speakers and flags each change', () => {
  const repair = topic => {
    const result = validateGenerationResponse(JSON.stringify(raw(topic)), first.title);
    assert.equal(result.failureLevel, result.flags.length > 0 ? 1 : 0);
    return { topic: result.topic, flags: result.flags };
  };
  const dropped = (section, reason = 'invalid-entry') => ({ code: 'content-dropped', section, reason });
  let result = repair({ ...first, thingsToSay: [...first.thingsToSay, '', 7] });
  assert.deepEqual(result.topic.thingsToSay, first.thingsToSay);
  assert.deepEqual(result.flags, [dropped('thingsToSay'), dropped('thingsToSay')]);

  const family = (title, ...items) => ({ title, items });
  const words = list => repair({ ...first, words: list });
  result = words([family('A', 'a1', 'a2'), family('B', 'b1'), family('C', 'c1', '')]);
  assert.deepEqual(result.topic.words, [family('A', 'a1', 'a2', 'b1', 'c1')]);
  assert.deepEqual(result.flags, [dropped('words'), { code: 'word-family-merged', section: 'words', familyIndex: 0 }, { code: 'word-family-merged', section: 'words', familyIndex: 0 }]);
  assert.deepEqual(words([family('B', 'b1'), family('A', 'a1', 'a2')]).topic.words, [family('A', 'a1', 'a2', 'b1')]);
  assert.deepEqual(words([family('A', 'a1'), family('B', 'b1')]).topic.words, [family('A', 'a1', 'b1')]);
  result = words([family('A', 'a1')]);
  assert.deepEqual(result.topic.words, []);
  assert.deepEqual(result.flags, [dropped('words', 'single-word-family')]);

  const repeated = [{ speaker: 'you', text: ['A'] }, { speaker: 'you', text: ['B'] }, { speaker: 'partner', text: ['C'] }];
  result = repair({
    ...first,
    likelyExchanges: [
      { title: 'Broken', lines: [{ speaker: 'you', text: [''] }, { speaker: 'partner', text: ['E'] }] },
      { title: 'Twice', lines: repeated },
    ],
    exampleConversation: [...first.exampleConversation, { speaker: 'partner', text: 'Again.' }, { speaker: 'nobody', text: 'Bad.' }],
  });
  assert.deepEqual(result.topic.likelyExchanges, [{ title: 'Twice', lines: repeated }]);
  assert.equal(result.topic.exampleConversation.length, 3);
  assert.deepEqual(result.flags, [
    dropped('likelyExchanges'), dropped('likelyExchanges', 'too-few-turns'),
    { code: 'speaker-repeated', section: 'likelyExchanges', exchangeIndex: 0, lineIndex: 1 },
    dropped('exampleConversation'),
    { code: 'speaker-repeated', section: 'exampleConversation', lineIndex: 2 },
  ]);

  result = repair({ ...first, likelyExchanges: [], exampleConversation: [first.exampleConversation[0]] });
  assert.deepEqual([result.topic.likelyExchanges, result.topic.exampleConversation], [[], []]);
  assert.deepEqual(result.flags.slice(-2), [
    { code: 'section-missing', section: 'likelyExchanges' }, { code: 'section-missing', section: 'exampleConversation' },
  ]);
  // An exchange turn's alternatives are checked one by one; an `or` that is not a list drops the turn.
  const exchange = turns => validateGenerationResponse(JSON.stringify({
    ...raw(first), likelyExchanges: [{ title: 'Options', turns }],
  }), first.title);
  result = exchange([{ speaker: 'you', say: 'A', or: [''] }, { speaker: 'partner', say: 'B' }, { speaker: 'you', say: 'C', or: 'D' }]);
  assert.deepEqual(result.topic.likelyExchanges, [{ title: 'Options', lines: [{ speaker: 'you', text: ['A'] }, { speaker: 'partner', text: ['B'] }] }]);
  assert.deepEqual(result.flags, [dropped('likelyExchanges'), dropped('likelyExchanges')]);

  // The reply is one untitled topic: a title, the old topics envelope or an unknown field cannot be read.
  for (const unreadable of [{ ...raw(first), title: first.title }, { topics: [raw(first)] }, raw({ ...first, featuredPhraseIds: [] })]) {
    assert.throws(() => validateGenerationResponse(JSON.stringify(unreadable), first.title));
  }
  assert.throws(() => validateGenerationResponse('{bad', first.title));
});

test('an unusable section is retried, merged from the next attempt, and otherwise left missing instead of failing', async () => {
  const translate = async prompt => {
    const source = flattenTopic(data(prompt).topic);
    return reply({ phrases: source.phrases.map(phrase => `ES ${phrase}`), words: source.words.map((_, i) => ({ target: `palabra ${i}`, partOfSpeech: 'noun', senseKey: `word-${i}` })) });
  };
  const request = { ...input, checklist: [second.title] };
  const retried = { ...second, thingsToSay: ['Second attempt.'] };
  let calls = 0;
  let result = await run(async () => reply(raw(++calls === 1 ? { ...second, likelyExchanges: [] } : retried)), translate, {}, request);
  assert.equal(calls, 2);
  assert.deepEqual(result.groups[0].thingsToSay.map(item => item.card.translation), second.thingsToSay, 'valid sections stay from the first attempt');
  assert.deepEqual(result.groups[0].likelyExchanges.map(exchange => exchange.title), second.likelyExchanges.map(exchange => exchange.title));
  assert.deepEqual(result.flags, []);

  calls = 0;
  result = await run(async () => { calls++; return reply(raw({ ...second, likelyExchanges: [] })); }, translate, {}, request);
  assert.equal(calls, 2);
  assert.deepEqual(result.groups[0].likelyExchanges, []);
  assert.deepEqual(result.flags, [{ code: 'section-missing', groupIndex: 0, section: 'likelyExchanges' }]);

  const empty = { ...second, thingsToSay: [], likelyExchanges: [], exampleConversation: [] };
  await assert.rejects(run(async () => reply(raw(empty)), translate, {}, request), error => error.status === 502);
});

test('consecutive turns by one speaker are kept and flagged through to the wire response', async () => {
  const topic = structuredClone(second);
  topic.likelyExchanges[0].lines = [{ speaker: 'partner', text: ['One moment.'] }, { speaker: 'partner', text: ['Here it is.'] }];
  topic.exampleConversation = [{ speaker: 'you', text: 'Is this fish?' }, { speaker: 'you', text: 'I do not eat fish.' }];
  const generated = validateGenerationResponse(JSON.stringify(raw(topic)), topic.title);
  assert.equal(generated.failureLevel, 1);
  assert.deepEqual(generated.topic.likelyExchanges, topic.likelyExchanges);
  const result = await run(async () => reply(raw(topic)), async () => reply(secondTranslation), {}, { ...input, checklist: [topic.title] });
  assert.deepEqual(result.groups[0].likelyExchanges[0].lines.map(line => line.speaker), ['partner', 'partner']);
  assert.deepEqual(result.groups[0].exampleConversation.map(line => line.speaker), ['you', 'you']);
  assert.deepEqual(result.flags.map(flag => flag.code), ['speaker-repeated', 'speaker-repeated']);
});

test('continuations with semantic branch mismatches remain non-blocking', () => {
  const topic = structuredClone(first);
  topic.likelyExchanges[0].lines[2].text = ['When will boards be available again?'];
  assert.deepEqual(normalized(topic).likelyExchanges, topic.likelyExchanges);
});

test('maximum sections preserve every option and family member through translation', () => {
  const topic = {
    title: 'Maximum', thingsToSay: Array.from({ length: 8 }, (_, i) => `Need ${i}`),
    words: Array.from({ length: 4 }, (_, family) => ({ title: `Choices ${family}`, items: Array.from({ length: 6 }, (_, i) => `Word ${family} ${i}`) })),
    likelyExchanges: Array.from({ length: 4 }, (_, exchange) => ({ title: `Exchange ${exchange}`, lines: Array.from({ length: 4 }, (_, turn) => ({ speaker: turn % 2 ? 'partner' : 'you', text: Array.from({ length: 3 }, (_, option) => `Response ${exchange} ${turn} ${option}`) })) })),
    exampleConversation: Array.from({ length: 10 }, (_, i) => ({ speaker: i % 2 ? 'partner' : 'you', text: `Line ${i}` })),
  };
  const source = flattenTopic(topic);
  const translated = { phrases: source.phrases.map((_, i) => `Frase ${i}`), words: source.words.map((_, i) => ({ target: `palabra ${i}`, partOfSpeech: 'noun', senseKey: `word-${i}` })) };
  const group = assemble(topic, translated).groups[0];
  const phrases = [...group.thingsToSay, ...group.likelyExchanges.flatMap(exchange => exchange.lines.flatMap(line => line.responses)), ...group.exampleConversation];
  assert.deepEqual(phrases.map(item => item.card.translation), source.phrases);
  assert.deepEqual(phrases.map(item => item.card.text), translated.phrases);
  assert.deepEqual(group.words.flatMap(family => family.items).map(item => item.card.text), translated.words.map(item => item.target));
});

test('invalid source indexes and surfaces drop only evidence and flag flattened word indexes', () => {
  for (const source of [
    { phraseIndex: 1, surface: 'depósito', occurrence: 0 },
    { phraseIndex: 99, surface: 'depósito', occurrence: 0 },
    { phraseIndex: -1, surface: 'depósito', occurrence: 0 },
    { phraseIndex: 0.5, surface: 'depósito', occurrence: 0 },
    { phraseIndex: 0, surface: 'depósito', occurrence: 1 },
    { phraseIndex: 0, surface: 'depósito[x]', occurrence: 0 },
    { phraseIndex: 0, surface: ' ', occurrence: 0 },
    { phraseIndex: 0, surface: 'depósito', occurrence: 0, extra: true }, null,
  ]) {
    const translation = structuredClone(firstTranslation);
    translation.words[2].source = source;
    const result = assemble(first, translation);
    assert.equal(Object.hasOwn(result.groups[0].words[0].items[2], 'sources'), false);
    assert.deepEqual(result.flags, [{ code: 'vocab-source-missing', groupIndex: 0, wordIndex: 2, reason: 'unresolved' }]);
  }
  const withoutSource = structuredClone(firstTranslation);
  delete withoutSource.words[2].source;
  assert.deepEqual(assemble(first, withoutSource).flags, []);
});

test('overlapping source matches are counted and UTF-16 surrogate boundaries are protected', () => {
  const topic = { ...second, thingsToSay: ['Laugh.'], words: [{ title: 'Reactions', items: ['laugh', 'cry'] }] };
  const translated = { phrases: ['哈[hā]哈[hā]哈[hā]！', '你[nǐ]好[hǎo]！', '好[hǎo]！', '你[nǐ]好[hǎo]！', '好[hǎo]！'], words: [{ target: '哈[hā]哈[hā]', partOfSpeech: 'verb', senseKey: 'laugh', source: { phraseIndex: 0, surface: '哈哈', occurrence: 1 } }, { target: '哭[kū]', partOfSpeech: 'verb', senseKey: 'cry' }] };
  assert.deepEqual(assemble(topic, translated, 'zh').groups[0].words[0].items[0].sources[0].span, { start: 1, end: 3 });
  const split = structuredClone(translated);
  split.phrases[0] = '😀a';
  split.words[0].source = { phraseIndex: 0, surface: '\ude00a', occurrence: 0 };
  assert.equal(assemble(topic, split, 'zh').flags[0].reason, 'unresolved');
});

test('strict translations reject count mismatch, unknown fields and incomplete dictionary readings', () => {
  for (const invalid of [
    { ...firstTranslation, phrases: [] }, { ...firstTranslation, words: [] },
    { ...firstTranslation, lineScores: [5] }, { ...firstTranslation, essentials: [] },
    { ...firstTranslation, phraseRomanizations: ['bad'] },
    { ...firstTranslation, words: [{ target: 'tabla' }, ...firstTranslation.words.slice(1)] },
  ]) assert.throws(() => validateTranslationResponse(JSON.stringify(invalid), first, 'es'));
  const invalidHan = { phrases: Array(5).fill('はい。'), words: [{ target: '食べる', partOfSpeech: 'verb', senseKey: 'eat' }, { target: 'のむ', partOfSpeech: 'verb', senseKey: 'drink' }] };
  assert.throws(() => validateTranslationResponse(JSON.stringify(invalidHan), { ...second, words: [{ title: 'Actions', items: ['eat', 'drink'] }] }, 'ja'), /annotate every dictionary-form Han/);
});

test('Japanese romanizations remain aligned across every phrase and family with per-array fallback', () => {
  const topic = { ...second, thingsToSay: ['I eat.'], words: [{ title: 'Actions', items: ['eat', 'drink'] }] };
  const japanese = { phrases: ['食[た]べます。', 'はい。', 'いいえ。', 'はい。', 'いいえ。'], words: [{ target: '食[た]べる', partOfSpeech: 'verb', senseKey: 'eat' }, { target: '飲[の]む', partOfSpeech: 'verb', senseKey: 'drink' }], phraseRomanizations: ['Tabemasu.', 'Hai.', 'Iie.', 'Hai.', 'Iie.'], wordRomanizations: ['taberu', 'nomu'] };
  const good = assemble(topic, japanese, 'ja').groups[0];
  assert.equal(good.thingsToSay[0].card.romanization, 'Tabemasu.');
  assert.equal(good.likelyExchanges[0].lines[0].responses[0].card.romanization, 'Hai.');
  assert.equal(good.words[0].items[1].card.romanization, 'nomu');
  const shifted = assemble(topic, { ...japanese, phraseRomanizations: ['WRONG'] }, 'ja').groups[0];
  assert.deepEqual(shifted.exampleConversation.map(item => item.card.romanization), ['Hai.', 'Iie.']);
  assert.equal(shifted.thingsToSay[0].card.romanization, 'Tabemasu.');
  const unreadable = assemble(topic, { ...japanese, phrases: ['私です。', ...japanese.phrases.slice(1)], phraseRomanizations: ['私です', ...japanese.phraseRomanizations.slice(1)] }, 'ja').groups[0];
  assert.equal(unreadable.thingsToSay[0].card.text, '私です。');
  assert.equal(Object.hasOwn(unreadable.thingsToSay[0].card, 'romanization'), false);
});

test('native Ukrainian cards preserve Cyrillic without fabricated readings', () => {
  const result = assemble(second, { phrases: ['Я не їм риби.', 'Це риба?', 'Так.', 'Це вам?', 'Ні.'], words: [] }, 'uk');
  assert.equal(result.groups[0].thingsToSay[0].card.text, 'Я не їм риби.');
  assert.equal(Object.hasOwn(result.groups[0].thingsToSay[0].card, 'reading'), false);
  assert.equal(Object.hasOwn(result.groups[0].exampleConversation[0].card, 'romanization'), false);
});

test('exhausted generation prevents all translation and cancels outstanding topic calls', async () => {
  let calls = 0, translated = 0, cancelled = false;
  await assert.rejects(run(async (_prompt, { signal }) => {
    if (++calls !== 2) return reply('{bad');
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { cancelled = true; reject(signal.reason); }, { once: true }));
  }, async () => { translated++; return reply(secondTranslation); }), error => error.status === 502);
  assert.equal(translated, 0);
  assert.equal(cancelled, true);
});

test('exhausted translation fails the whole request and cancels unfinished siblings', async () => {
  let cancelled = false;
  await assert.rejects(run(healthyGeneration(), async (prompt, { signal }) => {
    if (data(prompt).topic.thingsToSay[0] === first.thingsToSay[0]) return reply('{bad');
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { cancelled = true; reject(signal.reason); }, { once: true }));
  }), error => error.status === 502);
  assert.equal(cancelled, true);
});

const rateLimit = () => Object.assign(new Error('quota'), { status: 429 });

test('without a fallback, a 429 backs off outside the call timeout, retries and costs nothing', async () => {
  let attempts = 0;
  const request = { ...input, checklist: [second.title] };
  const result = await run(async () => {
    if (++attempts === 1) throw rateLimit();
    return reply(raw(second));
  }, async () => reply(secondTranslation), { timeoutMs: 40, retryDelaysMs: [100], generationFallbackBackendName: null }, request);
  assert.equal(attempts, 2);
  assert.equal(result.groups[0].likelyExchanges[0].lines[1].responses[0].card.text, 'Sí.');
  assert.equal(result.usage.costUsd, 2 * computeCostUsd(backendName, { inputTokens: 10, outputTokens: 5 }));
});

test('a topic stops at three provider calls per stage, whatever mix of rate limits and bad replies', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const request = { ...input, checklist: [second.title] };
  const options = { retryDelaysMs: [1, 1, 1, 1] };
  const busy = error => error.status === 503 && error.code === 'PROVIDER_BUSY' && error.retryAfterSeconds > 0;

  let calls = 0;
  await assert.rejects(run(healthyGeneration([second]), async () => { calls++; throw rateLimit(); }, options, request), busy);
  assert.equal(calls, 3);

  // Two rate limits leave one call: its unreadable reply has no call left for the bad-reply retry.
  calls = 0;
  await assert.rejects(run(healthyGeneration([second]), async () => {
    if (++calls < 3) throw rateLimit();
    return reply('{bad');
  }, options, request), error => error.status === 502);
  assert.equal(calls, 3);

  // The fallback is the rate-limit retry: when it is refused too, the topic fails without backoff.
  let primary = 0, fallback = 0;
  await assert.rejects(run(async () => { primary++; throw rateLimit(); }, async () => { fallback++; throw rateLimit(); }, options, request), busy);
  assert.deepEqual([primary, fallback], [1, 1]);

  // Primary 429, unreadable fallback reply, primary 429: the third call is spent, so no second fallback.
  primary = 0; fallback = 0;
  await assert.rejects(run(async () => { primary++; throw rateLimit(); }, async () => { fallback++; return reply('{bad'); }, options, request), busy);
  assert.deepEqual([primary, fallback], [2, 1]);
});

test('refused providers reach the client as 503 with Retry-After', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const req = new EventEmitter(); req.body = { ...input, checklist: [second.title] };
  const res = new EventEmitter();
  const headers = {};
  let status, body;
  res.setHeader = (name, value) => { headers[name] = value; };
  res.status = code => { status = code; return res; };
  res.json = value => { body = value; return res; };
  const refuse = async () => { throw rateLimit(); };
  await handlePhrasebook(req, res, { [generationBackendName]: refuse, [backendName]: refuse }, { backendName, generationBackendName });
  assert.equal(status, 503);
  assert.equal(body.code, 'PROVIDER_BUSY');
  assert.equal(headers['Retry-After'], String(body.retryAfterSeconds));
});

test('client disconnect cancels the generation queue and removes response listeners', async () => {
  const req = new EventEmitter(); req.body = input;
  const res = new EventEmitter(); res.status = () => res; res.json = () => res; res.writableEnded = false;
  let cancelled = 0, started;
  const ready = new Promise(resolve => { started = resolve; });
  const pending = handlePhrasebook(req, res, {
    [generationBackendName]: async (_prompt, { signal }) => {
      started();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { cancelled++; reject(signal.reason); }, { once: true }));
    }, [backendName]: healthyTranslation,
  }, { backendName, generationBackendName });
  await ready;
  res.emit('close');
  await pending;
  assert.equal(cancelled, 2);
  assert.equal(res.listenerCount('close'), 0);
});

test('the overall deadline aborts work and unknown timeout charges are not reported as zero', async (t) => {
  const logs = [];
  t.mock.method(console, 'log', line => logs.push(JSON.parse(line)));
  let cancelled = 0;
  await assert.rejects(run(async (_prompt, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => { cancelled++; reject(signal.reason); }, { once: true })), healthyTranslation, { deadlineMs: 10 }), error => error.status === 502);
  assert.equal(cancelled, 2);
  assert.equal(logs.find(entry => entry.route === 'phrasebook:failed').costUsd, null);
});

test('mixed-model usage sums each reported or estimated price independently', async () => {
  const result = await run(async () => reply(raw(second), 'deepseek/deepseek-v4.1-flash', { inputTokens: 100, outputTokens: 50, costUsd: 0.01 }), async () => reply(secondTranslation), {}, { ...input, checklist: [second.title] });
  assert.equal(result.usage.model, 'deepseek/deepseek-v4.1-flash + gemini-3.5-flash-lite');
  assert.equal(result.usage.inputTokens, 110);
  assert.equal(result.usage.outputTokens, 55);
  assert.equal(result.usage.costUsd, 0.01 + computeCostUsd(backendName, { inputTokens: 10, outputTokens: 5 }));
  const unknown = await run(async () => reply(raw(second), 'unknown'), async () => reply(secondTranslation), {}, { ...input, checklist: [second.title] });
  assert.equal(unknown.usage.costUsd, null);
});

test('failed replies retain their actual usage across bounded rate-limit retry', async () => {
  let calls = 0;
  const result = await run(async () => {
    if (++calls === 1) throw Object.assign(new Error('rate limited'), { status: 429, reply: { model: 'deepseek/deepseek-v4.1-flash', usage: { inputTokens: 3, outputTokens: 2, costUsd: 0.02 } } });
    return reply(raw(second), 'deepseek/deepseek-v4.1-flash', { inputTokens: 10, outputTokens: 5, costUsd: 0.01 });
  }, async () => reply(secondTranslation), { retryDelaysMs: [1], generationFallbackBackendName: null }, { ...input, checklist: [second.title] });
  assert.equal(result.usage.inputTokens, 23);
  assert.equal(result.usage.costUsd, 0.03 + computeCostUsd(backendName, { inputTokens: 10, outputTokens: 5 }));
});

test('a rate-limited primary hands only that topic to the fallback, with the same request, schema and reasoning', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const request = { ...input, checklist: ['First', 'Second'] };
  const primaryCalls = [];
  const fallbackCalls = [];
  const expectGenerationOptions = (options) => {
    assert.deepEqual(options.responseJsonSchema, buildGenerationResponseJsonSchema());
    assert.equal(options.reasoning, 'minimal');
  };
  const result = await run(async (prompt, options) => {
    expectGenerationOptions(options);
    primaryCalls.push(data(prompt).topic);
    if (data(prompt).topic === 'First') throw Object.assign(new Error('quota'), { status: 429 });
    return reply(raw(second), 'deepseek/deepseek-v4.1-flash');
  }, async (prompt, options) => {
    if (!isGeneration(prompt)) return healthyTranslation(prompt);
    expectGenerationOptions(options);
    fallbackCalls.push(data(prompt));
    return reply(raw(first));
  }, { retryDelaysMs: [60000] }, request);
  // One primary attempt per topic: the 429 does not wait out the primary's backoff.
  assert.deepEqual(primaryCalls.sort(), ['First', 'Second']);
  assert.deepEqual(fallbackCalls, [{ seed: input.seed, language: 'es', ability: 'basics', answers: {}, topic: 'First', otherTopics: ['Second'] }]);
  assert.deepEqual(result.groups.map(group => group.title), ['First', 'Second']);
  assert.equal(result.groups[0].thingsToSay[0].card.text, firstTranslation.phrases[0]);
  assert.equal(result.usage.model, 'deepseek/deepseek-v4.1-flash + gemini-3.5-flash-lite');

  let fallbackGenerations = 0;
  await assert.rejects(run(async () => { throw Object.assign(new Error('upstream down'), { status: 503 }); }, async (prompt) => {
    if (isGeneration(prompt)) fallbackGenerations++;
    return healthyTranslation(prompt);
  }), error => error.status === 502);
  assert.equal(fallbackGenerations, 0, 'only a rate limit moves a topic to the fallback');
});

test('request parsing bounds topics while preserving safe answer keys and ability normalization', () => {
  const answers = JSON.parse('{"__proto__":"literal answer"}');
  const parsed = parsePhrasebookRequest({ ...input, answers, ability: 'advanced' });
  assert.equal(parsed.value.answers.__proto__, 'literal answer');
  assert.equal(parsed.value.ability, 'basics');
  for (const checklist of [[], Array(7).fill('Topic'), [' '], ['a'.repeat(121)]]) assert.ok(parsePhrasebookRequest({ ...input, checklist }).error);
  assert.ok(parsePhrasebookRequest({ ...input, checklist: Array(6).fill('Topic') }).value);
  for (const ability of ['none', 'basics', 'conversational']) assert.equal(parsePhrasebookRequest({ ...input, ability }).value.ability, ability);
  assert.ok(parsePhrasebookRequest({ ...input, llm: 'client-choice' }).error);
});
