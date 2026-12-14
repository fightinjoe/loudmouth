'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  handlePhraseBreakdown,
  validatePhraseBreakdownResponse,
} = require('../phrase-breakdown');
const { buildPhraseBreakdownPrompt } = require('../phrase-breakdown/prompt');
const { validateBreakdownResponse } = require('../schema');

const BACKEND = 'gemini-3.5-flash-lite';
process.env.LLM_BACKEND_DEFAULT = BACKEND;

function makeRes() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  };
}

function request(lang, text, translation, fields = {}) {
  return {
    schemaVersion: 2,
    source: { snapshot: { lang, text, translation }, ...fields.source },
    ...(fields.context === undefined ? {} : { context: fields.context }),
  };
}

function word(surface, text, translation, fields = {}) {
  return {
    surface,
    occurrence: fields.occurrence ?? 0,
    text,
    translation,
    partOfSpeech: fields.partOfSpeech ?? 'expression',
    senseKey: fields.senseKey ?? 'example-concept',
    ...(fields.reading === undefined ? {} : { reading: fields.reading }),
    ...(fields.romanization === undefined ? {} : { romanization: fields.romanization }),
  };
}

function chunk(text, words = [], equivalentWordIndex = null, fields = {}) {
  return {
    text,
    gloss: fields.gloss ?? text,
    role: fields.role ?? 'meaning unit',
    explanation: fields.explanation ?? `Explains ${text}.`,
    equivalentWordIndex,
    words,
  };
}

function reply(data, model = BACKEND) {
  return {
    text: JSON.stringify(data),
    model,
    usage: { inputTokens: 120, outputTokens: 80 },
  };
}

test('rejects old, malformed, unknown, and client-selected request fields before calling the model', async () => {
  const invalidBodies = [
    null,
    [],
    {},
    { language: 'es', text: 'sí', translation: 'yes' },
    request('es', 'sí', 'yes', { source: { extra: true } }),
    { ...request('es', 'sí', 'yes'), schemaVersion: 1 },
    { ...request('es', 'sí', 'yes'), llm: 'claude' },
    request('es', 'sí', 'yes', { context: { speaker: 'narrator' } }),
    request('es', 'sí', 'yes', { context: { groupTitle: 'x'.repeat(501) } }),
    request('es', 'sí', 'yes', {
      context: { generation: { seed: 'meal', ability: 'expert', answers: {} } },
    }),
  ];
  for (const body of invalidBodies) {
    const res = makeRes();
    await handlePhraseBreakdown({ body }, res, {
      [BACKEND]: () => assert.fail('must not call provider'),
    });
    assert.equal(res.statusCode, 400);
  }
});

test('sends only the exact source snapshot and active context to the model', () => {
  const body = request('ja', '猫です。', 'It is a cat.', {
    source: { ref: { cardId: 'card-1', occurrenceId: 'occurrence-1' } },
    context: {
      generation: { seed: 'pets', ability: 'basics', answers: { Audience: 'friends' } },
      groupTitle: 'Introductions',
      speaker: 'partner',
    },
  });
  const prompt = buildPhraseBreakdownPrompt(body);
  const task = JSON.parse(prompt.input);
  assert.deepEqual(task, { source: body.source.snapshot, context: body.context });
  assert.equal(prompt.input.includes('card-1'), false);
  assert.equal(prompt.input.includes('occurrence-1'), false);
  assert.equal(Object.hasOwn(task, 'schemaVersion'), false);
});

test('derives ordered UTF-16 chunk and repeated-word spans using explicit occurrences', () => {
  const body = request('zh', '哈哈，哈哈！', 'Ha ha, ha ha!');
  const reading = [['哈哈', 'hā hā']];
  const result = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [
      chunk('哈哈', [word('哈哈', '哈哈', 'ha ha', {
        partOfSpeech: 'expression', senseKey: 'laughter', reading,
      })], 0),
      chunk('哈哈', [word('哈哈', '哈哈', 'ha ha', {
        partOfSpeech: 'expression', senseKey: 'laughter', reading,
      })], 0),
    ],
  }), body);

  assert.deepEqual(result.chunks.map(({ start, end, text }) => ({ start, end, text })), [
    { start: 0, end: 2, text: '哈哈' },
    { start: 3, end: 5, text: '哈哈' },
  ]);
  assert.deepEqual(result.chunks.map((value) => value.words[0].sources[0].span), [
    { start: 0, end: 2 },
    { start: 3, end: 5 },
  ]);
  assert.deepEqual(result.chunks.map((value) => value.target), [
    { kind: 'word', index: 0 },
    { kind: 'word', index: 0 },
  ]);

  const overlaps = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('哈哈', [
      word('哈', '哈', 'ha', {
        occurrence: 0, partOfSpeech: 'interjection', senseKey: 'laugh-syllable',
        reading: [['哈', 'hā']],
      }),
      word('哈', '哈', 'ha', {
        occurrence: 1, partOfSpeech: 'interjection', senseKey: 'laugh-syllable',
        reading: [['哈', 'hā']],
      }),
    ])],
  }), request('zh', '哈哈', 'Ha ha'));
  assert.deepEqual(overlaps.chunks[0].words.map((value) => value.sources[0].span), [
    { start: 0, end: 1 },
    { start: 1, end: 2 },
  ]);
});

test('requires complete ordered meaningful coverage and rejects surrogate-pair splits', () => {
  const spanish = request('es', 'abc', 'abc');
  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('a'), chunk('c')],
  }), spanish), /uncovered/);
  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('a'), chunk('a')],
  }), request('es', 'a', 'a')), /does not occur/);

  const emoji = request('ja', '😀!', 'Smile!');
  const valid = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('😀', [word('😀', '😀', 'smile', {
      partOfSpeech: 'expression', senseKey: 'smile-symbol', reading: [['😀', null]],
    })], 0)],
  }), emoji);
  assert.deepEqual(
    { start: valid.chunks[0].start, end: valid.chunks[0].end },
    { start: 0, end: 2 },
  );
  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('\uDE00')],
  }), emoji), /surrogate pair/);
});

test('removes source-aligned punctuation-only chunks but never turns them into targets', () => {
  const punctuation = (text) => ({
    text,
    gloss: '',
    role: '',
    explanation: '',
    equivalentWordIndex: null,
    words: [],
  });
  const result = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('Hola'), punctuation(','), chunk('mundo'), punctuation('!')],
  }), request('es', 'Hola,mundo!', 'Hello, world!'));
  assert.deepEqual(result.chunks.map(({ start, end, text }) => ({ start, end, text })), [
    { start: 0, end: 4, text: 'Hola' },
    { start: 5, end: 10, text: 'mundo' },
  ]);

  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('Hola'), { ...punctuation('!'), words: [word('!', '!', 'exclamation')] }],
  }), request('es', 'Hola!', 'Hello!')), /punctuation-only/);
  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [punctuation('!?')],
  }), request('es', '!?', 'Punctuation')), /must contain content other than punctuation or whitespace/);
});

test('assembles a Word target only for explicit same-form lexical equivalence', () => {
  const body = request('es', 'caluroso', 'hot');
  const result = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('caluroso', [word('caluroso', 'caluroso', 'hot', {
      partOfSpeech: 'adjective', senseKey: 'high-temperature',
    })], 0, { gloss: 'hot', role: 'adjective', explanation: 'Describes warm weather.' })],
  }), body);
  assert.deepEqual(result.chunks[0].target, { kind: 'word', index: 0 });
  assert.equal(result.chunks[0].words[0].card.type, 'word');
  assert.deepEqual(result.chunks[0].words[0].sources[0], {
    snapshot: body.source.snapshot,
    span: { start: 0, end: 8 },
  });

  const differentDictionaryForm = JSON.stringify({
    chunks: [chunk('caluroso', [word('caluroso', 'calor', 'heat', {
      partOfSpeech: 'noun', senseKey: 'heat',
    })], 0)],
  });
  const distinct = validatePhraseBreakdownResponse(differentDictionaryForm, body).chunks[0];
  assert.equal(distinct.target.kind, 'chunk');
  assert.equal(distinct.target.card.text, 'caluroso');
  assert.equal(distinct.words[0].card.text, 'calor');
});

test('a null claim still selects a Word that is exactly the chunk, so the same item is not shown twice', () => {
  const body = request('zh', '见到你们。', 'See you.');
  const result = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [
      // Real reply shape (2026-12-10): equivalentWordIndex null, though each chunk is exactly its Word.
      chunk('见到', [word('见到', '见到', 'to see', { reading: [['见', 'jiàn'], ['到', 'dào']], senseKey: 'see' })], null),
      chunk('你们。', [
        word('你', '你', 'you', { reading: [['你', 'nǐ']], senseKey: 'you-singular' }),
        word('你们', '你们', 'you', { reading: [['你', 'nǐ'], ['们', 'men']], senseKey: 'you-plural' }),
      ], null),
    ],
  }), body);
  assert.deepEqual(result.chunks.map((item) => item.target), [{ kind: 'word', index: 0 }, { kind: 'word', index: 1 }]);

  // Partial coverage, inflection and missing evidence keep the contextual Chunk.
  const japanese = request('ja', '肉も食べません', 'I eat neither meat');
  const chunks = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [
      chunk('肉も', [word('肉', '肉', 'meat', { reading: [['肉', 'にく']] })], null),
      chunk('食べません', [word('食べ', '食べる', 'to eat', { reading: [['食', 'た'], ['べる', null]] })], null),
    ],
  }), japanese).chunks;
  assert.deepEqual(chunks.map((item) => item.target.kind), ['chunk', 'chunk']);
  const unsourced = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('见到你们。', [{ ...word('见到你们', '见到你们', 'see you', { reading: [['见', 'jiàn'], ['到', 'dào'], ['你', 'nǐ'], ['们', 'men']] }), surface: undefined, occurrence: undefined }], null)],
  }), body).chunks[0];
  assert.equal(unsourced.target.kind, 'chunk');
});

test('preserves an unaccented Spanish source and accented dictionary Word when equivalence is false', async () => {
  const body = request('es', 'Las tablas se ven un poco des niveladas aqui.', 'The boards look a bit uneven here.', {
    source: { ref: { cardId: 'boards', occurrenceId: 'boards-line' } },
  });
  const raw = {
    chunks: [
      chunk('Las tablas '),
      chunk('se ven '),
      chunk('un poco '),
      chunk('des niveladas '),
      chunk('aqui.', [word('aqui', 'aquí', 'here', {
        partOfSpeech: 'adverb', senseKey: 'here',
      })], 0, { gloss: 'here', role: 'locative adverb', explanation: 'Indicates the location.' }),
    ],
  };
  const res = makeRes();
  await handlePhraseBreakdown({ body }, res, { [BACKEND]: async () => reply(raw) });
  assert.equal(res.statusCode, 200);
  const here = res.body.chunks[4];
  const start = body.source.snapshot.text.indexOf('aqui');
  assert.deepEqual(here.target, {
    kind: 'chunk',
    card: {
      type: 'chunk', lang: 'es', text: 'aqui.', translation: 'here',
      source: { ...body.source, span: { start, end: start + 5 } },
      role: 'locative adverb', explanation: 'Indicates the location.',
    },
  });
  assert.equal(here.words[0].card.text, 'aquí');
  assert.deepEqual(here.words[0].sources, [{ ...body.source, span: { start, end: start + 4 } }]);
  assert.deepEqual(res.body.flags, []);
});

test('rejects malformed and out-of-range equivalence indices instead of inventing a target', () => {
  const body = request('es', 'aqui.', 'here');
  for (const index of [undefined, -1, 0.5, '0', 1]) {
    const raw = { chunks: [chunk('aqui.', [word('aqui', 'aquí', 'here')], index)] };
    // The helper defaults undefined to null; explicitly restore the malformed field.
    raw.chunks[0].equivalentWordIndex = index;
    assert.throws(
      () => validatePhraseBreakdownResponse(JSON.stringify(raw), body),
      /equivalentWordIndex/,
    );
  }
});

test('keeps inflection and attached particles as Chunk targets beside dictionary Words', () => {
  const body = request('ja', '肉も魚も食べません。', 'I do not eat meat or fish.');
  const raw = {
    chunks: [
      chunk('肉も', [word('肉', '肉', 'meat', {
        partOfSpeech: 'noun', senseKey: 'animal-flesh-food', reading: [['肉', 'にく']],
      })], null, { gloss: 'meat either', role: 'negative-list item' }),
      chunk('魚も', [word('魚', '魚', 'fish', {
        partOfSpeech: 'noun', senseKey: 'fish-food', reading: [['魚', 'さかな']],
      })], null, { gloss: 'fish either', role: 'negative-list item' }),
      chunk('食べません', [word('食べません', '食べる', 'eat', {
        partOfSpeech: 'verb', senseKey: 'consume-food',
        reading: [['食', 'た'], ['べる', null]],
      })], null, { gloss: 'do not eat', role: 'negative polite predicate' }),
    ],
  };
  const result = validatePhraseBreakdownResponse(JSON.stringify(raw), body);
  assert.deepEqual(result.chunks.map((value) => value.target.kind), ['chunk', 'chunk', 'chunk']);
  assert.equal(result.chunks[2].words[0].card.text, '食べる');
  assert.equal(result.chunks[2].words[0].card.romanization, 'taberu');
  assert.deepEqual(result.chunks[2].words[0].sources[0].span, { start: 4, end: 9 });
  assert.equal(result.chunks[2].target.card.text, '食べません');
  assert.equal(Object.hasOwn(result.chunks[2].target.card, 'reading'), false);
  assert.deepEqual(result.chunks[2].target.card.source.snapshot, body.source.snapshot);

  const falselyEquivalent = structuredClone(raw);
  falselyEquivalent.chunks[2].equivalentWordIndex = 0;
  const inflected = validatePhraseBreakdownResponse(JSON.stringify(falselyEquivalent), body);
  assert.deepEqual(inflected, result);
  falselyEquivalent.chunks[0].equivalentWordIndex = 0;
  const attached = validatePhraseBreakdownResponse(JSON.stringify(falselyEquivalent), body);
  assert.deepEqual(attached, result);
});

test('retains dictionary Words without guessed evidence when inflection hides their headword', async () => {
  const body = request('ja', '眠くなってきたのかも知れません。', 'They might be getting sleepy.');
  const raw = {
    chunks: [
      chunk('眠くなってきたのかも', [word('眠い', '眠い', 'sleepy', {
        partOfSpeech: 'adjective', senseKey: 'sleepy',
        reading: [['眠', 'ねむ'], ['い', null]], romanization: 'nemui',
      })], null, { gloss: 'it might be that they are starting to get sleepy' }),
      chunk('知れません。', [word('知れません', '知れる', 'be known', {
        partOfSpeech: 'verb', senseKey: 'be-known',
        reading: [['知', 'し'], ['れる', null]], romanization: 'shireru',
      })], null, { gloss: 'may be' }),
    ],
  };
  const res = makeRes();
  let calls = 0;
  await handlePhraseBreakdown({ body }, res, {
    [BACKEND]: async () => { calls += 1; return reply(raw); },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(calls, 1);
  const sleepy = res.body.chunks[0].words[0];
  assert.equal(sleepy.card.text, '眠い');
  assert.deepEqual(sleepy.card.reading, [['眠', 'ねむ'], ['い', null]]);
  assert.equal(sleepy.card.romanization, 'nemui');
  assert.equal(Object.hasOwn(sleepy, 'sources'), false);
  assert.deepEqual(res.body.flags, [{
    code: 'word-source-missing', chunkIndex: 0, wordIndex: 0, reason: 'unresolved',
  }]);
  assert.deepEqual(res.body.chunks.map(value => value.target.kind), ['chunk', 'chunk']);
  const start = body.source.snapshot.text.indexOf('知れません');
  assert.deepEqual(res.body.chunks[1].words[0].sources[0].span, {
    start, end: start + '知れません'.length,
  });
  assert.equal(res.body.chunks[0].target.card.source.snapshot.text, body.source.snapshot.text);
});

test('omits unresolved optional hints without weakening Word content or equivalence validation', () => {
  const body = request('es', 'comí, comí', 'I ate, I ate');
  const lexical = { text: 'comer', translation: 'eat', partOfSpeech: 'verb', senseKey: 'consume-food' };
  for (const [hint, reason] of [
    [{}, 'omitted'],
    [{ surface: 'comer', occurrence: 0 }, 'unresolved'],
    [{ surface: 'comí', occurrence: 2 }, 'unresolved'],
    [{ surface: 'comí', occurrence: -1 }, 'unresolved'],
    [{ surface: 'comí', occurrence: '0' }, 'unresolved'],
    [{ surface: ' comí', occurrence: 0 }, 'unresolved'],
    [{ surface: '', occurrence: 0 }, 'unresolved'],
    [{ surface: null, occurrence: 0 }, 'unresolved'],
    [{ occurrence: 0 }, 'unresolved'],
    [{ surface: 'comí' }, 'unresolved'],
  ]) {
    const raw = { chunks: [chunk(body.source.snapshot.text, [{ ...lexical, ...hint }])] };
    const result = validatePhraseBreakdownResponse(JSON.stringify(raw), body);
    assert.equal(result.chunks[0].words[0].card.text, 'comer');
    assert.equal(Object.hasOwn(result.chunks[0].words[0], 'sources'), false);
    assert.deepEqual(result.flags, [{
      code: 'word-source-missing', chunkIndex: 0, wordIndex: 0, reason,
    }]);
    raw.chunks[0].words[0].senseKey = '';
    assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify(raw), body), /senseKey/);
  }
  const equivalent = { chunks: [chunk('caluroso', [word('missing', 'caluroso', 'hot')], 0)] };
  const unresolved = validatePhraseBreakdownResponse(
    JSON.stringify(equivalent), request('es', 'caluroso', 'hot'),
  );
  assert.equal(unresolved.chunks[0].target.kind, 'chunk');
  assert.equal(unresolved.chunks[0].target.card.text, 'caluroso');
  assert.equal(unresolved.chunks[0].words[0].card.text, 'caluroso');
  assert.equal(Object.hasOwn(unresolved.chunks[0].words[0], 'sources'), false);
  assert.deepEqual(unresolved.flags, [{
    code: 'word-source-missing', chunkIndex: 0, wordIndex: 0, reason: 'unresolved',
  }]);
});

test('flags returned chunk indices after punctuation removal and omits surrogate-splitting evidence', () => {
  const result = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [
      chunk('!'),
      chunk('😀', [word('\uDE00', 'smile', 'smile')]),
    ],
  }), request('es', '!😀', 'Smile'));
  assert.deepEqual(result.flags, [{
    code: 'word-source-missing', chunkIndex: 0, wordIndex: 0, reason: 'unresolved',
  }]);
  assert.equal(result.chunks[0].start, 1);
  assert.equal(Object.hasOwn(result.chunks[0].words[0], 'sources'), false);
});

test('omits model readings from Spanish and Czech Words while preserving content and evidence', () => {
  for (const [lang, text, translation] of [
    ['es', 'gracias', 'thanks'],
    ['cs', 'díky', 'thanks'],
  ]) {
    const body = request(lang, text, translation);
    for (const reading of [undefined, null, [], [[text, null]]]) {
      const result = validatePhraseBreakdownResponse(JSON.stringify({
        chunks: [chunk(text, [word(text, text, translation, {
          reading, romanization: text,
        })], 0)],
      }), body);
      assert.deepEqual(result.chunks[0].words[0], {
        card: {
          type: 'word', lang, text, translation,
          partOfSpeech: 'expression', senseKey: 'example-concept', romanization: text,
        },
        sources: [{ snapshot: body.source.snapshot, span: { start: 0, end: text.length } }],
      });
      assert.deepEqual(result.chunks[0].target, { kind: 'word', index: 0 });
      assert.deepEqual(result.flags, []);
    }
  }
});

test('still requires nonempty headword-aligned readings for Japanese and Chinese Words', () => {
  for (const lang of ['ja', 'zh']) {
    for (const reading of [undefined, null, [], [[null, null]], [['犬', null]]]) {
      assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
        chunks: [chunk('猫', [word('猫', '猫', 'cat', { reading })])],
      }), request(lang, '猫', 'cat')), /reading/);
    }
  }
  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('々', [word('々', '々', 'repeat', { reading: [[null, null]] })])],
  }), request('ja', '々', 'repeat')), /reading/);
});

test('normalizes empty or null-base readings on non-Han Japanese words and examples without masking mismatches', async () => {
  const body = request('ja', 'それを2つお願いします。', "I'll take two of those, please.");
  for (const emptyReading of [undefined, null, [], [[null, null]], [['', null]]]) {
    const raw = {
      chunks: [
        {
          ...chunk('それを', [
            word('それ', 'それ', 'that', { partOfSpeech: 'pronoun', senseKey: 'that-pronoun', reading: emptyReading }),
            word('を', 'を', 'object marker', { partOfSpeech: 'particle', senseKey: 'object-marker', reading: [[null, null]], romanization: 'o' }),
          ]),
          examples: [
            { text: 'これをください', translation: "I'll take this one, please", reading: emptyReading },
          ],
        },
        chunk('2つ', [
          word('2つ', '二つ', 'two', { partOfSpeech: 'numeral', senseKey: 'number-two-items', reading: [['二', 'ふた'], ['つ', null]] }),
        ]),
        chunk('お願いします。', [
          word('お願いします', 'お願いする', 'please', { partOfSpeech: 'verb', senseKey: 'make-request', reading: [['お', null], ['願', 'ねが'], ['いする', null]] }),
        ]),
      ],
    };
    const res = makeRes();
    await handlePhraseBreakdown({ body }, res, { [BACKEND]: async () => reply(raw) });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.chunks[0].words[0].card.reading, [['それ', null]]);
    assert.equal(res.body.chunks[0].words[0].card.romanization, 'sore');
    assert.deepEqual(res.body.chunks[0].words[1].card.reading, [['を', null]]);
    assert.equal(res.body.chunks[0].words[1].card.romanization, 'o');
    assert.deepEqual(res.body.chunks[0].examples, [{
      text: 'これをください',
      translation: "I'll take this one, please",
      reading: [['これをください', null]],
      romanization: 'korewokudasai',
    }]);
  }

  // Non-empty mismatched readings on non-Han words still fail validation.
  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [chunk('それ', [word('それ', 'それ', 'that', { reading: [['これ', null]] })])],
  }), request('ja', 'それ', 'that')), /reading/);

  // A mismatched example reading (kanji in reading vs kana in text) is still dropped cleanly.
  const dropped = [];
  const withBadExample = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [{
      ...chunk('それを', [
        word('それ', 'それ', 'that', { partOfSpeech: 'pronoun', senseKey: 'that-pronoun', reading: [[null, null]] }),
      ]),
      examples: [{
        text: 'これをください',
        translation: "I'll take this one, please",
        reading: [['これ', null], ['を', null], ['下', 'くだ'], ['さい', null]],
      }],
    }],
  }), request('ja', 'それを', 'that'), dropped);
  assert.deepEqual(withBadExample.chunks[0].words[0].card.reading, [['それ', null]]);
  assert.equal(Object.hasOwn(withBadExample.chunks[0], 'examples'), false);
  assert.equal(dropped.length, 1);
  assert.match(dropped[0], /reading bases must concatenate/);
});

test('validates required Word sense, reading, and exact field boundaries', () => {
  const body = request('ja', '猫です', 'It is a cat');
  const validWord = word('猫', '猫', 'cat', {
    partOfSpeech: 'noun', senseKey: 'domestic-cat', reading: [['猫', 'ねこ']],
  });
  const valid = { chunks: [chunk('猫です', [validWord])] };

  for (const mutate of [
    (value) => { value.chunks[0].words[0].senseKey = 'Cat'; },
    (value) => { value.chunks[0].words[0].reading = [['猫', 'ねこ'], ['x', null]]; },
    (value) => { delete value.chunks[0].words[0].reading; },
    (value) => { value.chunks[0].words[0].snapshot = body.source.snapshot; },
    (value) => { value.chunks[0].learningItems = []; },
  ]) {
    const invalid = structuredClone(valid);
    mutate(invalid);
    assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify(invalid), body));
  }
});

test('omits absent, null, and empty grammar and examples instead of emitting empty keys', () => {
  const body = request('es', 'Hola', 'Hello');
  for (const extras of [{}, { grammar: null, examples: null }, { examples: [] }]) {
    const result = validatePhraseBreakdownResponse(JSON.stringify({
      chunks: [{ ...chunk('Hola'), ...extras }],
    }), body);
    assert.equal(Object.hasOwn(result.chunks[0], 'grammar'), false);
    assert.equal(Object.hasOwn(result.chunks[0], 'examples'), false);
  }
});

test('returns grammar and examples on the validated wire response and drops Spanish example readings', async () => {
  const body = request('es', 'Quiero café', 'I want coffee');
  const grammar = { name: 'querer + noun', note: 'Querer takes the wanted thing as a direct object.' };
  const res = makeRes();
  await handlePhraseBreakdown({ body }, res, {
    [BACKEND]: async () => reply({
      chunks: [{
        ...chunk('Quiero café'),
        grammar,
        examples: [
          { text: 'Quiero agua.', translation: 'I want water.', reading: [['Quiero agua.', null]] },
          { text: 'Quiero un té.', translation: 'I want a tea.', romanization: ' Quiero  un té. ' },
        ],
      }],
    }),
  });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.chunks[0].grammar, grammar);
  assert.deepEqual(res.body.chunks[0].examples, [
    { text: 'Quiero agua.', translation: 'I want water.' },
    { text: 'Quiero un té.', translation: 'I want a tea.', romanization: 'Quiero un té.' },
  ]);
});

test('requires headword-aligned readings for Japanese examples and derives their romanization', async () => {
  const body = request('ja', '猫です', 'It is a cat');
  const reading = [['犬', 'いぬ'], ['です', null]];
  const example = (fields) => ({ text: '犬です', translation: 'It is a dog', reading, ...fields });
  const res = makeRes();
  await handlePhraseBreakdown({ body }, res, {
    [BACKEND]: async () => reply({ chunks: [{ ...chunk('猫です'), examples: [example()] }] }),
  });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.chunks[0].examples, [
    { text: '犬です', translation: 'It is a dog', reading, romanization: 'inudesu' },
  ]);

  for (const [invalid, expected] of [
    [example({ reading: undefined }), /examples\[0\]\.reading is required/],
    [example({ reading: [['犬', 'いぬ']] }), /examples\[0\]\.reading bases must concatenate/],
    [example({ reading: [['犬です', null]] }), /annotate every example Han character/],
    [example({ text: '犬[いぬ]です', reading: [['犬[いぬ]です', null]] }), /inline reading notation/],
  ]) {
    const dropped = [];
    const result = validatePhraseBreakdownResponse(JSON.stringify({
      chunks: [{ ...chunk('猫です'), examples: [invalid] }],
    }), body, dropped);
    assert.equal(Object.hasOwn(result.chunks[0], 'examples'), false);
    assert.equal(dropped.length, 1);
    assert.match(dropped[0], expected);
  }

  assert.throws(() => validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [{ ...chunk('猫です', [word('猫', '猫', 'cat', { reading: [['猫', null]] })]) }],
  }), body), /annotate every dictionary-form Han character/);

  const withCurrency = validatePhraseBreakdownResponse(JSON.stringify({
    chunks: [{
      ...chunk('猫です', [word('猫', '猫', 'cat', { reading: [['猫', 'ねこ']], romanization: 'neko ¥500 / 37°C + 1 = 2' })]),
    }],
  }), body);
  assert.equal(withCurrency.chunks[0].words[0].card.romanization, 'neko ¥500 / 37°C + 1 = 2');
});

test('drops only the malformed grammar or examples and keeps the analysis and the valid examples', () => {
  const body = request('es', 'Hola!', 'Hello!');
  const example = (text) => ({ text, translation: `Means ${text}` });
  const grammar = { name: 'greeting', note: 'A fixed greeting.' };
  const punctuation = {
    text: '!', gloss: '', role: '', explanation: '', equivalentWordIndex: null, words: [],
  };
  const validate = (extras, chunks = [{ ...chunk('Hola'), ...extras }, punctuation]) => {
    const dropped = [];
    const result = validatePhraseBreakdownResponse(JSON.stringify({ chunks }), body, dropped);
    return { chunk: result.chunks[0], dropped };
  };

  for (const [extras, kept, expected] of [
    [{ examples: ['a', 'b', 'c', 'd', 'e'].map(example) }, ['a', 'b', 'c', 'd'], /examples\[4\] exceeds the limit of 4/],
    [{ examples: [example('Hola a todos'), example('Hola a todos')] }, ['Hola a todos'], /examples\[1\]\.text duplicates/],
    [{ examples: [{ ...example('Hola a todos'), note: 'extra' }, example('Buenas')] }, ['Buenas'], /examples\[0\]\.note is not allowed/],
    [{ examples: [{ text: 'Hola a todos' }] }, undefined, /examples\[0\]\.translation must be a nonblank string/],
    [{ examples: 'Hola a todos' }, undefined, /examples must be null or an array/],
  ]) {
    const result = validate(extras);
    assert.deepEqual(result.chunk.examples?.map(({ text }) => text), kept);
    assert.equal(result.dropped.length, 1);
    assert.match(result.dropped[0], expected);
  }

  for (const [extras, expected] of [
    [{ grammar: { ...grammar, name: ' ' } }, /grammar\.name must be a nonblank string/],
    [{ grammar: { ...grammar, level: 'A1' } }, /grammar\.level is not allowed/],
    [{ grammar: 'greeting' }, /grammar must be an object or null/],
  ]) {
    const result = validate({ ...extras, examples: [example('Buenas')] });
    assert.equal(Object.hasOwn(result.chunk, 'grammar'), false);
    assert.deepEqual(result.chunk.examples, [example('Buenas')]);
    assert.match(result.dropped[0], expected);
  }

  const result = validate({}, [chunk('Hola'), { ...punctuation, grammar, examples: [example('Hola a todos')] }]);
  assert.equal(result.chunk.text, 'Hola');
  assert.deepEqual(result.dropped.map((reason) => reason.replace(/^chunks\[\d+\] /, '')), [
    'is punctuation-only, so its grammar was dropped',
    'is punctuation-only, so its examples was dropped',
  ]);
});

test('serves an analysis whose examples were all dropped and logs only their count', async () => {
  const body = request('ja', '猫です', 'It is a cat');
  const lines = [];
  const original = { warn: console.warn, log: console.log };
  console.warn = (line) => lines.push(line);
  console.log = (line) => lines.push(line);
  const res = makeRes();
  try {
    await handlePhraseBreakdown({ body }, res, {
      [BACKEND]: async () => reply({
        chunks: [{ ...chunk('猫です'), examples: [{ text: '犬です', translation: 'It is a dog' }] }],
      }),
    });
  } finally {
    Object.assign(console, original);
  }
  assert.equal(res.statusCode, 200);
  assert.equal(Object.hasOwn(res.body.chunks[0], 'examples'), false);
  const events = lines.map((line) => JSON.parse(line));
  assert.deepEqual(
    events.find((event) => event.event === 'breakdown_extras_dropped'),
    { severity: 'WARNING', event: 'breakdown_extras_dropped', route: 'phrase-breakdown', llm: BACKEND, count: 1, failureLevel: 1 },
  );
  assert.equal(events.find((event) => event.event === 'usage').failureLevel, 1);
});

test('keeps and flags Chinese Words and examples whose readings miss a syllable, and logs only the count', async () => {
  const body = request('zh', '很高兴见到你。', 'Glad to see you.', {
    source: { snapshot: {
      lang: 'zh', text: '很高兴见到你。', translation: 'Glad to see you.',
      // The phrasebook's own defect: 高 has no syllable. Source readings are not the breakdown's to flag.
      reading: [['很高', 'hěn'], ['兴', 'xìng'], ['见', 'jiàn'], ['到', 'dào'], ['你', 'nǐ'], ['。', null]],
    } },
  });
  const lines = [];
  const original = { warn: console.warn, log: console.log };
  console.warn = (line) => lines.push(line);
  console.log = (line) => lines.push(line);
  const res = makeRes();
  try {
    await handlePhraseBreakdown({ body }, res, {
      [BACKEND]: async () => reply({ chunks: [
        {
          ...chunk('很高兴', [
            word('高兴', '高兴', 'happy', { reading: [['高兴', 'gāo']], senseKey: 'happy' }),
            word('很', '很', 'very', { reading: [['很', 'hěn']], senseKey: 'very' }),
          ]),
          examples: [
            { text: '很好。', translation: 'Very good.', reading: [['很', 'hěn'], ['好', 'hǎo'], ['。', null]] },
            { text: '谢谢。', translation: 'Thanks.', reading: [['谢谢', 'xiè'], ['。', null]] },
          ],
        },
        chunk('见到你', [word('见到', '见到', 'to see', { reading: [['见到', 'jiàndào']], senseKey: 'see' })]),
      ] }),
    });
  } finally {
    Object.assign(console, original);
  }
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.chunks[0].words.length, 2);
  assert.equal(res.body.chunks[0].examples.length, 2);
  assert.deepEqual(res.body.flags, [
    { code: 'reading-mismatch', chunkIndex: 0, wordIndex: 0 },
    { code: 'reading-mismatch', chunkIndex: 0, exampleIndex: 1 },
  ]);
  const events = lines.map((line) => JSON.parse(line));
  assert.deepEqual(
    events.find((event) => event.event === 'breakdown_reading_mismatch'),
    { severity: 'WARNING', event: 'breakdown_reading_mismatch', route: 'phrase-breakdown', llm: BACKEND, count: 2, failureLevel: 1 },
  );
  assert.equal(events.find((event) => event.event === 'usage').failureLevel, 1);
  // A cached response from before the flag stays valid; a flag on a correct reading or a repeat does not.
  assert.doesNotThrow(() => validateBreakdownResponse({ ...res.body, flags: [] }, body));
  for (const flags of [
    [{ code: 'reading-mismatch', chunkIndex: 0, wordIndex: 1 }],
    [{ code: 'reading-mismatch', chunkIndex: 1, wordIndex: 0 }],
    [{ code: 'reading-mismatch', chunkIndex: 0, exampleIndex: 0 }],
    [res.body.flags[0], res.body.flags[0]],
    [{ ...res.body.flags[0], exampleIndex: 1 }],
  ]) {
    assert.throws(() => validateBreakdownResponse({ ...res.body, flags }, body), /response\.flags\[[01]\]/);
  }
});

test('calls one provider, preserves request evidence, validates the final v2 wire response, and reports usage', async () => {
  const body = request('cs', '  Děkuji. ', 'Thank you.', {
    source: { ref: { cardId: 'phrase-card', occurrenceId: 'phrase-occurrence' } },
    context: { groupTitle: 'After receiving help', speaker: 'you' },
  });
  const res = makeRes();
  let task;
  await handlePhraseBreakdown({ body }, res, {
    [BACKEND]: async (prompt) => {
      task = JSON.parse(prompt.input);
      return reply({
        chunks: [chunk('Děkuji', [word('Děkuji', 'děkovat', 'to thank', {
          partOfSpeech: 'verb', senseKey: 'express-gratitude',
        })], null, { gloss: 'thank you', role: 'thanks' })],
      });
    },
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.schemaVersion, 2);
  assert.equal(res.body.usage.totalTokens, 200);
  assert.deepEqual(task, { source: body.source.snapshot, context: body.context });
  assert.deepEqual(res.body.chunks[0].words[0].sources[0], {
    snapshot: body.source.snapshot,
    ref: body.source.ref,
    span: { start: 2, end: 8 },
  });
  assert.deepEqual(res.body.chunks[0].target.card.source, {
    snapshot: body.source.snapshot,
    ref: body.source.ref,
    span: { start: 2, end: 8 },
  });
});

test('Ukrainian breakdown preserves Cyrillic spans, omits ruby, and fills deterministic romanization', async () => {
  const body = request('uk', 'Я не їм м’яса.', 'I do not eat meat.');
  const res = makeRes();
  await handlePhraseBreakdown({ body }, res, {
    [BACKEND]: async () => reply({
      chunks: [
        chunk('Я', [word('Я', 'я', 'I', { partOfSpeech: 'pronoun', senseKey: 'first-person' })]),
        {
          ...chunk('не їм', [word('їм', 'їсти', 'eat', { partOfSpeech: 'verb', senseKey: 'consume-food' })]),
          examples: [
            { text: 'Чорний чай, будь ласка.', translation: 'Black tea, please.' },
            { text: 'Київ — столиця.', translation: 'Kyiv is the capital.', romanization: 'Kyiv — stolytsia.' },
          ],
        },
        chunk('м’яса', [word('м’яса', 'м’ясо', 'meat', { partOfSpeech: 'noun', senseKey: 'meat' })]),
      ],
    }),
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.chunks.map(({ start, end, text }) => ({ start, end, text })), [
    { start: 0, end: 1, text: 'Я' },
    { start: 2, end: 7, text: 'не їм' },
    { start: 8, end: 13, text: 'м’яса' },
  ]);
  assert.equal(res.body.chunks[0].words[0].card.romanization, 'ya');
  assert.equal(res.body.chunks[1].words[0].card.romanization, 'yisty');
  assert.equal(res.body.chunks[1].examples[0].romanization, 'Chornyi chai, bud laska.');
  assert.equal(res.body.chunks[1].examples[1].romanization, 'Kyiv — stolytsia.');
  const meat = res.body.chunks[2].words[0];
  assert.deepEqual(meat.card, {
    type: 'word', lang: 'uk', text: 'м’ясо', translation: 'meat', partOfSpeech: 'noun', senseKey: 'meat', romanization: 'miaso',
  });
  assert.deepEqual(meat.sources[0], { snapshot: body.source.snapshot, span: { start: 8, end: 13 } });
  assert.equal(res.body.chunks[2].target.kind, 'chunk');
  assert.equal(res.body.chunks[2].target.card.lang, 'uk');
});

test('phrase-breakdown accepts French, regional Spanish, and legacy Spanish and rejects unsupported languages', async () => {
  for (const [lang, text, translation] of [
    ['fr', 'Merci beaucoup.', 'Thank you very much.'],
    ['es-ES', 'Vale, perfecto.', 'Okay, perfect.'],
    ['es-419', 'Claro, perfecto.', 'Sure, perfect.'],
    ['es', 'Gracias.', 'Thank you.'],
  ]) {
    const body = request(lang, text, translation);
    const res = makeRes();
    await handlePhraseBreakdown({ body }, res, {
      [BACKEND]: async () => reply({
        chunks: [chunk(text, [word(text.replace(/\.$/u, ''), text.replace(/\.$/u, '').toLowerCase(), translation, { partOfSpeech: 'expression', senseKey: 'greeting' })])],
      }),
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.chunks[0].words[0].card.lang, lang);
    assert.equal(Object.hasOwn(res.body.chunks[0].words[0].card, 'romanization'), false);
  }
  const badRes = makeRes();
  await handlePhraseBreakdown({ body: request('de', 'Danke.', 'Thanks.') }, badRes, {});
  assert.equal(badRes.statusCode, 400);
});

test('returns 502 for provider failures, malformed output, invalid usage, and timeouts', async () => {
  const body = request('zh', '谢谢。', 'Thank you.');
  const validOutput = {
    chunks: [chunk('谢谢', [word('谢谢', '谢谢', 'thank you', {
      partOfSpeech: 'expression', senseKey: 'express-gratitude', reading: [['谢谢', 'xiè xie']],
    })], 0)],
  };
  for (const handler of [
    async () => { throw new Error('provider failed'); },
    async () => reply({ chunks: [chunk('不在原文')] }),
    async () => reply(validOutput, null),
  ]) {
    const res = makeRes();
    await handlePhraseBreakdown({ body }, res, { [BACKEND]: handler });
    assert.equal(res.statusCode, 502);
  }

  const timedOut = makeRes();
  let signal;
  await handlePhraseBreakdown({ body }, timedOut, {
    [BACKEND]: (_prompt, options) => {
      signal = options.signal;
      return new Promise(() => {});
    },
  }, { timeoutMs: 5 });
  assert.equal(timedOut.statusCode, 502);
  assert.equal(signal.aborted, true);
});

