#!/usr/bin/env node
// Usage: node scripts/ios-conformance-fixtures.mjs
//
// Regenerates ios/LoudmouthCore/Tests/LoudmouthCoreTests/Fixtures/schema-conformance.json: representative and
// adversarial inputs run through the TypeScript validators in api/src/schema/index.ts (loaded directly with
// Node's type stripping). Each case records the validator, its input and the TypeScript outcome: the error
// message, or the identity keys of every card and evidence in the accepted value. The Swift port must match
// every case (SchemaConformanceTests.swift). Output is deterministic: rerunning writes identical bytes.

import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'ios/LoudmouthCore/Tests/LoudmouthCoreTests/Fixtures/schema-conformance.json');
const source = stripTypeScriptTypes(readFileSync(join(root, 'api/src/schema/index.ts'), 'utf8'));
const schema = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const readJSON = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

// Mirrors getPhrasebookTitle in web/app/src/js/phrasebook-api.ts.
function validatePhrasebookTitleResponse(value) {
  const record = typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!record || typeof value.title !== 'string' || !value.title.trim()) throw new Error('Invalid phrasebook title response');
  return value.title;
}

// MARK: identities collected from accepted values, in the traversal order the Swift test repeats.

function candidateIdentities(candidate, ids) {
  ids.cards.push(schema.cardIdentity(candidate.card));
  for (const source of candidate.sources ?? []) ids.evidence.push(schema.evidenceIdentity(source));
}

function groupIdentities(group, ids) {
  for (const entry of group.thingsToSay) ids.cards.push(schema.cardIdentity(entry.card));
  for (const exchange of group.likelyExchanges) {
    for (const line of exchange.lines) for (const entry of line.responses) ids.cards.push(schema.cardIdentity(entry.card));
  }
  for (const line of group.exampleConversation) ids.cards.push(schema.cardIdentity(line.card));
  for (const family of group.words) for (const item of family.items) candidateIdentities(item, ids);
}

const runners = {
  validateReadingTokens: (c) => { schema.validateReadingTokens(c.input, c.text, c.path ?? 'reading'); },
  validateSnapshot: (c) => { schema.validateSnapshot(c.input, c.path); },
  validateEvidence: (c, ids) => { ids.evidence.push(schema.evidenceIdentity(schema.validateEvidence(c.input, c.path))); },
  validateCard: (c, ids) => { ids.cards.push(schema.cardIdentity(schema.validateCard(c.input, c.path))); },
  validateCandidate: (c, ids) => { candidateIdentities(schema.validateCandidate(c.input, c.path), ids); },
  validatePhrasebookGroup: (c, ids) => { groupIdentities(schema.validatePhrasebookGroup(c.input, c.path), ids); },
  validatePhrasebookResponse: (c, ids) => { for (const group of schema.validatePhrasebookResponse(c.input).groups) groupIdentities(group, ids); },
  validateContextResult: (c) => { schema.validateContextResult(c.input); },
  validateTopicsRequest: (c) => { schema.validateTopicsRequest(c.input); },
  validateTopicsResponse: (c) => { schema.validateTopicsResponse(c.input); },
  validateStampSubjects: (c) => { schema.validateStampSubjects(c.input, c.path); },
  validateContextArtwork: (c) => { schema.validateContextArtwork(c.input, c.path); },
  validatePhrasebookImageRequest: (c) => { schema.validatePhrasebookImageRequest(c.input); },
  validatePhrasebookImage: (c) => { schema.validatePhrasebookImage(c.input, c.path); },
  validateStampArtwork: (c) => { schema.validateStampArtwork(c.input, c.path); },
  validatePhrasebookImageResponse: (c) => { schema.validatePhrasebookImageResponse(c.input); },
  validateBreakdownRequest: (c) => { schema.validateBreakdownRequest(c.input); },
  validateBreakdownResponse: (c, ids) => {
    for (const chunk of schema.validateBreakdownResponse(c.input, c.request).chunks) {
      for (const word of chunk.words) candidateIdentities(word, ids);
      if (chunk.target.kind === 'chunk') ids.cards.push(schema.cardIdentity(chunk.target.card));
    }
  },
  validateCardBatch: (c, ids) => { for (const candidate of schema.validateCardBatch(c.input).cards) candidateIdentities(candidate, ids); },
  normalizeIdentityText: (c) => schema.normalizeIdentityText(c.input),
  validatePhrasebookTitleResponse: (c) => validatePhrasebookTitleResponse(c.input),
};

const cases = [];
const names = new Set();
function add(validator, name, input, extra = {}) {
  if (names.has(name)) throw new Error(`duplicate case name ${name}`);
  names.add(name);
  const entry = { name, validator, ...extra, input: input === undefined ? undefined : clone(input) };
  if (entry.request !== undefined) entry.request = clone(entry.request);
  const ids = { cards: [], evidence: [] };
  try {
    const value = runners[validator](entry, ids);
    if (typeof value === 'string') entry.value = value;
    if (ids.cards.length) entry.cards = ids.cards;
    if (ids.evidence.length) entry.evidence = ids.evidence;
  } catch (error) {
    if (error.constructor !== Error) throw error;
    entry.error = error.message;
  }
  cases.push(entry);
}
const valid = (name) => {
  const entry = cases.find((item) => item.name === name);
  if (entry.error !== undefined) throw new Error(`${name} was expected to be valid: ${entry.error}`);
};

// MARK: shared specimens (api/src/test/card-schema.test.js)

const word = { type: 'word', lang: 'ja', text: '食べる', translation: 'eat', partOfSpeech: 'verb', senseKey: 'consume-food', reading: [['食', 'た'], ['べる', null]] };
const jaSnapshot = { lang: 'ja', text: '肉も魚も食べません。', translation: 'I do not eat meat or fish.', reading: [['肉', 'にく'], ['も', null], ['魚', 'さかな'], ['も', null], ['食', 'た'], ['べません。', null]] };
const evidence = { snapshot: jaSnapshot, span: { start: 0, end: 2 } };
const chunk = { type: 'chunk', lang: 'ja', text: '肉も', translation: 'neither meat', source: evidence, role: 'negative listing', explanation: 'Includes meat in the negative list.' };
const phraseCard = { type: 'phrase', lang: 'es', text: '¿Dónde está la estación?', translation: 'Where is the station?' };
const usage = { model: 'fixture', inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: null, durationMs: 0 };
const emoji = '😀';
const family = '👨‍👩‍👧'; // one grapheme, eight UTF-16 code units

// MARK: reading tokens

add('validateReadingTokens', 'reading/valid', word.reading, { text: '食べる' });
add('validateReadingTokens', 'reading/astral base', [['𠮷', 'よし'], ['野家', 'のや']], { text: '𠮷野家' });
add('validateReadingTokens', 'reading/empty', [], { text: '食べる' });
add('validateReadingTokens', 'reading/not array', { 0: ['食べる', null] }, { text: '食べる' });
add('validateReadingTokens', 'reading/three-element token', [['食', 'た', 'x'], ['べる', null]], { text: '食べる' });
add('validateReadingTokens', 'reading/empty base', [['', 'た'], ['食べる', null]], { text: '食べる' });
add('validateReadingTokens', 'reading/whitespace base', [[' ', null], ['食べる', null]], { text: ' 食べる' });
add('validateReadingTokens', 'reading/blank annotation', [['食', ' '], ['べる', null]], { text: '食べる' });
add('validateReadingTokens', 'reading/ideographic-space annotation', [['食', '\u3000'], ['べる', null]], { text: '食べる' });
add('validateReadingTokens', 'reading/zero-width annotation', [['食', '\u200b'], ['べる', null]], { text: '食べる' });
add('validateReadingTokens', 'reading/numeric annotation', [['食', 1], ['べる', null]], { text: '食べる' });
add('validateReadingTokens', 'reading/mismatch', [['食べました', 'たべました']], { text: '食べる' });
add('validateReadingTokens', 'reading/canonically equivalent bases', [['cafe\u0301', null]], { text: 'café' });
add('validateReadingTokens', 'reading/custom path', [['x', null]], { text: 'y', path: 'card.example.reading' });

// MARK: snapshots

add('validateSnapshot', 'snapshot/valid', jaSnapshot);
add('validateSnapshot', 'snapshot/french', { lang: 'fr', text: 'Bonjour', translation: 'Hello' });
add('validateSnapshot', 'snapshot/spanish-spain', { lang: 'es-ES', text: 'Vale', translation: 'Okay' });
add('validateSnapshot', 'snapshot/spanish-latam', { lang: 'es-419', text: '¿Qué onda?', translation: "What's up?" });
add('validateSnapshot', 'snapshot/romanization', { lang: 'es', text: 'hola', translation: 'hello', romanization: 'o-la' });
add('validateSnapshot', 'snapshot/null romanization', { lang: 'es', text: 'hola', translation: 'hello', romanization: null });
add('validateSnapshot', 'snapshot/null reading', { lang: 'es', text: 'hola', translation: 'hello', reading: null });
add('validateSnapshot', 'snapshot/unsupported lang', { lang: 'ko', text: '안녕', translation: 'hello' });
add('validateSnapshot', 'snapshot/uppercase lang', { lang: 'ES', text: 'hola', translation: 'hello' });
add('validateSnapshot', 'snapshot/array', [jaSnapshot]);
add('validateSnapshot', 'snapshot/unknown field', { ...jaSnapshot, speaker: 'you' });
add('validateSnapshot', 'snapshot/blank translation', { lang: 'es', text: 'hola', translation: '\u00a0\n' });
add('validateSnapshot', 'snapshot/text at limit', { lang: 'es', text: emoji.repeat(1000), translation: 'smiles' });
add('validateSnapshot', 'snapshot/text over limit', { lang: 'es', text: emoji.repeat(1000) + 'a', translation: 'smiles' });
add('validateSnapshot', 'snapshot/custom path', { lang: 'es', text: '', translation: 'x' }, { path: 'request.source.snapshot' });

// MARK: evidence

add('validateEvidence', 'evidence/japanese', evidence);
add('validateEvidence', 'evidence/japanese verb', { ...evidence, span: { start: 4, end: 9 } });
add('validateEvidence', 'evidence/with ref', { ...evidence, ref: { cardId: 'deleted-parent', occurrenceId: 'deleted-occurrence' } });
add('validateEvidence', 'evidence/occurrence only', { ...evidence, ref: { occurrenceId: '00000000-0000-4000-8000-000000000002' } });
add('validateEvidence', 'evidence/empty ref', { ...evidence, ref: {} });
add('validateEvidence', 'evidence/null ref', { ...evidence, ref: null });
add('validateEvidence', 'evidence/blank cardId', { ...evidence, ref: { cardId: ' ' } });
add('validateEvidence', 'evidence/ref unknown field', { ...evidence, ref: { cardId: 'a', deckId: 'b' } });
const laughter = { snapshot: { lang: 'zh', text: '哈哈，哈哈！', translation: 'Ha ha, ha ha!' }, span: { start: 0, end: 2 } };
add('validateEvidence', 'evidence/repeated first', laughter);
add('validateEvidence', 'evidence/repeated second', { ...laughter, span: { start: 3, end: 5 } });
add('validateEvidence', 'evidence/other translation', { ...evidence, snapshot: { ...jaSnapshot, translation: 'No meat or fish for me.' } });
add('validateEvidence', 'evidence/punctuation only', { ...evidence, span: { start: 9, end: 10 } });
add('validateEvidence', 'evidence/end past text', { ...evidence, span: { start: 9, end: 11 } });
add('validateEvidence', 'evidence/empty span', { ...evidence, span: { start: 2, end: 2 } });
add('validateEvidence', 'evidence/reversed span', { ...evidence, span: { start: 3, end: 2 } });
add('validateEvidence', 'evidence/fractional start', { ...evidence, span: { start: 0.5, end: 2 } });
add('validateEvidence', 'evidence/negative start', { ...evidence, span: { start: -1, end: 2 } });
add('validateEvidence', 'evidence/string start', { ...evidence, span: { start: '0', end: 2 } });
add('validateEvidence', 'evidence/boolean bounds', { ...evidence, span: { start: false, end: true } });
add('validateEvidence', 'evidence/unsafe integer', { ...evidence, span: { start: 0, end: 2 ** 53 } });
add('validateEvidence', 'evidence/array span', { ...evidence, span: [0, 2] });
add('validateEvidence', 'evidence/span unknown field', { ...evidence, span: { start: 0, end: 2, length: 2 } });
add('validateEvidence', 'evidence/missing span', { snapshot: jaSnapshot });
const smile = { lang: 'ja', text: emoji, translation: 'smile' };
add('validateEvidence', 'evidence/emoji whole', { snapshot: smile, span: { start: 0, end: 2 } });
add('validateEvidence', 'evidence/emoji split end', { snapshot: smile, span: { start: 0, end: 1 } });
add('validateEvidence', 'evidence/emoji split start', { snapshot: smile, span: { start: 1, end: 2 } });
const yoshinoya = { lang: 'ja', text: '𠮷野家で食べる', translation: 'eat at Yoshinoya' };
add('validateEvidence', 'evidence/astral han', { snapshot: yoshinoya, span: { start: 0, end: 4 } });
add('validateEvidence', 'evidence/astral han split', { snapshot: yoshinoya, span: { start: 1, end: 4 } });
add('validateEvidence', 'evidence/after astral han', { snapshot: yoshinoya, span: { start: 5, end: 8 } });
add('validateEvidence', 'evidence/zwj family', { snapshot: { lang: 'es', text: `${family} familia`, translation: 'family' }, span: { start: 0, end: 5 } });
const dakuten = { lang: 'ja', text: 'か\u3099っこいい', translation: 'cool' }; // が as か + combining voiced mark
add('validateEvidence', 'evidence/inside grapheme', { snapshot: dakuten, span: { start: 0, end: 1 } });
add('validateEvidence', 'evidence/combining mark only', { snapshot: dakuten, span: { start: 1, end: 2 } });
add('validateEvidence', 'evidence/inside zwj family', { snapshot: { lang: 'es', text: `${family} familia`, translation: 'family' }, span: { start: 2, end: 3 } });
add('validateEvidence', 'evidence/whitespace only', { snapshot: { lang: 'es', text: 'a \u3000b', translation: 'ab' }, span: { start: 1, end: 3 } });
add('validateEvidence', 'evidence/custom path', { ...evidence, span: { start: 0, end: 0 } }, { path: 'evidence' });

// MARK: cards and candidates

add('validateCard', 'card/word', word);
add('validateCard', 'card/word gloss variant', { ...word, translation: 'to eat' });
add('validateCard', 'card/word other sense', { ...word, senseKey: 'consume-resources' });
const spanish = { type: 'word', lang: 'es', text: 'Comer', translation: 'eat', partOfSpeech: 'verb', senseKey: 'consume-food' };
add('validateCard', 'card/spanish capitalized', spanish);
add('validateCard', 'card/spanish lowercase', { ...spanish, text: 'comer' });
add('validateCard', 'card/padded precomposed', { ...spanish, text: ' café ' });
add('validateCard', 'card/decomposed', { ...spanish, text: 'cafe\u0301' });
add('validateCard', 'card/json escapes', { ...phraseCard, text: 'say "hi" \\ \u0001\u001f\u007f\u2028\u2029 </script>\t\n' });
add('validateCard', 'card/astral and zwj', { ...phraseCard, text: `${emoji}${family}𠮷` });
add('validateCard', 'card/hangul jamo', { ...phraseCard, text: '\u1112\u1161\u11ab' });
add('validateCard', 'card/kelvin sign', { ...phraseCard, text: '\u212a' });
add('validateCard', 'card/js whitespace trim', { ...phraseCard, text: '\ufeff\u00a0\u1680\u2000\u200a\u202f\u205f\u3000\u2028\u2029\u000b\u000cx\u000b' });
add('validateCard', 'card/non-whitespace format chars', { ...phraseCard, text: '\u200bx\u180e' });
add('validateCard', 'card/phrase', phraseCard);
add('validateCard', 'card/phrase full', { ...phraseCard, romanization: 'DON-de es-TA', definition: 'A question.', formality: 'polite', notes: 'Common.', example: { text: '¿Dónde está?', translation: 'Where is it?', romanization: 'DON-de' } });
add('validateCard', 'card/chunk', chunk);
add('validateCard', 'card/chunk with occurrence', { ...chunk, source: { ...evidence, ref: { occurrenceId: 'occ-1' } } });
add('validateCard', 'card/chunk with card ref', { ...chunk, source: { ...evidence, ref: { cardId: 'card-1' } } });
add('validateCard', 'card/chunk escapes', { ...chunk, lang: 'es', text: '"a"', source: { snapshot: { lang: 'es', text: 'x "a"\n', translation: 'x' }, span: { start: 2, end: 5 } } });
for (const [label, bad] of [
  ['null', null], ['array', []], ['string', 'word'], ['sentence type', { ...word, type: 'sentence' }],
  ['blank sense', { ...word, senseKey: '' }], ['missing part of speech', { ...word, partOfSpeech: undefined }],
  ['state field', { ...word, state: {} }], ['context field', { ...word, context: 'Dinner' }],
  ['extra reading element', { ...word, reading: [['食', 'た', 'extra'], ['べる', null]] }],
  ['reading mismatch', { ...word, reading: [['食べました', 'たべました']] }],
  ['chunk without source', { ...chunk, source: undefined }],
  ['example reading mismatch', { ...word, example: { text: '食べる', reading: [['食', 'た']], translation: 'eat' } }],
  ['example blank translation', { ...word, example: { text: '食べる', translation: '' } }],
]) {
  add('validateCard', `card/bad ${label}`, bad);
  add('validateCandidate', `candidate/bad ${label}`, { card: bad });
  add('validateCardBatch', `batch/bad ${label}`, { schemaVersion: 2, cards: [{ card: bad }] });
}
add('validateCard', 'card/null romanization', { ...word, romanization: null });
add('validateCard', 'card/null example', { ...word, example: null });
add('validateCard', 'card/example unknown field', { ...word, example: { text: '食べる', speaker: 'you' } });
add('validateCard', 'card/invalid formality', { ...phraseCard, formality: 'rude' });
add('validateCard', 'card/capitalized part of speech', { ...word, partOfSpeech: 'Verb' });
add('validateCard', 'card/phrase with sense', { ...phraseCard, senseKey: 'where' });
add('validateCard', 'card/word with role', { ...word, role: 'verb' });
add('validateCard', 'card/missing type', { ...phraseCard, type: undefined });
add('validateCard', 'card/sense uppercase', { ...word, senseKey: 'Consume-food' });
add('validateCard', 'card/sense double hyphen', { ...word, senseKey: 'consume--food' });
add('validateCard', 'card/sense trailing hyphen', { ...word, senseKey: 'consume-' });
add('validateCard', 'card/sense digits', { ...word, senseKey: 'top-10' });
add('validateCard', 'card/sense too long', { ...word, senseKey: 'a'.repeat(121) });
add('validateCard', 'card/sense non-ascii', { ...word, senseKey: 'caf\u00e9' });
add('validateCard', 'card/notes at limit', { ...phraseCard, notes: '𠮷'.repeat(1000) });
add('validateCard', 'card/notes over limit', { ...phraseCard, notes: '𠮷'.repeat(1000) + '.' });
add('validateCard', 'card/zwj text over limit', { ...phraseCard, text: family.repeat(250) + 'x' });
add('validateCard', 'card/chunk other text', { ...chunk, text: '魚も' });
add('validateCard', 'card/chunk lang mismatch', { ...chunk, lang: 'zh' });
add('validateCard', 'card/chunk role too long', { ...chunk, role: 'r'.repeat(201) });
add('validateCard', 'card/chunk explanation at limit', { ...chunk, explanation: 'e'.repeat(1000) });
add('validateCard', 'card/chunk explanation too long', { ...chunk, explanation: 'e'.repeat(1001) });
add('validateCard', 'card/chunk decomposed text', { ...chunk, lang: 'es', text: 'cafe\u0301', source: { snapshot: { lang: 'es', text: 'un café', translation: 'a coffee' }, span: { start: 3, end: 7 } } });
add('validateCard', 'card/chunk inside grapheme', { ...chunk, text: 'か', source: { snapshot: dakuten, span: { start: 0, end: 1 } } });
add('validateCard', 'card/chunk whole grapheme', { ...chunk, text: 'か\u3099', source: { snapshot: dakuten, span: { start: 0, end: 2 } } });
add('validateCard', 'card/chunk precomposed for decomposed', { ...chunk, text: 'が', source: { snapshot: dakuten, span: { start: 0, end: 2 } } });
add('validateCard', 'card/custom path', { ...word, lang: 'xx' }, { path: 'batch.cards[3].card' });

add('validateCandidate', 'candidate/word', { card: word });
add('validateCandidate', 'candidate/word with source', { card: word, sources: [{ ...evidence, span: { start: 4, end: 5 } }] });
add('validateCandidate', 'candidate/two sources', { card: word, sources: [evidence, { ...evidence, span: { start: 4, end: 9 }, ref: { occurrenceId: 'o' } }] });
add('validateCandidate', 'candidate/chunk with sources', { card: chunk, sources: [evidence] });
add('validateCandidate', 'candidate/empty sources', { card: word, sources: [] });
add('validateCandidate', 'candidate/null sources', { card: word, sources: null });
add('validateCandidate', 'candidate/source lang mismatch', { card: word, sources: [{ ...evidence, snapshot: { ...jaSnapshot, lang: 'zh' } }] });
add('validateCandidate', 'candidate/second source invalid', { card: word, sources: [evidence, { ...evidence, span: { start: 9, end: 10 } }] });
add('validateCandidate', 'candidate/unknown field', { card: word, note: 'x' });

add('validateCardBatch', 'batch/valid', { schemaVersion: 2, cards: [{ card: word, sources: [evidence] }, { card: chunk }, { card: phraseCard }] });
add('validateCardBatch', 'batch/empty', { schemaVersion: 2, cards: [] });
add('validateCardBatch', 'batch/missing version', { cards: [{ card: word }] });
add('validateCardBatch', 'batch/version 3', { schemaVersion: 3, cards: [{ card: word }] });
add('validateCardBatch', 'batch/string version', { schemaVersion: '2', cards: [] });
add('validateCardBatch', 'batch/cards object', { schemaVersion: 2, cards: { 0: { card: word } } });
add('validateCardBatch', 'batch/unknown field', { schemaVersion: 2, cards: [], decks: [] });
add('validateCardBatch', 'batch/array', [{ card: word }]);

// MARK: identity normalization

for (const [label, text] of [
  ['plain', 'comer'], ['padded', '  comer\n'], ['decomposed', 'cafe\u0301'], ['hangul jamo', '\u1112\u1161\u11ab'],
  ['kelvin', '\u212a'], ['angstrom', '\u212b'], ['js whitespace', '\ufeff\u00a0\u3000x\u2028\u2029\u000b\u000c'],
  ['format chars', '\u200bx\u180e\u200b'], ['astral', ` ${emoji}𠮷 `], ['empty', ''], ['only whitespace', ' \t\u3000'],
  ['combining after space', ' \u0301a'], ['nfc composition exclusion', '\u0958'],
]) add('normalizeIdentityText', `normalize/${label}`, text);

// MARK: v4 phrasebook responses (api/src/test/card-schema.test.js)

const uuid = (index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const phrase = (index, snapshot = jaSnapshot) => ({ id: uuid(index), card: { type: 'phrase', ...snapshot } });
const meat = { ...word, text: '肉', reading: [['肉', 'にく']], translation: 'meat', partOfSpeech: 'noun', senseKey: 'meat' };
const phrasebook = {
  schemaVersion: 4, title: 'Dinner', usage, flags: [], groups: [{
    id: uuid(1), title: 'Dinner', thingsToSay: [phrase(2)],
    likelyExchanges: [{ id: uuid(3), title: 'Ordering', lines: [
      { speaker: 'partner', responses: [phrase(4), phrase(5)] },
      { speaker: 'you', responses: [phrase(6)] },
    ] }],
    exampleConversation: [{ ...phrase(7), speaker: 'you' }, { ...phrase(8), speaker: 'partner' }],
    words: [{ id: uuid(9), title: 'Actions', items: [
      { card: word, sources: [{ snapshot: jaSnapshot, ref: { occurrenceId: uuid(2) }, span: { start: 4, end: 9 } }] },
      { card: meat },
    ] }],
  }],
};
const variant = (name, mutate, base = phrasebook) => {
  const value = structuredClone(base);
  mutate(value);
  add('validatePhrasebookResponse', `phrasebook/${name}`, value);
};
add('validatePhrasebookResponse', 'phrasebook/valid', phrasebook);
valid('phrasebook/valid');
for (const occurrence of [4, 5, 7, 8]) {
  variant(`evidence in occurrence ${occurrence}`, (value) => { value.groups[0].words[0].items[0].sources[0].ref.occurrenceId = uuid(occurrence); });
}
variant('repeated conversation speaker', (value) => { value.groups[0].exampleConversation[1].speaker = 'you'; });
variant('repeated exchange speaker', (value) => { value.groups[0].likelyExchanges[0].lines[1].speaker = 'partner'; });
variant('words above limit', (value) => { value.groups[0].words[0].items = Array(24).fill(value.groups[0].words[0].items[1]); });
const mutations = [
  ['version 3', (value) => { value.schemaVersion = 3; }],
  ['string version', (value) => { value.schemaVersion = '4'; }],
  ['unknown group field', (value) => { value.groups[0].essentials = []; }],
  ['missing words', (value) => { delete value.groups[0].words; }],
  ['empty things to say', (value) => { value.groups[0].thingsToSay = []; }],
  ['speaker on thing to say', (value) => { value.groups[0].thingsToSay[0].speaker = 'you'; }],
  ['alternative on conversation line', (value) => { value.groups[0].exampleConversation[0].alternative = true; }],
  ['single conversation line', (value) => { value.groups[0].exampleConversation = [value.groups[0].exampleConversation[0]]; }],
  ['empty exchanges', (value) => { value.groups[0].likelyExchanges = []; }],
  ['empty responses', (value) => { value.groups[0].likelyExchanges[0].lines[0].responses = []; }],
  ['single word', (value) => { value.groups[0].words[0].items.pop(); }],
  ['exchange id reused', (value) => { value.groups[0].likelyExchanges[0].id = uuid(2); }],
  ['family id reused', (value) => { value.groups[0].words[0].id = uuid(3); }],
  ['line id reused', (value) => { value.groups[0].exampleConversation[0].id = uuid(4); }],
  ['uppercase id reused', (value) => { value.groups[0].id = 'aaaaaaaa-0000-4000-8000-000000000001'; value.groups[0].thingsToSay[0].id = 'AAAAAAAA-0000-4000-8000-000000000001'; }],
  ['uppercase uuid', (value) => { value.groups[0].id = '0000000A-0000-4000-8000-00000000000B'; }],
  ['uuid version 0', (value) => { value.groups[0].id = '00000000-0000-0000-8000-000000000001'; }],
  ['uuid bad variant', (value) => { value.groups[0].id = '00000000-0000-4000-c000-000000000001'; }],
  ['uuid braces', (value) => { value.groups[0].id = `{${uuid(1)}}`; }],
  ['changed source translation', (value) => { value.groups[0].words[0].items[0].sources[0].snapshot.translation = 'Changed'; }],
  ['unknown occurrence', (value) => { value.groups[0].words[0].items[0].sources[0].ref.occurrenceId = uuid(99); }],
  ['uppercase occurrence', (value) => { value.groups[0].thingsToSay[0].id = 'bbbbbbbb-0000-4000-8000-000000000002'; value.groups[0].words[0].items[0].sources[0].ref.occurrenceId = 'BBBBBBBB-0000-4000-8000-000000000002'; }],
  ['lettered occurrence', (value) => { value.groups[0].thingsToSay[0].id = 'bbbbbbbb-0000-4000-8000-000000000002'; value.groups[0].words[0].items[0].sources[0].ref.occurrenceId = 'bbbbbbbb-0000-4000-8000-000000000002'; }],
  ['occurrence of exchange', (value) => { value.groups[0].words[0].items[0].sources[0].ref.occurrenceId = uuid(3); }],
  ['source without ref', (value) => { delete value.groups[0].words[0].items[0].sources[0].ref; }],
  ['source with card ref', (value) => { value.groups[0].words[0].items[0].sources[0].ref.cardId = 'card-1'; }],
  ['source missing reading', (value) => { delete value.groups[0].words[0].items[0].sources[0].snapshot.reading; }],
  ['unannotated han', (value) => { value.groups[0].words[0].items[1].card.reading = [['肉', null]]; }],
  ['unannotated astral han', (value) => { value.groups[0].words[0].items[1].card = { ...meat, text: '𠮷', reading: [['𠮷', null]] }; }],
  ['word without reading', (value) => { delete value.groups[0].words[0].items[1].card.reading; }],
  ['phrase as word', (value) => { value.groups[0].words[0].items[1].card = { type: 'phrase', ...jaSnapshot }; }],
  ['word as phrase', (value) => { value.groups[0].thingsToSay[0].card = word; }],
  ['mixed languages', (value) => { value.groups[0].exampleConversation[1].card.lang = 'es'; }],
  ['latin romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = 'Niku mo sakana mo tabemasen.'; }],
  ['accented romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = 'Nikú mo sakana-mo, tabemasen!'; }],
  ['currency and math romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = '¥500 + 20° × 2'; }],
  ['combining romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = 'Niku\u0304 1'; }],
  ['kana romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = 'にくもさかなも'; }],
  ['digits-only romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = '123'; }],
  ['newline romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = 'niku\n'; }],
  ['tab romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = 'niku\tmo'; }],
  ['ideographic-space romanization', (value) => { value.groups[0].exampleConversation[0].card.romanization = 'niku\u3000mo'; }],
  ['referenced phrase romanization', (value) => { value.groups[0].thingsToSay[0].card.romanization = 'Niku mo sakana mo tabemasen.'; }],
  ['word romanization', (value) => { value.groups[0].words[0].items[1].card.romanization = 'にく'; }],
  ['speaker narrator', (value) => { value.groups[0].exampleConversation[0].speaker = 'narrator'; }],
  ['exchange line unknown field', (value) => { value.groups[0].likelyExchanges[0].lines[0].id = uuid(50); }],
  ['exchange single line', (value) => { value.groups[0].likelyExchanges[0].lines.pop(); }],
  ['exchange title blank', (value) => { value.groups[0].likelyExchanges[0].title = ' '; }],
  ['group title zwj at limit', (value) => { value.groups[0].title = family.repeat(15); }],
  ['group title zwj over limit', (value) => { value.groups[0].title = family.repeat(16); }],
  ['family title emoji over limit', (value) => { value.groups[0].words[0].title = emoji.repeat(61); }],
  ['title at limit', (value) => { value.title = 'x'.repeat(200); }],
  ['title over limit', (value) => { value.title = '𠮷'.repeat(100) + 'x'; }],
  ['no groups', (value) => { value.groups = []; }],
  ['nine groups', (value) => { value.groups = Array(9).fill(value.groups[0]); }],
  ['groups object', (value) => { value.groups = { 0: value.groups[0] }; }],
  ['flags missing', (value) => { delete value.flags; }],
  ['flags object', (value) => { value.flags = {}; }],
  ['usage missing', (value) => { delete value.usage; }],
  ['usage cost negative', (value) => { value.usage = { ...usage, costUsd: -1 }; }],
  ['usage cost string', (value) => { value.usage = { ...usage, costUsd: '0' }; }],
  ['usage cost missing', (value) => { value.usage = { ...usage, costUsd: undefined }; }],
  ['usage cost fractional', (value) => { value.usage = { ...usage, costUsd: 0.0125 }; }],
  ['usage tokens mismatch', (value) => { value.usage = { ...usage, inputTokens: 2, outputTokens: 3, totalTokens: 6 }; }],
  ['usage tokens', (value) => { value.usage = { ...usage, inputTokens: 2, outputTokens: 3, totalTokens: 5, durationMs: 1200 }; }],
  ['usage fractional duration', (value) => { value.usage = { ...usage, durationMs: 1.5 }; }],
  ['usage blank model', (value) => { value.usage = { ...usage, model: '' }; }],
  ['usage unknown field', (value) => { value.usage = { ...usage, cached: true }; }],
  ['flag vocab omitted', (value) => { value.flags = [{ code: 'vocab-source-missing', groupIndex: 0, wordIndex: 1, reason: 'omitted' }]; }],
  ['flag vocab with source', (value) => { value.flags = [{ code: 'vocab-source-missing', groupIndex: 0, wordIndex: 0, reason: 'unresolved' }]; }],
  ['flag vocab', (value) => { value.flags = [{ code: 'vocab-source-missing', groupIndex: 0, wordIndex: 1, reason: 'unresolved' }]; }],
  ['flag vocab duplicate', (value) => { value.flags = Array(2).fill({ code: 'vocab-source-missing', groupIndex: 0, wordIndex: 1, reason: 'unresolved' }); }],
  ['flag responses under limit', (value) => { value.flags = [{ code: 'count-overrun', groupIndex: 0, section: 'responses', received: 2, limit: 3, exchangeIndex: 0, lineIndex: 0 }]; }],
  ['flag things under limit', (value) => { value.flags = [{ code: 'count-overrun', groupIndex: 0, section: 'thingsToSay', received: 9, limit: 8 }]; }],
  ['flag section not empty', (value) => { value.flags = [{ code: 'section-missing', groupIndex: 0, section: 'thingsToSay' }]; }],
  ['flag speaker not repeated', (value) => { value.flags = [{ code: 'speaker-repeated', groupIndex: 0, section: 'exampleConversation', lineIndex: 1 }]; }],
  ['flag missing family', (value) => { value.flags = [{ code: 'word-family-merged', groupIndex: 0, section: 'words', familyIndex: 1 }]; }],
  ['flag unknown reason', (value) => { value.flags = [{ code: 'content-dropped', groupIndex: 0, section: 'words', reason: 'unknown' }]; }],
  ['flag missing group', (value) => { value.flags = [{ code: 'content-dropped', groupIndex: 1, section: 'words', reason: 'invalid-entry' }]; }],
  ['flag fractional group', (value) => { value.flags = [{ code: 'content-dropped', groupIndex: 0.5, section: 'words', reason: 'invalid-entry' }]; }],
  ['flag boolean group', (value) => { value.flags = [{ code: 'content-dropped', groupIndex: false, section: 'words', reason: 'invalid-entry' }]; }],
  ['flag unknown code', (value) => { value.flags = [{ code: 'other', groupIndex: 0 }]; }],
  ['flag unknown field', (value) => { value.flags = [{ code: 'content-dropped', groupIndex: 0, section: 'words', reason: 'invalid-entry', note: 'x' }]; }],
  ['flag content dropped', (value) => { value.flags = [{ code: 'content-dropped', groupIndex: 0, section: 'likelyExchanges', reason: 'too-few-turns' }]; }],
  ['flag word family merged', (value) => { value.flags = [{ code: 'word-family-merged', groupIndex: 0, section: 'words', familyIndex: 0 }]; }],
  ['flag merged wrong section', (value) => { value.flags = [{ code: 'word-family-merged', groupIndex: 0, section: 'thingsToSay', familyIndex: 0 }]; }],
  ['flag null', (value) => { value.flags = [null]; }],
];
for (const [name, mutate] of mutations) variant(name, mutate);
valid('phrasebook/latin romanization');
valid('phrasebook/flag vocab');

const flagged = structuredClone(phrasebook);
flagged.groups[0].likelyExchanges[0].lines[0].responses.push(phrase(10), phrase(11));
const overrunFlag = { code: 'count-overrun', groupIndex: 0, section: 'responses', received: 4, limit: 3, exchangeIndex: 0, lineIndex: 0 };
flagged.flags = [overrunFlag];
add('validatePhrasebookResponse', 'phrasebook/overrun', flagged);
valid('phrasebook/overrun');
for (const [name, flags] of [
  ['received', [{ ...overrunFlag, received: 5 }]],
  ['limit', [{ ...overrunFlag, limit: 4 }]],
  ['line', [{ ...overrunFlag, lineIndex: 1 }]],
  ['missing line', [{ code: 'count-overrun', groupIndex: 0, section: 'responses', received: 4, limit: 3, exchangeIndex: 0 }]],
  ['duplicate', [overrunFlag, overrunFlag]],
  ['things with location', [{ code: 'count-overrun', groupIndex: 0, section: 'thingsToSay', received: 1, limit: 8, exchangeIndex: 0 }]],
  ['bad section', [{ code: 'count-overrun', groupIndex: 0, section: 'lines', received: 4, limit: 3 }]],
]) variant(`overrun ${name}`, (value) => { value.flags = flags; }, flagged);
variant('overrun turns', (value) => {
  const lines = value.groups[0].likelyExchanges[0].lines;
  for (let index = 0; index < 5; index += 1) lines.push({ speaker: index % 2 ? 'partner' : 'you', responses: [phrase(30 + index)] });
  value.flags = [{ code: 'count-overrun', groupIndex: 0, section: 'exchangeTurns', received: 7, limit: 6, exchangeIndex: 0 }, overrunFlag];
}, flagged);
variant('overrun things and conversation', (value) => {
  const group = value.groups[0];
  for (let index = 0; index < 8; index += 1) group.thingsToSay.push(phrase(40 + index));
  for (let index = 0; index < 11; index += 1) group.exampleConversation.push({ ...phrase(60 + index), speaker: index % 2 ? 'you' : 'partner' });
  value.flags = [
    { code: 'count-overrun', groupIndex: 0, section: 'exampleConversation', received: 13, limit: 12 },
    { code: 'count-overrun', groupIndex: 0, section: 'thingsToSay', received: 9, limit: 8 },
    { code: 'speaker-repeated', groupIndex: 0, section: 'exampleConversation', lineIndex: 2 },
  ];
});
valid('phrasebook/overrun things and conversation');

const repaired = structuredClone(phrasebook);
repaired.groups[0].exampleConversation[1].speaker = 'you';
repaired.groups[0].likelyExchanges = [];
repaired.flags = [
  { code: 'speaker-repeated', groupIndex: 0, section: 'exampleConversation', lineIndex: 1 },
  { code: 'section-missing', groupIndex: 0, section: 'likelyExchanges' },
  { code: 'word-family-merged', groupIndex: 0, section: 'words', familyIndex: 0 },
  { code: 'content-dropped', groupIndex: 0, section: 'thingsToSay', reason: 'invalid-entry' },
  { code: 'content-dropped', groupIndex: 0, section: 'thingsToSay', reason: 'invalid-entry' },
];
add('validatePhrasebookResponse', 'phrasebook/repaired', repaired);
valid('phrasebook/repaired');
variant('repaired without section flag', (value) => { value.flags = value.flags.slice(0, 1); }, repaired);
variant('repaired duplicate section flag', (value) => { value.flags.push(value.flags[1]); }, repaired);
variant('repaired duplicate speaker flag', (value) => { value.flags.push(value.flags[0]); }, repaired);
variant('repaired exchange speaker flag', (value) => {
  value.groups[0].likelyExchanges = structuredClone(phrasebook.groups[0].likelyExchanges);
  value.groups[0].likelyExchanges[0].lines[1].speaker = 'partner';
  value.flags = [{ code: 'speaker-repeated', groupIndex: 0, section: 'likelyExchanges', exchangeIndex: 0, lineIndex: 1 }, value.flags[0]];
}, repaired);
variant('repaired exchange flag without exchange', (value) => {
  value.flags = [{ code: 'speaker-repeated', groupIndex: 0, section: 'likelyExchanges', lineIndex: 1 }, ...value.flags];
}, repaired);
variant('repaired exchange flag missing exchange', (value) => {
  value.flags = [{ code: 'speaker-repeated', groupIndex: 0, section: 'likelyExchanges', exchangeIndex: 5, lineIndex: 1 }, ...value.flags];
}, repaired);
variant('repaired conversation flag with exchange', (value) => {
  value.flags = [{ ...value.flags[0], exchangeIndex: 0 }, ...value.flags.slice(1)];
}, repaired);
variant('repaired line zero', (value) => { value.flags = [{ ...value.flags[0], lineIndex: 0 }, ...value.flags.slice(1)]; }, repaired);
variant('all sections missing', (value) => {
  const group = value.groups[0];
  group.thingsToSay = []; group.exampleConversation = []; group.words = [];
  value.flags = ['thingsToSay', 'likelyExchanges', 'exampleConversation', 'words'].map((section) => ({ code: 'section-missing', groupIndex: 0, section }));
}, repaired);
variant('three sections missing with thingsToSay kept', (value) => {
  const group = value.groups[0];
  group.exampleConversation = []; group.words = [];
  value.flags = ['likelyExchanges', 'exampleConversation', 'words'].map((section) => ({ code: 'section-missing', groupIndex: 0, section }));
}, repaired);
valid('phrasebook/three sections missing with thingsToSay kept');

// Chinese reading-mismatch flags across all four sections
const zhGood = { lang: 'zh', text: '很高兴', translation: 'very happy', reading: [['很高兴', 'hěn gāoxìng']] };
const zhBad = { lang: 'zh', text: '很高兴', translation: 'very happy', reading: [['很高兴', 'hěn gāo']] };
const zhErhua = { lang: 'zh', text: '一点儿', translation: 'a little', reading: [['一点儿', 'yīdiǎnr']] };
const zhPhrase = (index, snap) => ({ id: uuid(index), card: { type: 'phrase', ...snap } });
const zhResponse = {
  schemaVersion: 4, title: 'Chinese', usage,
  flags: [
    { code: 'reading-mismatch', groupIndex: 0, section: 'thingsToSay', index: 1 },
    { code: 'reading-mismatch', groupIndex: 0, section: 'likelyExchanges', exchangeIndex: 0, lineIndex: 0, responseIndex: 1 },
    { code: 'reading-mismatch', groupIndex: 0, section: 'words', wordIndex: 1 },
    { code: 'reading-mismatch', groupIndex: 0, section: 'exampleConversation', lineIndex: 1 },
  ],
  groups: [{
    id: uuid(201), title: 'Greetings',
    thingsToSay: [zhPhrase(202, zhErhua), zhPhrase(203, zhBad)],
    likelyExchanges: [{ id: uuid(204), title: 'Chat', lines: [
      { speaker: 'partner', responses: [zhPhrase(205, zhGood), zhPhrase(206, zhBad)] },
      { speaker: 'you', responses: [zhPhrase(207, zhGood)] },
    ] }],
    exampleConversation: [{ ...zhPhrase(208, zhGood), speaker: 'you' }, { ...zhPhrase(209, zhBad), speaker: 'partner' }],
    words: [{ id: uuid(210), title: 'Feelings', items: [
      { card: { type: 'word', ...zhGood, partOfSpeech: 'adjective', senseKey: 'very-happy' } },
      { card: { type: 'word', ...zhBad, partOfSpeech: 'adjective', senseKey: 'happy-bad' } },
    ] }],
  }],
};
add('validatePhrasebookResponse', 'phrasebook/zh reading mismatch flags', zhResponse);
valid('phrasebook/zh reading mismatch flags');
variant('zh reading mismatch omitted ok', (value) => { value.flags = []; }, zhResponse);
valid('phrasebook/zh reading mismatch omitted ok');
variant('zh reading mismatch duplicate', (value) => { value.flags.push(value.flags[0]); }, zhResponse);
variant('zh reading mismatch on valid reading', (value) => { value.flags = [{ code: 'reading-mismatch', groupIndex: 0, section: 'thingsToSay', index: 0 }]; }, zhResponse);
variant('zh reading mismatch bad field', (value) => { value.flags = [{ code: 'reading-mismatch', groupIndex: 0, section: 'thingsToSay', lineIndex: 1 }]; }, zhResponse);
variant('ja reading mismatch rejected', (value) => { value.flags = [{ code: 'reading-mismatch', groupIndex: 0, section: 'thingsToSay', index: 0 }]; });

const other = {
  id: uuid(20), title: 'Other', thingsToSay: [phrase(21)],
  likelyExchanges: [{ id: uuid(22), title: 'Other exchange', lines: [{ speaker: 'you', responses: [phrase(23)] }, { speaker: 'partner', responses: [phrase(24)] }] }],
  words: [], exampleConversation: [{ ...phrase(25), speaker: 'you' }, { ...phrase(26), speaker: 'partner' }],
};
variant('two groups', (value) => { value.groups.push(other); value.flags = [{ code: 'vocab-source-missing', groupIndex: 0, wordIndex: 1, reason: 'unresolved' }]; });
valid('phrasebook/two groups');
variant('foreign group evidence', (value) => { value.groups.push(other); value.groups[0].words[0].items[0].sources[0].ref.occurrenceId = uuid(21); });
variant('second group mixed language', (value) => { value.groups.push(structuredClone(other)); value.groups[1].thingsToSay[0] = phrase(21, { lang: 'es', text: 'Hola', translation: 'Hello' }); });
variant('second group id reused', (value) => { value.groups.push(structuredClone(other)); value.groups[1].id = uuid(9); });
variant('second group flag', (value) => { value.groups.push(structuredClone(other)); value.groups[1].thingsToSay = []; value.flags = [{ code: 'section-missing', groupIndex: 1, section: 'thingsToSay' }]; });
valid('phrasebook/second group flag');

const esPhrase = (index, text, translation) => ({ id: uuid(index), card: { type: 'phrase', lang: 'es', text, translation } });
const esSnapshot = { lang: 'es', text: '¿Dónde está la estación?', translation: 'Where is the station?' };
const spanishResponse = {
  schemaVersion: 4, title: 'Asking directions', flags: [], usage: { model: 'fixture', inputTokens: 1200, outputTokens: 800, totalTokens: 2000, costUsd: 0.0042, durationMs: 5300 },
  groups: [{
    id: uuid(101), title: 'Ask where a place is', thingsToSay: [esPhrase(102, esSnapshot.text, esSnapshot.translation), esPhrase(103, '¿Está lejos?', 'Is it far?')],
    likelyExchanges: [{ id: uuid(104), title: 'Asking a passerby', lines: [
      { speaker: 'you', responses: [esPhrase(105, 'Disculpe, ¿dónde está el museo?', 'Excuse me, where is the museum?')] },
      { speaker: 'partner', responses: [esPhrase(106, 'Siga recto dos cuadras.', 'Go straight two blocks.'), esPhrase(107, 'Está a la izquierda.', 'It is on the left.')] },
    ] }],
    exampleConversation: [
      { ...esPhrase(108, 'Perdón, ¿la estación?', 'Sorry, the station?'), speaker: 'you' },
      { ...esPhrase(109, 'Al final de la calle.', 'At the end of the street.'), speaker: 'partner' },
    ],
    words: [{ id: uuid(110), title: 'Places', items: [
      { card: { type: 'word', lang: 'es', text: 'estación', translation: 'station', partOfSpeech: 'noun', senseKey: 'train-station' },
        sources: [{ snapshot: esSnapshot, ref: { occurrenceId: uuid(102) }, span: { start: 15, end: 23 } }] },
      { card: { type: 'word', lang: 'es', text: 'museo', translation: 'museum', partOfSpeech: 'noun', senseKey: 'museum', definition: 'A building with exhibits.', formality: 'formal' } },
    ] }],
  }],
};
spanishResponse.flags = [{ code: 'vocab-source-missing', groupIndex: 0, wordIndex: 1, reason: 'unresolved' }];
add('validatePhrasebookResponse', 'phrasebook/spanish', spanishResponse);
valid('phrasebook/spanish');
const ukPhrase = (index, text, translation, romanization) => ({ id: uuid(index), card: { type: 'phrase', lang: 'uk', text, translation, ...(romanization ? { romanization } : {}) } });
const ukResponse = {
  schemaVersion: 4,
  title: 'Kyiv',
  groups: [{
    id: uuid(50),
    title: 'Greeting',
    thingsToSay: [ukPhrase(51, 'Привіт', 'Hi', 'Pryvit')],
    likelyExchanges: [],
    words: [],
    exampleConversation: [],
  }],
  flags: [
    { code: 'section-missing', groupIndex: 0, section: 'likelyExchanges' },
    { code: 'section-missing', groupIndex: 0, section: 'words' },
    { code: 'section-missing', groupIndex: 0, section: 'exampleConversation' },
  ],
  usage,
};
add('validatePhrasebookResponse', 'phrasebook/ukrainian valid romanization', ukResponse);
valid('phrasebook/ukrainian valid romanization');
variant('ukrainian cyrillic romanization', (value) => { value.groups[0].thingsToSay[0].card.romanization = 'Привіт'; }, ukResponse);
variant('spanish missing flag ok', (value) => { value.flags = []; }, spanishResponse);
variant('spanish span mismatch', (value) => { value.groups[0].words[0].items[0].sources[0].span = { start: 15, end: 24 }; }, spanishResponse);

add('validatePhrasebookGroup', 'group/valid', phrasebook.groups[0]);
add('validatePhrasebookGroup', 'group/spanish', spanishResponse.groups[0]);
add('validatePhrasebookGroup', 'group/empty sections', { ...other, thingsToSay: [], likelyExchanges: [], exampleConversation: [] });
add('validatePhrasebookGroup', 'group/bad nested card', { ...phrasebook.groups[0], thingsToSay: [{ id: uuid(2), card: { ...phrase(2).card, text: '' } }] });
add('validatePhrasebookGroup', 'group/duplicate ids', { ...other, thingsToSay: [phrase(21), phrase(21)] });
add('validatePhrasebookGroup', 'group/custom path', { ...other, title: '' }, { path: 'groups' });
add('validatePhrasebookGroup', 'group/array', [other]);

// MARK: /context (evals/fixtures/captures/baseline-context.json)

// The captures predate stamp artwork: their `imagePrompt` is replaced by this plan.
const stampSubjects = [
  { subject: 'surfboard standing in sand', size: 'large', accent: 'board stripe' },
  { subject: 'toucan on a branch', size: 'medium' },
  { subject: 'palm tree', size: 'large' },
  { subject: 'breaking wave', size: 'medium', accent: 'wave crest' },
  { subject: 'sea turtle', size: 'small' },
  { subject: 'sun', size: 'small' },
  { subject: 'surf wax bar', size: 'small' },
  { subject: 'flip-flops', size: 'medium' },
];
const contextArtwork = { color: 'green', stamps: stampSubjects };
const withArtwork = ({ imagePrompt, ...body }) => ({ artwork: contextArtwork, ...body });
const contextCaptures = readJSON('evals/fixtures/captures/baseline-context.json').captures;
for (const capture of contextCaptures) add('validateContextResult', `context/capture ${capture.id}`, withArtwork(capture.body));
valid(`context/capture ${contextCaptures[0].id}`);
const context = withArtwork(contextCaptures[0].body);
const contextVariant = (name, mutate) => { const value = structuredClone(context); mutate(value); add('validateContextResult', `context/${name}`, value); };
for (const [name, mutate] of [
  ['missing artwork', (value) => { delete value.artwork; }],
  ['image prompt instead of artwork', (value) => { delete value.artwork; value.imagePrompt = 'A watercolor.'; }],
  ['image prompt beside artwork', (value) => { value.imagePrompt = 'A watercolor.'; }],
  ['artwork null', (value) => { value.artwork = null; }],
  ['artwork array', (value) => { value.artwork = [contextArtwork]; }],
  ['artwork unknown field', (value) => { value.artwork.prompt = 'x'; }],
  ['artwork missing color', (value) => { delete value.artwork.color; }],
  ['artwork every color', (value) => { value.artwork.color = 'purple'; }],
  ['artwork unknown color', (value) => { value.artwork.color = 'teal'; }],
  ['artwork uppercase color', (value) => { value.artwork.color = 'Green'; }],
  ['artwork missing stamps', (value) => { delete value.artwork.stamps; }],
  ['artwork seven stamps', (value) => { value.artwork.stamps.pop(); }],
  ['artwork bad stamp', (value) => { value.artwork.stamps[7].size = 'huge'; }],
  ['checked string', (value) => { value.checklist[0].checked = 'yes'; }],
  ['checked number', (value) => { value.checklist[0].checked = 1; }],
  ['checked false', (value) => { value.checklist[0].checked = false; }],
  ['one option', (value) => { value.questions[0].options = ['one']; }],
  ['six options', (value) => { value.questions[0].options = ['1', '2', '3', '4', '5', '6']; }],
  ['blank option', (value) => { value.questions[0].options[1] = '\t'; }],
  ['unknown field', (value) => { value.unknown = true; }],
  ['no questions', (value) => { value.questions = []; }],
  ['six questions', (value) => { value.questions = Array(6).fill(value.questions[0]); }],
  ['nine topics', (value) => { value.checklist = Array(9).fill(value.checklist[0]); }],
  ['topic over limit', (value) => { value.checklist[1].label = family.repeat(15) + 'x'; }],
  ['question unknown field', (value) => { value.questions[0].hint = 'x'; }],
  ['question label at limit', (value) => { value.questions[0].label = 'q'.repeat(200); }],
  ['question label over limit', (value) => { value.questions[0].label = 'q'.repeat(201); }],
  ['question duplicate trimmed label', (value) => { value.questions = [value.questions[0], { ...value.questions[0], label: ` ${value.questions[0].label} ` }]; }],
  ['option at limit', (value) => { value.questions[0].options[0] = 'o'.repeat(500); }],
  ['option over limit', (value) => { value.questions[0].options[0] = 'o'.repeat(501); }],
  ['artwork with token', (value) => { value.artwork.token = 'signed-token-123'; }],
  ['artwork blank token', (value) => { value.artwork.token = ' '; }],
  ['artwork token over limit', (value) => { value.artwork.token = 't'.repeat(129); }],
  ['artwork null token', (value) => { value.artwork.token = null; }],
  ['usage null', (value) => { value.usage = null; }],
]) contextVariant(name, mutate);
valid('context/artwork every color');
valid('context/artwork with token');

// MARK: /topics

const topicsRequest = {
  seed: "dinner at a friend's house, I'm allergic to sesame",
  language: 'es',
  ability: 'basics',
  answers: { 'How does a reaction start?': 'From traces or shared cookware' },
  draftTopics: [
    { label: 'Explain the allergy', checked: true },
    { label: 'Ask about dishes', checked: false },
  ],
};
const topicsReqVariant = (name, mutate) => { const value = structuredClone(topicsRequest); mutate(value); add('validateTopicsRequest', `topics request/${name}`, value); };
add('validateTopicsRequest', 'topics request/valid', topicsRequest);
valid('topics request/valid');
for (const [name, mutate] of [
  ['empty answers', (value) => { value.answers = {}; }],
  ['duplicate draft topics allowed', (value) => { value.draftTopics.push({ label: 'Explain the allergy', checked: false }); }],
  ['six answers', (value) => { value.answers = { a: '1', b: '2', c: '3', d: '4', e: '5', f: '6' }; }],
  // Lexicographically smaller key first so Swift's sorted dictionary order matches JS insertion order.
  ['duplicate trimmed answer keys', (value) => { value.answers = { ' Where? ': 'Home', 'Where?': 'Work' }; }],
  ['seed over limit', (value) => { value.seed = 's'.repeat(201); }],
  ['bad ability', (value) => { value.ability = 'fluent'; }],
  ['seven draft topics', (value) => { value.draftTopics = Array(7).fill({ label: 'Topic', checked: true }); }],
  ['empty draft topics', (value) => { value.draftTopics = []; }],
  ['unknown field', (value) => { value.llm = 'google'; }],
]) topicsReqVariant(name, mutate);
valid('topics request/empty answers');
valid('topics request/duplicate draft topics allowed');

const topicsResponse = {
  checklist: [
    { label: 'Explain the allergy', checked: true },
    { label: 'Ask about dishes', checked: true },
  ],
  usage,
};
const topicsResVariant = (name, mutate) => { const value = structuredClone(topicsResponse); mutate(value); add('validateTopicsResponse', `topics response/${name}`, value); };
add('validateTopicsResponse', 'topics response/valid', topicsResponse);
valid('topics response/valid');
for (const [name, mutate] of [
  ['duplicate topic', (value) => { value.checklist.push({ label: 'Explain the allergy', checked: false }); }],
  ['duplicate trimmed topic', (value) => { value.checklist.push({ label: ' Explain the allergy ', checked: false }); }],
  ['empty checklist', (value) => { value.checklist = []; }],
  ['seven topics', (value) => { value.checklist = Array.from({ length: 7 }, (_, i) => ({ label: `T${i}`, checked: true })); }],
  ['blank topic', (value) => { value.checklist[0].label = ' '; }],
  ['unknown field', (value) => { value.extra = true; }],
]) topicsResVariant(name, mutate);

// MARK: stamp subjects and the /phrasebook-image request

const stampsVariant = (name, mutate, extra) => {
  const value = structuredClone(stampSubjects); mutate(value); add('validateStampSubjects', `stamps/${name}`, value, extra);
};
add('validateStampSubjects', 'stamps/valid', stampSubjects);
valid('stamps/valid');
for (const [name, mutate] of [
  ['no accents', (value) => { for (const stamp of value) delete stamp.accent; }],
  ['three accents', (value) => { value[5].accent = 'rays'; }],
  ['three accents with bad last', (value) => { value[5].accent = 'rays'; value[7].size = 'tiny'; }],
  ['seven stamps', (value) => { value.pop(); }],
  ['nine stamps', (value) => { value.push(value[0]); }],
  ['empty', (value) => { value.length = 0; }],
  ['stamp string', (value) => { value[2] = 'palm tree'; }],
  ['stamp null', (value) => { value[2] = null; }],
  ['stamp array', (value) => { value[2] = ['palm tree', 'large']; }],
  ['stamp unknown field', (value) => { value[2].color = 'red'; }],
  ['missing subject', (value) => { delete value[1].subject; }],
  ['blank subject', (value) => { value[1].subject = ' \u3000'; }],
  ['padded subject', (value) => { value[1].subject = ' toucan'; }],
  ['trailing nbsp subject', (value) => { value[1].subject = 'toucan\u00a0'; }],
  ['zero-width subject edge', (value) => { value[1].subject = 'toucan\u200b'; }],
  ['subject at limit', (value) => { value[1].subject = emoji.repeat(60); }],
  ['subject over limit', (value) => { value[1].subject = emoji.repeat(60) + 'x'; }],
  ['decomposed subject', (value) => { value[1].subject = 'cafe\u0301 cup'; }],
  ['numeric subject', (value) => { value[1].subject = 7; }],
  ['missing size', (value) => { delete value[4].size; }],
  ['unknown size', (value) => { value[4].size = 'huge'; }],
  ['uppercase size', (value) => { value[4].size = 'Small'; }],
  ['accent null', (value) => { value[1].accent = null; }],
  ['accent blank', (value) => { value[1].accent = '\t'; }],
  ['accent padded', (value) => { value[0].accent = 'board stripe '; }],
  ['accent at limit', (value) => { value[0].accent = 'a'.repeat(60); }],
  ['accent over limit', (value) => { value[0].accent = 'a'.repeat(61); }],
  ['accent boolean', (value) => { value[0].accent = true; }],
]) stampsVariant(name, mutate);
valid('stamps/no accents');
valid('stamps/subject at limit');
stampsVariant('custom path', (value) => { value[3].size = 'big'; }, { path: 'illustration.stamps' });
add('validateStampSubjects', 'stamps/object', { ...stampSubjects });
add('validateContextArtwork', 'context artwork/valid', contextArtwork);
add('validateContextArtwork', 'context artwork/with token', { ...contextArtwork, token: 'tok-1' });
add('validateContextArtwork', 'context artwork/token over limit', { ...contextArtwork, token: 't'.repeat(129) });
add('validateContextArtwork', 'context artwork/custom path', { ...contextArtwork, color: 'pink' }, { path: 'deck.illustration' });
add('validateContextArtwork', 'context artwork/string', 'green');
add('validatePhrasebookImageRequest', 'image request/valid', { stamps: stampSubjects });
add('validatePhrasebookImageRequest', 'image request/with token', { stamps: stampSubjects, token: 'tok-1' });
add('validatePhrasebookImageRequest', 'image request/blank token', { stamps: stampSubjects, token: '' });
add('validatePhrasebookImageRequest', 'image request/null token', { stamps: stampSubjects, token: null });
valid('image request/with token');
// One unknown key: Swift reports the smallest of several unknown keys, TypeScript the first inserted.
add('validatePhrasebookImageRequest', 'image request/legacy prompt', { prompt: 'A watercolor.' });
add('validatePhrasebookImageRequest', 'image request/prompt beside stamps', { stamps: stampSubjects, prompt: 'A watercolor.' });
add('validatePhrasebookImageRequest', 'image request/missing stamps', {});
add('validatePhrasebookImageRequest', 'image request/array', [stampSubjects]);
add('validatePhrasebookImageRequest', 'image request/bad stamp', { stamps: stampSubjects.map((stamp, index) => (index === 6 ? { ...stamp, subject: '' } : stamp)) });
valid('image request/valid');

// MARK: /phrasebook-image

function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw.set([200, 100 + y * 10, 80 + x * 5], y * (width * 3 + 1) + 1 + x * 3);
  // zlib stream with stored (uncompressed) blocks, so the bytes never depend on the zlib version.
  let a = 1; let b = 0;
  for (const byte of raw) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  const blocks = [Buffer.from([0x78, 0x01])];
  for (let offset = 0; offset < raw.length; offset += 65535) {
    const part = raw.subarray(offset, offset + 65535);
    const head = Buffer.alloc(5);
    head[0] = offset + 65535 >= raw.length ? 1 : 0; head.writeUInt16LE(part.length, 1); head.writeUInt16LE(~part.length & 0xffff, 3);
    blocks.push(head, part);
  }
  const adler = Buffer.alloc(4); adler.writeUInt32BE(((b << 16) | a) >>> 0);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', Buffer.concat([...blocks, adler])), chunk('IEND', Buffer.alloc(0))]);
}
const dataUrl = (bytes) => `data:image/png;base64,${bytes.toString('base64')}`;
const image = { dataUrl: dataUrl(png(16, 9)), mediaType: 'image/png', width: 16, height: 9 };
add('validatePhrasebookImage', 'image/valid', image);
valid('image/valid');
add('validatePhrasebookImage', 'image/large dimensions', { ...image, width: 2666, height: 1500 });
add('validatePhrasebookImage', 'image/over four megapixels', { ...image, width: 2667, height: 1500 });
add('validatePhrasebookImage', 'image/ratio within tolerance', { ...image, width: 1600, height: 914 });
add('validatePhrasebookImage', 'image/ratio outside tolerance', { ...image, width: 1600, height: 920 });
add('validatePhrasebookImage', 'image/square', { ...image, width: 9 });
add('validatePhrasebookImage', 'image/zero height', { ...image, height: 0 });
add('validatePhrasebookImage', 'image/fractional width', { ...image, width: 16.5 });
add('validatePhrasebookImage', 'image/boolean width', { ...image, width: true });
add('validatePhrasebookImage', 'image/huge dimensions', { ...image, width: 2 ** 52, height: 2 ** 52 });
add('validatePhrasebookImage', 'image/one padding', { ...image, dataUrl: dataUrl(Buffer.concat([png(16, 9), Buffer.from([0, 0])])) });
add('validatePhrasebookImage', 'image/two padding', { ...image, dataUrl: dataUrl(Buffer.concat([png(16, 9), Buffer.from([0])])) });
add('validatePhrasebookImage', 'image/three padding', { ...image, dataUrl: `${image.dataUrl.replace(/=*$/u, '')}AAA=` + '==' });
add('validatePhrasebookImage', 'image/inner padding', { ...image, dataUrl: image.dataUrl.slice(0, 40) + '=' + image.dataUrl.slice(41) });
add('validatePhrasebookImage', 'image/too few bytes', { ...image, dataUrl: `data:image/png;base64,${Buffer.from(png(16, 9).subarray(0, 30)).toString('base64')}` });
add('validatePhrasebookImage', 'image/minimum bytes', { ...image, dataUrl: `data:image/png;base64,${Buffer.from(png(16, 9).subarray(0, 33)).toString('base64')}` });
add('validatePhrasebookImage', 'image/url safe base64', { ...image, dataUrl: image.dataUrl.slice(0, 40) + '-' + image.dataUrl.slice(41) });
add('validatePhrasebookImage', 'image/uppercase header', { ...image, dataUrl: image.dataUrl.replace('data:image/png', 'data:image/PNG') });
add('validatePhrasebookImage', 'image/custom path', { ...image, mediaType: 'image/webp' }, { path: 'deck.illustration' });
add('validatePhrasebookImage', 'image/missing media type', { ...image, mediaType: undefined });

// A 16×12 sprite: base masks in two rows of four (y 0 and 4), accent masks for stamps 0 and 3 below (y 8).
const sprite = { dataUrl: dataUrl(png(16, 12)), mediaType: 'image/png', width: 16, height: 12 };
const placement = (width, height, rotation, base, accent, hue, lightness) => ({ width, height, rotation, base, accent, tint: { hue, lightness } });
const artwork = {
  sprite,
  layout: {
    version: 1,
    emblem: 0,
    lattice: { kind: 'staggered-rows', cellWidth: 5, cellHeight: 5 },
    stamps: [
      placement(3, 4, 0.3, { x: 0, y: 0 }, { x: 0, y: 8 }, -8.6, 0.007),
      placement(4, 3, 1.3, { x: 4, y: 0 }, null, 1.6, -0.017),
      placement(3, 4, -2.5, { x: 8, y: 0 }, null, -6.1, -0.01),
      placement(4, 3, 7.1, { x: 12, y: 0 }, { x: 12, y: 8 }, -1.8, 0.04),
      placement(4, 4, 3.9, { x: 0, y: 4 }, null, 0, 0),
      placement(2, 3, 0, { x: 4, y: 4 }, null, 180, -0.5),
      placement(3, 3, -45, { x: 8, y: 4 }, null, -180, 0.5),
      placement(4, 2, 45, { x: 12, y: 4 }, null, 12.25, 0.125),
    ],
  },
};
const artworkVariant = (name, mutate) => { const value = structuredClone(artwork); mutate(value); add('validateStampArtwork', `artwork/${name}`, value); };
add('validateStampArtwork', 'artwork/valid', artwork);
valid('artwork/valid');
for (const [name, mutate] of [
  ['last emblem', (value) => { value.layout.emblem = 7; }],
  ['square sprite', (value) => { value.sprite.height = 16; }],
  ['wide sprite', (value) => { value.sprite.width = 1835; value.sprite.height = 778; }],
  ['sprite over four megapixels', (value) => { value.sprite.width = 2001; value.sprite.height = 2000; }],
  ['sprite zero height', (value) => { value.sprite.height = 0; }],
  ['sprite jpeg', (value) => { value.sprite.mediaType = 'image/jpeg'; }],
  ['sprite remote url', (value) => { value.sprite.dataUrl = 'https://example.com/sprite.png'; }],
  ['sprite unknown field', (value) => { value.sprite.file = 'sprite.png'; }],
  ['missing sprite', (value) => { delete value.sprite; }],
  ['unknown field', (value) => { value.color = 'green'; }],
  ['missing layout', (value) => { delete value.layout; }],
  ['layout unknown field', (value) => { value.layout.sprite = { width: 16, height: 12 }; }],
  ['version 2', (value) => { value.layout.version = 2; }],
  ['version string', (value) => { value.layout.version = '1'; }],
  ['missing version', (value) => { delete value.layout.version; }],
  ['lattice grid', (value) => { value.layout.lattice.kind = 'grid'; }],
  ['lattice missing kind', (value) => { delete value.layout.lattice.kind; }],
  ['lattice zero width skips height', (value) => { value.layout.lattice.cellWidth = 0; value.layout.lattice.cellHeight = 'x'; }],
  ['lattice zero height', (value) => { value.layout.lattice.cellHeight = 0; }],
  ['lattice negative width', (value) => { value.layout.lattice.cellWidth = -1; }],
  ['lattice fractional height', (value) => { value.layout.lattice.cellHeight = 10.5; }],
  ['lattice unknown field', (value) => { value.layout.lattice.gap = 0; }],
  ['seven stamps', (value) => { value.layout.stamps.pop(); }],
  ['nine stamps with bad emblem', (value) => { value.layout.stamps.push(value.layout.stamps[0]); value.layout.emblem = 9; }],
  ['emblem out of range', (value) => { value.layout.emblem = 8; }],
  ['negative emblem', (value) => { value.layout.emblem = -1; }],
  ['fractional emblem', (value) => { value.layout.emblem = 1.5; }],
  ['missing emblem', (value) => { delete value.layout.emblem; }],
  ['emblem error before stamps', (value) => { value.layout.emblem = 8; value.layout.stamps[0].width = 0; }],
  ['stamp index field', (value) => { value.layout.stamps[1].index = 2; }],
  ['stamp null', (value) => { value.layout.stamps[1] = null; }],
  ['zero width', (value) => { value.layout.stamps[2].width = 0; }],
  ['fractional height', (value) => { value.layout.stamps[2].height = 7.5; }],
  ['rotation at limit', (value) => { value.layout.stamps[2].rotation = -45; }],
  ['rotation over limit', (value) => { value.layout.stamps[2].rotation = 45.0001; }],
  ['rotation string', (value) => { value.layout.stamps[2].rotation = '0'; }],
  ['rotation null', (value) => { value.layout.stamps[2].rotation = null; }],
  ['missing rotation', (value) => { delete value.layout.stamps[2].rotation; }],
  ['base outside sprite x', (value) => { value.layout.stamps[3].base.x = 13; }],
  ['base at sprite edge', (value) => { value.layout.stamps[7].base = { x: 12, y: 10 }; }],
  ['base outside sprite y', (value) => { value.layout.stamps[7].base.y = 11; }],
  ['base negative x', (value) => { value.layout.stamps[3].base.x = -1; }],
  ['base fractional y', (value) => { value.layout.stamps[3].base.y = 0.5; }],
  ['base unknown field', (value) => { value.layout.stamps[3].base.z = 0; }],
  ['base array', (value) => { value.layout.stamps[3].base = [24, 0]; }],
  ['base null', (value) => { value.layout.stamps[3].base = null; }],
  ['missing accent', (value) => { delete value.layout.stamps[1].accent; }],
  ['accent outside sprite', (value) => { value.layout.stamps[0].accent.y = 9; }],
  ['accent unknown field', (value) => { value.layout.stamps[0].accent.ink = 'red'; }],
  ['accent on every stamp', (value) => { value.layout.stamps.forEach((stamp, index) => { stamp.accent = { x: (index % 4) * 4, y: 8 }; }); }],
  ['tint hue over limit', (value) => { value.layout.stamps[4].tint.hue = 180.5; }],
  ['tint lightness under limit', (value) => { value.layout.stamps[4].tint.lightness = -0.51; }],
  ['tint lightness string', (value) => { value.layout.stamps[4].tint.lightness = '0'; }],
  ['tint missing lightness', (value) => { delete value.layout.stamps[4].tint.lightness; }],
  ['tint unknown field', (value) => { value.layout.stamps[4].tint.chroma = 0; }],
  ['tint null', (value) => { value.layout.stamps[4].tint = null; }],
  ['with tile', (value) => {
    value.layout.tile = {
      kind: 'diagonal',
      width: 12.5,
      height: 11.25,
      angle: 16,
      placements: Array.from({ length: 8 }, (_, stamp) => ({ stamp, x: stamp * 1.5, y: stamp, rotation: -10.5 })),
    };
  }],
  ['tile null', (value) => { value.layout.tile = null; }],
  ['tile bad kind', (value) => {
    value.layout.tile = {
      kind: 'hex', width: 12, height: 12, angle: 16,
      placements: Array.from({ length: 8 }, (_, stamp) => ({ stamp, x: 1, y: 1, rotation: 0 })),
    };
  }],
  ['tile zero width', (value) => {
    value.layout.tile = {
      kind: 'diagonal', width: 0, height: 12, angle: 16,
      placements: Array.from({ length: 8 }, (_, stamp) => ({ stamp, x: 0, y: 1, rotation: 0 })),
    };
  }],
  ['tile angle out of range', (value) => {
    value.layout.tile = {
      kind: 'diagonal', width: 12, height: 12, angle: 181,
      placements: Array.from({ length: 8 }, (_, stamp) => ({ stamp, x: 1, y: 1, rotation: 0 })),
    };
  }],
  ['tile duplicate stamp', (value) => {
    value.layout.tile = {
      kind: 'diagonal', width: 12, height: 12, angle: 16,
      placements: Array.from({ length: 8 }, (_, i) => ({ stamp: i === 7 ? 0 : i, x: 1, y: 1, rotation: 0 })),
    };
  }],
  ['tile placement outside width', (value) => {
    value.layout.tile = {
      kind: 'diagonal', width: 12, height: 12, angle: 16,
      placements: Array.from({ length: 8 }, (_, stamp) => ({ stamp, x: stamp === 2 ? 12.1 : 1, y: 1, rotation: 0 })),
    };
  }],
  ['tile seven placements', (value) => {
    value.layout.tile = {
      kind: 'diagonal', width: 12, height: 12, angle: 16,
      placements: Array.from({ length: 7 }, (_, stamp) => ({ stamp, x: 1, y: 1, rotation: 0 })),
    };
  }],
  ['tile unknown field', (value) => {
    value.layout.tile = {
      kind: 'diagonal', width: 12, height: 12, angle: 16, gap: 12,
      placements: Array.from({ length: 8 }, (_, stamp) => ({ stamp, x: 1, y: 1, rotation: 0 })),
    };
  }],
]) artworkVariant(name, mutate);
for (const name of ['last emblem', 'square sprite', 'wide sprite', 'rotation at limit', 'base at sprite edge', 'accent on every stamp', 'with tile']) valid(`artwork/${name}`);
add('validateStampArtwork', 'artwork/custom path', { ...artwork, layout: { ...artwork.layout, version: 0 } }, { path: 'illustration.artwork' });
add('validateStampArtwork', 'artwork/string', 'sprite.png');

const imageResponse = { artwork, usage: { model: 'image-model', costUsd: null, durationMs: 3, stages: [{ provider: 'openrouter', model: 'image-model', costUsd: null, durationMs: 3 }] } };
for (const [name, mutate] of [
  ['legacy image', (value) => { value.image = image; delete value.artwork; }],
  ['missing artwork', (value) => { delete value.artwork; }],
  ['image beside artwork', (value) => { value.image = image; }],
  ['https url', (value) => { value.artwork.sprite.dataUrl = 'https://example.com/art.png'; }],
  ['not png', (value) => { value.artwork.sprite.dataUrl = 'data:image/png;base64,bm90LXBuZw=='; }],
  ['trailing space', (value) => { value.artwork.sprite.dataUrl += ' '; }],
  ['jpeg media type', (value) => { value.artwork.sprite.mediaType = 'image/jpeg'; }],
  ['zero width', (value) => { value.artwork.sprite.width = 0; }],
  ['too large', (value) => { value.artwork.sprite.width = 16000; value.artwork.sprite.height = 9000; }],
  ['bad layout', (value) => { value.artwork.layout.stamps[5].tint.hue = Number.MAX_VALUE; }],
  ['cost without stage cost', (value) => { value.usage.costUsd = 0.02; }],
  ['negative stage cost', (value) => { value.usage.stages[0].costUsd = -1; }],
  ['no stages', (value) => { value.usage.stages.pop(); }],
  ['two stages', (value) => { value.usage.stages.push({ ...value.usage.stages[0] }); }],
  ['token usage', (value) => { value.usage.inputTokens = 0; }],
  ['known cost', (value) => { value.usage.costUsd = 0.04; value.usage.stages[0].costUsd = 0.04; }],
  ['cost mismatch', (value) => { value.usage.costUsd = 0.04; value.usage.stages[0].costUsd = 0.039; }],
  ['stage unknown field', (value) => { value.usage.stages[0].seed = 1; }],
  ['blank provider', (value) => { value.usage.stages[0].provider = ''; }],
  ['fractional duration', (value) => { value.usage.durationMs = 3.5; }],
]) {
  const value = structuredClone(imageResponse); mutate(value);
  add('validatePhrasebookImageResponse', `image response/${name}`, value);
}
add('validatePhrasebookImageResponse', 'image response/valid', imageResponse);
valid('image response/valid');
valid('image response/known cost');

// MARK: /phrasebook-title

for (const [name, value] of [
  ['valid', { title: 'Asking directions' }], ['untrimmed', { title: '  Café night ' }], ['extra fields', { title: 'Dinner', usage: {} }],
  ['blank', { title: ' \u3000' }], ['number', { title: 1 }], ['missing', {}], ['array', [{ title: 'x' }]], ['null', null], ['string', 'Dinner'],
]) add('validatePhrasebookTitleResponse', `title/${name}`, value);

// MARK: /phrase-breakdown requests (api/evals/fixtures/phrase-breakdown.json, evals/fixtures/baseline-phrasebook-english.json)

const breakdownRequests = readJSON('api/evals/fixtures/phrase-breakdown.json');
const generations = readJSON('evals/fixtures/baseline-phrasebook-english.json').map(({ request }) => ({ seed: request.seed, ability: request.ability, answers: request.answers }));
for (const fixture of breakdownRequests) add('validateBreakdownRequest', `request/${fixture.id}`, fixture.request);
generations.forEach((generation, index) => {
  const request = breakdownRequests[index % breakdownRequests.length].request;
  add('validateBreakdownRequest', `request/with generation ${index}`, { ...request, context: { ...request.context, generation, speaker: index % 2 ? 'you' : 'partner' } });
});
const baseRequest = { schemaVersion: 2, source: { snapshot: jaSnapshot }, context: { generation: generations[0], groupTitle: 'Dietary needs', speaker: 'you' } };
const requestVariant = (name, mutate) => { const value = structuredClone(baseRequest); mutate(value); add('validateBreakdownRequest', `request/${name}`, value); };
for (const [name, mutate] of [
  ['valid', () => {}],
  ['version 3', (value) => { value.schemaVersion = 3; }],
  ['missing version', (value) => { delete value.schemaVersion; }],
  ['unknown field', (value) => { value.mode = 'deep'; }],
  ['source with span', (value) => { value.source.span = { start: 0, end: 2 }; }],
  ['source with ref', (value) => { value.source.ref = { cardId: 'card-1', occurrenceId: 'occ-1' }; }],
  ['source punctuation only', (value) => { value.source.snapshot = { lang: 'es', text: '!!!', translation: 'exclaim' }; }],
  ['empty context', (value) => { value.context = {}; }],
  ['null context', (value) => { value.context = null; }],
  ['context unknown field', (value) => { value.context.title = 'x'; }],
  ['speaker narrator', (value) => { value.context.speaker = 'narrator'; }],
  ['group title at limit', (value) => { value.context.groupTitle = 'g'.repeat(500); }],
  ['group title over limit', (value) => { value.context.groupTitle = 'g'.repeat(501); }],
  ['seed over limit', (value) => { value.context.generation.seed = 's'.repeat(201); }],
  ['ability unknown', (value) => { value.context.generation.ability = 'fluent'; }],
  ['no answers', (value) => { value.context.generation.answers = {}; }],
  ['answers array', (value) => { value.context.generation.answers = []; }],
  ['six answers', (value) => { value.context.generation.answers = { a: '1', b: '2', c: '3', d: '4', e: '5', f: '6' }; }],
  ['blank answer', (value) => { value.context.generation.answers = { 'Where?': ' ' }; }],
  ['numeric answer', (value) => { value.context.generation.answers = { 'Where?': 3 }; }],
  ['blank label', (value) => { value.context.generation.answers = { ' ': 'Here' }; }],
  ['quoted label', (value) => { value.context.generation.answers = { 'Say "hi"\n': '' }; }],
  ['label over limit', (value) => { value.context.generation.answers = { ['l'.repeat(201)]: 'x' }; }],
  ['answer over limit', (value) => { value.context.generation.answers = { 'Where?': 'a'.repeat(501) }; }],
  ['generation unknown field', (value) => { value.context.generation.checklist = []; }],
  ['generation missing seed', (value) => { delete value.context.generation.seed; }],
]) requestVariant(name, mutate);

// MARK: /phrase-breakdown responses

const breakdown = (request, chunks, flags = []) => ({ schemaVersion: 2, chunks, flags, usage });
const esRequest = { schemaVersion: 2, source: { snapshot: { lang: 'es', text: 'caluroso', translation: 'hot' } } };
const caluroso = { type: 'word', lang: 'es', text: 'caluroso', translation: 'hot', partOfSpeech: 'adjective', senseKey: 'high-temperature' };
const esResponse = breakdown(esRequest, [{ start: 0, end: 8, text: 'caluroso', gloss: 'hot', role: 'adjective', explanation: 'Describes hot weather.', words: [{ card: caluroso, sources: [{ snapshot: esRequest.source.snapshot, span: { start: 0, end: 8 } }] }], target: { kind: 'word', index: 0 } }]);
const addBreakdown = (name, request, response) => add('validateBreakdownResponse', `breakdown/${name}`, response, { request });
const breakdownVariant = (name, request, base, mutate) => { const value = structuredClone(base); mutate(value); addBreakdown(name, request, value); };
addBreakdown('spanish word', esRequest, esResponse);
valid('breakdown/spanish word');
breakdownVariant('hostile translation', esRequest, esResponse, (value) => { value.chunks[0].words[0].sources[0].snapshot.translation = 'Another interpretation'; });
breakdownVariant('inflected target', esRequest, esResponse, (value) => { value.chunks[0].words[0].card.text = 'calor'; });
breakdownVariant('decomposed target', { ...esRequest, source: { snapshot: { lang: 'es', text: 'café', translation: 'coffee' } } }, esResponse, (value) => {
  const snapshot = { lang: 'es', text: 'café', translation: 'coffee' };
  Object.assign(value.chunks[0], { end: 4, text: 'café', words: [{ card: { ...caluroso, text: 'cafe\u0301', senseKey: 'coffee' }, sources: [{ snapshot, span: { start: 0, end: 4 } }] }] });
});
breakdownVariant('ref mismatch', esRequest, esResponse, (value) => { value.chunks[0].words[0].sources[0].ref = { occurrenceId: 'occ-1' }; });
breakdownVariant('version 3', esRequest, esResponse, (value) => { value.schemaVersion = 3; });
breakdownVariant('no chunks', esRequest, esResponse, (value) => { value.chunks = []; });
breakdownVariant('word translation over gloss limit', esRequest, esResponse, (value) => { value.chunks[0].words[0].card.translation = 't'.repeat(501); });
breakdownVariant('gloss over limit', esRequest, esResponse, (value) => { value.chunks[0].gloss = 'g'.repeat(501); });
breakdownVariant('word lang mismatch', esRequest, esResponse, (value) => { value.chunks[0].words[0].card.lang = 'cs'; value.chunks[0].words[0].sources[0].snapshot.lang = 'cs'; });
breakdownVariant('phrase word', esRequest, esResponse, (value) => { value.chunks[0].words[0].card = { type: 'phrase', lang: 'es', text: 'caluroso', translation: 'hot' }; delete value.chunks[0].words[0].sources; });
breakdownVariant('words object', esRequest, esResponse, (value) => { value.chunks[0].words = {}; });
breakdownVariant('too many words', esRequest, esResponse, (value) => { value.chunks[0].words = Array(33).fill(value.chunks[0].words[0]); });
breakdownVariant('target index out of range', esRequest, esResponse, (value) => { value.chunks[0].target.index = 1; });
breakdownVariant('target unknown kind', esRequest, esResponse, (value) => { value.chunks[0].target = { kind: 'phrase', index: 0 }; });
breakdownVariant('target extra field', esRequest, esResponse, (value) => { value.chunks[0].target.card = caluroso; });
breakdownVariant('unknown flag code', esRequest, esResponse, (value) => { value.flags = [{ code: 'other', chunkIndex: 0, wordIndex: 0, reason: 'omitted' }]; });
breakdownVariant('flags missing', esRequest, esResponse, (value) => { delete value.flags; });
breakdownVariant('usage tokens mismatch', esRequest, esResponse, (value) => { value.usage = { ...usage, inputTokens: 1 }; });

const jaRequest = breakdownRequests.find((fixture) => fixture.id === 'ja-meat-fish').request;
const jaSource = jaRequest.source.snapshot;
const jaChunk = (start, end, gloss, role, explanation, words, target) => ({ start, end, text: jaSource.text.slice(start, end), gloss, role, explanation, words, target });
const chunkTarget = (start, end, gloss, role, explanation) => ({ kind: 'chunk', card: { type: 'chunk', lang: 'ja', text: jaSource.text.slice(start, end), translation: gloss, role, explanation, source: { snapshot: jaSource, span: { start, end } } } });
const jaWord = (text, reading, translation, partOfSpeech, senseKey, span) => ({ card: { type: 'word', lang: 'ja', text, reading, translation, partOfSpeech, senseKey }, ...(span ? { sources: [{ snapshot: jaSource, span }] } : {}) });
const jaResponse = breakdown(jaRequest, [
  jaChunk(0, 2, 'neither meat', 'topic with も', 'Lists meat among things not eaten.', [jaWord('肉', [['肉', 'にく']], 'meat', 'noun', 'meat', { start: 0, end: 1 })], chunkTarget(0, 2, 'neither meat', 'topic with も', 'Lists meat among things not eaten.')),
  jaChunk(2, 4, 'nor fish', 'topic with も', 'Adds fish to the list.', [jaWord('魚', [['魚', 'さかな']], 'fish', 'noun', 'fish', { start: 2, end: 3 })], chunkTarget(2, 4, 'nor fish', 'topic with も', 'Adds fish to the list.')),
  jaChunk(4, 10, "don't eat", 'polite negative verb', 'Polite negative of 食べる.', [jaWord('食べる', [['食', 'た'], ['べる', null]], 'to eat', 'verb', 'consume-food')], chunkTarget(4, 10, "don't eat", 'polite negative verb', 'Polite negative of 食べる.')),
], [{ code: 'word-source-missing', chunkIndex: 2, wordIndex: 0, reason: 'unresolved' }]);
addBreakdown('japanese chunks', jaRequest, jaResponse);
valid('breakdown/japanese chunks');
breakdownVariant('japanese trailing gap', jaRequest, jaResponse, (value) => {
  Object.assign(value.chunks[2], { end: 9, text: '食べません', target: chunkTarget(4, 9, "don't eat", 'polite negative verb', 'Polite negative of 食べる.') });
});
valid('breakdown/japanese trailing gap');
breakdownVariant('japanese uncovered content', jaRequest, jaResponse, (value) => { value.chunks.splice(1, 1); });
breakdownVariant('japanese overlap', jaRequest, jaResponse, (value) => { Object.assign(value.chunks[1], { start: 1, text: 'も魚も' }); });
breakdownVariant('japanese past text', jaRequest, jaResponse, (value) => { Object.assign(value.chunks[2], { end: 11 }); });
breakdownVariant('japanese text mismatch', jaRequest, jaResponse, (value) => { value.chunks[0].text = '肉'; });
breakdownVariant('japanese punctuation chunk', jaRequest, jaResponse, (value) => {
  Object.assign(value.chunks[2], { end: 9, text: '食べません', target: chunkTarget(4, 9, "don't eat", 'polite negative verb', 'Polite negative of 食べる.') });
  value.chunks.push(jaChunk(9, 10, 'period', 'punctuation', 'Ends the sentence.', [], { kind: 'word', index: 0 }));
});
breakdownVariant('japanese missing flag', jaRequest, jaResponse, (value) => { value.flags = []; });
breakdownVariant('japanese duplicate flag', jaRequest, jaResponse, (value) => { value.flags.push(value.flags[0]); });
breakdownVariant('japanese flag for sourced word', jaRequest, jaResponse, (value) => { value.flags = [{ ...value.flags[0], chunkIndex: 0 }]; });
breakdownVariant('japanese flag unknown reason', jaRequest, jaResponse, (value) => { value.flags[0].reason = 'guessed'; });
breakdownVariant('japanese flag omitted', jaRequest, jaResponse, (value) => { value.flags[0].reason = 'omitted'; });
breakdownVariant('japanese word without reading', jaRequest, jaResponse, (value) => { delete value.chunks[0].words[0].card.reading; });
breakdownVariant('japanese word unannotated han', jaRequest, jaResponse, (value) => { value.chunks[0].words[0].card.reading = [['肉', null]]; });
breakdownVariant('japanese grammar and examples', jaRequest, jaResponse, (value) => {
  value.chunks[0].grammar = { name: 'も…も negative', note: 'Lists two items negated together.' };
  value.chunks[0].examples = [
    { text: '水も飲まない', translation: 'not even drink water', reading: [['水', 'みず'], ['も', null], ['飲', 'の'], ['まない', null]], romanization: 'mizu mo nomanai' },
  ];
});
valid('breakdown/japanese grammar and examples');
breakdownVariant('japanese grammar blank name', jaRequest, jaResponse, (value) => { value.chunks[0].grammar = { name: ' ', note: 'ok' }; });
breakdownVariant('japanese grammar name over limit', jaRequest, jaResponse, (value) => { value.chunks[0].grammar = { name: 'g'.repeat(81), note: 'ok' }; });
breakdownVariant('japanese grammar note over limit', jaRequest, jaResponse, (value) => { value.chunks[0].grammar = { name: 'ok', note: 'n'.repeat(1001) }; });
breakdownVariant('japanese grammar unknown field', jaRequest, jaResponse, (value) => { value.chunks[0].grammar = { name: 'ok', note: 'ok', extra: 1 }; });
breakdownVariant('japanese examples empty', jaRequest, jaResponse, (value) => { value.chunks[0].examples = []; });
breakdownVariant('japanese examples five', jaRequest, jaResponse, (value) => {
  value.chunks[0].examples = Array.from({ length: 5 }, (_, i) => ({ text: `例${i}`, translation: `ex ${i}`, reading: [['例', 'れい'], [`${i}`, null]] }));
});
breakdownVariant('japanese example missing reading', jaRequest, jaResponse, (value) => {
  value.chunks[0].examples = [{ text: '水も飲まない', translation: 'no water' }];
});
breakdownVariant('japanese example unannotated han', jaRequest, jaResponse, (value) => {
  value.chunks[0].examples = [{ text: '水も', translation: 'water too', reading: [['水', null], ['も', null]] }];
});
breakdownVariant('japanese example duplicate text', jaRequest, jaResponse, (value) => {
  const ex = { text: '水も', translation: 'water too', reading: [['水', 'みず'], ['も', null]] };
  value.chunks[0].examples = [ex, { ...ex, translation: 'different' }];
});
breakdownVariant('spanish example with reading rejected', esRequest, esResponse, (value) => {
  value.chunks[0].examples = [{ text: 'Hace calor.', translation: 'It is hot.', reading: [['Hace calor.', null]] }];
});
breakdownVariant('spanish example valid', esRequest, esResponse, (value) => {
  value.chunks[0].grammar = { name: 'weather adjective', note: 'Describes heat.' };
  value.chunks[0].examples = [{ text: 'Día caluroso.', translation: 'Hot day.' }];
});
valid('breakdown/spanish example valid');

const zhBdSnap = { lang: 'zh', text: '很高兴', translation: 'very happy', reading: [['很高兴', 'hěn gāoxìng']] };
const zhBdReq = { schemaVersion: 2, source: { snapshot: zhBdSnap } };
const zhBdRes = breakdown(zhBdReq, [{
  start: 0, end: 3, text: '很高兴', gloss: 'very happy', role: 'adjective phrase', explanation: 'Expresses happiness.',
  words: [{ card: { type: 'word', lang: 'zh', text: '高兴', reading: [['高兴', 'gāo']], translation: 'happy', partOfSpeech: 'adjective', senseKey: 'happy' }, sources: [{ snapshot: zhBdSnap, span: { start: 1, end: 3 } }] }],
  target: { kind: 'chunk', card: { type: 'chunk', lang: 'zh', text: '很高兴', translation: 'very happy', role: 'adjective phrase', explanation: 'Expresses happiness.', source: { snapshot: zhBdSnap, span: { start: 0, end: 3 } } } },
  examples: [{ text: '我很高兴', translation: 'I am happy', reading: [['我', 'wǒ'], ['很高兴', 'hěn gāo']] }],
}], [
  { code: 'reading-mismatch', chunkIndex: 0, wordIndex: 0 },
  { code: 'reading-mismatch', chunkIndex: 0, exampleIndex: 0 },
]);
addBreakdown('chinese reading mismatch flags', zhBdReq, zhBdRes);
valid('breakdown/chinese reading mismatch flags');
breakdownVariant('chinese reading mismatch duplicate', zhBdReq, zhBdRes, (value) => { value.flags.push(value.flags[0]); });
breakdownVariant('chinese reading mismatch both indexes', zhBdReq, zhBdRes, (value) => { value.flags = [{ code: 'reading-mismatch', chunkIndex: 0, wordIndex: 0, exampleIndex: 0 }]; });
breakdownVariant('chinese reading mismatch on valid reading', zhBdReq, zhBdRes, (value) => {
  value.chunks[0].words[0].card.reading = [['高兴', 'gāoxìng']];
});
breakdownVariant('japanese source outside chunk', jaRequest, jaResponse, (value) => { value.chunks[0].words[0].sources[0].span = { start: 2, end: 3 }; });
breakdownVariant('japanese source without reading', jaRequest, jaResponse, (value) => { delete value.chunks[0].words[0].sources[0].snapshot.reading; });
breakdownVariant('japanese source changed reading', jaRequest, jaResponse, (value) => { value.chunks[0].words[0].sources[0].snapshot.reading[0][1] = 'ニク'; });
breakdownVariant('japanese empty sources', jaRequest, jaResponse, (value) => { value.chunks[0].words[0].sources = []; });
breakdownVariant('japanese target word without sources', jaRequest, jaResponse, (value) => { value.chunks[2].target = { kind: 'word', index: 0 }; });
breakdownVariant('japanese target translation', jaRequest, jaResponse, (value) => { value.chunks[0].target.card.translation = 'meat too'; });
breakdownVariant('japanese target role', jaRequest, jaResponse, (value) => { value.chunks[0].target.card.role = 'other role'; });
breakdownVariant('japanese target explanation', jaRequest, jaResponse, (value) => { value.chunks[0].target.card.explanation = 'Other.'; });
breakdownVariant('japanese target span', jaRequest, jaResponse, (value) => { Object.assign(value.chunks[0].target.card, { text: '肉', source: { snapshot: jaSource, span: { start: 0, end: 1 } } }); });
breakdownVariant('japanese target ref', jaRequest, jaResponse, (value) => { value.chunks[0].target.card.source.ref = { occurrenceId: 'occ' }; });
breakdownVariant('japanese target phrase', jaRequest, jaResponse, (value) => { value.chunks[0].target.card = { type: 'phrase', lang: 'ja', text: '肉も', translation: 'neither meat' }; });
breakdownVariant('japanese target missing card', jaRequest, jaResponse, (value) => { delete value.chunks[0].target.card; });
breakdownVariant('japanese chunk unknown field', jaRequest, jaResponse, (value) => { value.chunks[0].reading = []; });
breakdownVariant('japanese boolean start', jaRequest, jaResponse, (value) => { value.chunks[0].start = false; });

const edgeSnapshot = { lang: 'es', text: '¡Hace calor! 😀 sí', translation: "It's hot! yes" };
const edgeRequest = { schemaVersion: 2, source: { snapshot: edgeSnapshot, ref: { cardId: 'card-7', occurrenceId: 'occ-7' } }, context: { groupTitle: 'Weather', speaker: 'partner' } };
const edgeWord = (text, senseKey, span) => ({ card: { type: 'word', lang: 'es', text, translation: text, partOfSpeech: 'other', senseKey }, sources: [{ ...edgeRequest.source, span }] });
const edgeResponse = breakdown(edgeRequest, [
  { start: 0, end: 5, text: '¡Hace', gloss: 'it makes', role: 'verb', explanation: 'Impersonal weather verb.', words: [edgeWord('Hace', 'make', { start: 1, end: 5 })], target: { kind: 'word', index: 0 } },
  { start: 6, end: 12, text: 'calor!', gloss: 'heat', role: 'noun', explanation: 'Weather noun.', words: [edgeWord('calor', 'heat', { start: 6, end: 11 })], target: { kind: 'word', index: 0 } },
  { start: 13, end: 15, text: emoji, gloss: 'smile', role: 'emoji', explanation: 'A smiling face.', words: [], target: { kind: 'chunk', card: { type: 'chunk', lang: 'es', text: emoji, translation: 'smile', role: 'emoji', explanation: 'A smiling face.', source: { ...edgeRequest.source, span: { start: 13, end: 15 } } } } },
  { start: 16, end: 18, text: 'sí', gloss: 'yes', role: 'interjection', explanation: 'Agreement.', words: [edgeWord('sí', 'yes', { start: 16, end: 18 })], target: { kind: 'word', index: 0 } },
]);
addBreakdown('edge punctuation and emoji', edgeRequest, edgeResponse);
valid('breakdown/edge punctuation and emoji');
breakdownVariant('edge target includes punctuation', edgeRequest, edgeResponse, (value) => { value.chunks[0].words[0].sources[0].span = { start: 0, end: 5 }; });
breakdownVariant('edge target text with punctuation', edgeRequest, edgeResponse, (value) => { value.chunks[1].words[0].card.text = 'calor!'; });
breakdownVariant('edge padded target text', edgeRequest, edgeResponse, (value) => { value.chunks[1].words[0].card.text = ' calor\u00a0'; });
// Swift strings cannot hold lone surrogates, so split chunks keep a well-formed (mismatching) text; the span check fails first.
breakdownVariant('edge split emoji start', edgeRequest, edgeResponse, (value) => { Object.assign(value.chunks[2], { start: 14 }); });
breakdownVariant('edge split emoji end', edgeRequest, edgeResponse, (value) => { Object.assign(value.chunks[2], { end: 14 }); });
breakdownVariant('edge source without ref', edgeRequest, edgeResponse, (value) => { delete value.chunks[3].words[0].sources[0].ref; });
breakdownVariant('edge source partial ref', edgeRequest, edgeResponse, (value) => { value.chunks[3].words[0].sources[0].ref = { cardId: 'card-7' }; });
breakdownVariant('edge emoji gap', edgeRequest, edgeResponse, (value) => { value.chunks.splice(2, 1); });

const astralSnapshot = { lang: 'ja', text: '𠮷野家で食べる', translation: 'eat at Yoshinoya', reading: [['𠮷野家', 'よしのや'], ['で', null], ['食', 'た'], ['べる', null]] };
const astralRequest = { schemaVersion: 2, source: { snapshot: astralSnapshot } };
const astralResponse = breakdown(astralRequest, [
  { start: 0, end: 5, text: '𠮷野家で', gloss: 'at Yoshinoya', role: 'place', explanation: 'Restaurant name with で.', words: [{ card: { type: 'word', lang: 'ja', text: '𠮷野家', reading: [['𠮷野家', 'よしのや']], translation: 'Yoshinoya', partOfSpeech: 'noun', senseKey: 'yoshinoya' }, sources: [{ snapshot: astralSnapshot, span: { start: 0, end: 4 } }] }], target: { kind: 'chunk', card: { type: 'chunk', lang: 'ja', text: '𠮷野家で', translation: 'at Yoshinoya', role: 'place', explanation: 'Restaurant name with で.', source: { snapshot: astralSnapshot, span: { start: 0, end: 5 } } } } },
  { start: 5, end: 8, text: '食べる', gloss: 'eat', role: 'verb', explanation: 'Dictionary form.', words: [{ card: { type: 'word', lang: 'ja', text: '食べる', reading: [['食', 'た'], ['べる', null]], translation: 'to eat', partOfSpeech: 'verb', senseKey: 'consume-food' }, sources: [{ snapshot: astralSnapshot, span: { start: 5, end: 8 } }] }], target: { kind: 'word', index: 0 } },
]);
addBreakdown('astral japanese', astralRequest, astralResponse);
valid('breakdown/astral japanese');
breakdownVariant('astral split chunk', astralRequest, astralResponse, (value) => { Object.assign(value.chunks[0], { start: 1 }); });
breakdownVariant('astral source split', astralRequest, astralResponse, (value) => { value.chunks[0].words[0].sources[0].span = { start: 1, end: 4 }; });
breakdownVariant('astral source past chunk', astralRequest, astralResponse, (value) => { value.chunks[0].words[0].sources[0].span = { start: 0, end: 6 }; });

// MARK: write

const lines = cases.map((entry) => {
  const line = JSON.stringify(entry);
  // JSON.stringify escapes only lone surrogates; Swift strings (and so the Swift port's inputs) cannot hold them.
  if (/\\ud[89a-f]/u.test(line)) throw new Error(`${entry.name} contains a lone surrogate`);
  return line;
});
const text = `[\n${lines.join(',\n')}\n]\n`;
writeFileSync(output, text);
const errors = cases.filter((entry) => entry.error !== undefined).length;
console.log(`wrote ${cases.length} cases (${cases.length - errors} valid, ${errors} rejected), ${text.length} bytes to ${output}`);
