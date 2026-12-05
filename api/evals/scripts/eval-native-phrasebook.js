#!/usr/bin/env node
'use strict';

/**
 * Comparison test for the native-first phrasebook proposal (docs/proposals/native-phrasebook-generation.md).
 * Runs the current English-first pipeline (arm A, the baseline) and the native-first candidate (arm K-ds-r) on
 * fixed requests, applies the proposal's deterministic checks, and writes results.json plus a side-by-side report.html.
 *
 * Paid provider calls. Run from api/src:
 *   node --env-file=../.env ../evals/scripts/eval-native-phrasebook.js [--arms=A,K-ds-r] [--requests=id,...]
 *        [--repetitions=3] [--concurrency=4] [--out=DIR]
 *   node ../evals/scripts/eval-native-phrasebook.js --report=DIR/results.json   (rebuild the report only)
 */

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

const SRC = path.resolve(__dirname, '../../src');
const log = require(path.join(SRC, 'log'));
const runScope = new AsyncLocalStorage();
for (const level of ['info', 'warn', 'error']) {
  log[level] = fields => { runScope.getStore()?.events.push({ level, ...fields }); };
}

const { performPhrasebook, generationTasks, buildGenerationResponseJsonSchema } = require(path.join(SRC, 'phrasebook'));
const {
  parsePhrasebookRequest, readGenerationReply, unusableSections, combineGenerationAttempts,
  validateTranslationResponse, assemblePhrasebook, flattenTopic, translationKeys,
} = require(path.join(SRC, 'phrasebook/parse'));
const { validatePhrasebookResponse } = require(path.join(SRC, 'schema'));
const { parseInlineReading } = require(path.join(SRC, 'reading'));
const { computeCostUsd } = require(path.join(SRC, 'pricing'));
const { LLM_REGISTRY } = require(path.join(SRC, 'llm-config'));

const HERE = path.resolve(__dirname, '../native-phrasebook');
const readText = name => fs.readFileSync(path.join(HERE, name), 'utf8');
// Prompt v6 (test 9): the native prompt template with learnerFacts for every request, the facts section with
// placeholders in curly braces for facts only the learner knows ({name}), and the safety section only when the
// answers include a fixed severity answer.
const NATIVE_TEMPLATE = readText('native-prompt-v3.txt');
const FACTS_SECTION = readText('facts-section-v6.txt');
const SAFETY_SECTION = readText('safety-section-v5.txt');
// The /context questions "How does a reaction start?" (safety-levels-v5.json) and "Why do you avoid it?"
// (safety-levels-v6.json: allergy levels and a strict diet; "I don't like it" has no rule). Allergy answers get the
// safety section, a strict diet only its own rule.
const SAFETY_LEVELS = { ...JSON.parse(readText('safety-levels-v5.json')), ...JSON.parse(readText('safety-levels-v6.json')) };
const DIET_ANSWERS = ['Strict diet (ethics or religion)'];
// Gloss prompt v4: the gloss call sees the chapter as nested conversations in order.
const GLOSS_TEMPLATE = readText('gloss-prompt-v4.txt');
const PLACEHOLDER = /\{[^{}\s][^{}]*\}/gu;
const NATIVE_READING_RULES = { ja: readText('native-reading-ja.txt'), zh: readText('native-reading-zh.txt') };
const GLOSS_ROMANIZATION_RULES = { ja: readText('gloss-romanization-ja.txt'), zh: '' };
const NO_ADDITIONS = {
  plain: 'Do not add English, translations, explanations in brackets, readings, furigana, pinyin or romanization to them.',
  readings: 'Do not add English, translations, explanations or romanization to them. Add readings only as READINGS below says.',
};
// Japanese and Mandarin lines carry inline readings from the writer: kanji[かな], 字[zì].
const hasReadings = language => language === 'ja' || language === 'zh';
const CJK_RUN_TEST = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆ヶ]/u;
const REQUESTS = JSON.parse(readText('requests.json'));

const PARTS_OF_SPEECH = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'determiner', 'preposition',
  'postposition', 'conjunction', 'particle', 'interjection', 'numeral', 'expression', 'other'];
const CONVERSATION_FIRST = ['exampleConversation', 'likelyExchanges', 'thingsToSay', 'words'];
const ORDER_NOTE = 'Write the sections in the order the output format shows: the example conversation first. Picture the whole scene as it would really happen, write it, and then build the other sections from what that scene shows the learner needs.';
const MAX_TOKENS = 8000;
const CALL_TIMEOUT_MS = 120000;

// The haircut example from api/src/phrasebook/prompt.txt, kept in English (proposal: test whether it pulls).
const HAIRCUT_EXAMPLE = {
  thingsToSay: ['Just a trim, please.', 'A little shorter on the sides.', 'Leave the top long.',
    'Can you do it like this photo?', 'Not too short at the back.', 'Could you trim my beard too?'],
  likelyExchanges: [
    { title: 'How short', turns: [
      { speaker: 'partner', say: 'How short do you want it?' },
      { speaker: 'you', say: 'About two centimeters off.' },
      { speaker: 'partner', say: 'Like this?' },
      { speaker: 'you', say: "Yes, that's perfect.", or: ['No, a bit shorter, please.'] }] },
    { title: 'Clippers or scissors', turns: [
      { speaker: 'partner', say: 'Clippers on the sides?' },
      { speaker: 'you', say: 'Yes, a number three.', or: ['No, scissors only.'] }] },
    { title: 'Asking for advice', turns: [
      { speaker: 'you', say: 'What would you recommend?' },
      { speaker: 'partner', say: "I'd keep some length on top." },
      { speaker: 'you', say: "Okay, let's try that.", or: ["No, I'd like it shorter."] }] },
  ],
  words: [
    { title: 'Where to cut', items: ['side', 'back', 'top', 'fringe', 'neckline'] },
    { title: 'Length', items: ['trim', 'short', 'long'] },
    { title: 'Tools', items: ['clippers', 'scissors', 'razor'] },
  ],
  exampleConversation: [
    { speaker: 'partner', text: 'Hi, what are we doing today?' },
    { speaker: 'you', text: 'Just a trim, and a little shorter on the sides.' },
    { speaker: 'partner', text: 'Clippers on the sides?' },
    { speaker: 'you', text: 'Yes, but leave the top long.' },
    { speaker: 'partner', text: "How's this length?" },
    { speaker: 'you', text: 'A bit shorter at the back, please.' },
    { speaker: 'partner', text: 'Like that?' },
    { speaker: 'you', text: "That's perfect, thank you." },
  ],
};

// ---------- model handlers ----------

/**
 * Gemini through OpenRouter, so that every paid call of the test is billed and tracked in one place
 * (owner request 2026-12-03). Production calls Gemini on Vertex; the model is the same.
 */
async function callOpenRouter(model, prompt, { maxOutputTokens, responseJsonSchema, signal, reasoning } = {}) {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model, max_tokens: maxOutputTokens,
      messages: [{ role: 'system', content: prompt.instructions }, { role: 'user', content: prompt.input }],
      ...(reasoning === 'minimal' ? { reasoning: { effort: 'minimal' } } : {}),
      ...(responseJsonSchema ? { response_format: { type: 'json_schema', json_schema: { name: 'response', strict: true, schema: responseJsonSchema } } } : {}),
      provider: { require_parameters: true, data_collection: 'deny' },
    }),
  });
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!response.ok || !text) {
    throw Object.assign(new Error(`${model}: HTTP ${response.status} ${JSON.stringify(data?.error ?? data).slice(0, 200)}`), { status: response.status });
  }
  return {
    model: model.replace(/^google\//u, ''), text,
    usage: { inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens, costUsd: data.usage?.cost },
  };
}
const openRouterGemini = model => (prompt, options) => callOpenRouter(model, prompt, options);

const MODELS = {
  ds: { name: 'deepseek-v4.1-flash', call: (p, o) => LLM_REGISTRY['deepseek-v4.1-flash'](p, o) },
  fl: { name: 'gemini-3.5-flash-lite', call: openRouterGemini('google/gemini-3.5-flash-lite') },
};

// ---------- arms ----------

const ARMS = {
  A: { label: 'A: current (DeepSeek English → Flash Lite translation)', kind: 'current' },
  'K-ds-r': { label: 'K: DeepSeek native with inline readings (ja, zh), conversation first, learnerFacts and placeholders (prompt v6) → Flash Lite gloss of nested conversations (gloss prompt v4)', kind: 'native', gen: 'ds', gloss: 'fl' },
};

// ---------- helpers ----------

function ordered(object, order) {
  return Object.fromEntries(order.filter(key => key in object).map(key => [key, object[key]]));
}

/** The generation schema in conversation-first order, with learnerFacts first. */
function nativeSchema() {
  const schema = buildGenerationResponseJsonSchema();
  const properties = ordered(schema.properties, CONVERSATION_FIRST);
  return { ...schema, properties: { learnerFacts: { type: 'array', maxItems: 8, items: { type: 'string' } }, ...properties },
    required: ['learnerFacts', ...CONVERSATION_FIRST] };
}

/** The safety level of the request: the learner's answer to a fixed severity question, if any. */
function routeFor(answers) {
  return { safetyLevel: Object.values(answers).find(value => Object.hasOwn(SAFETY_LEVELS, value)) };
}

function nativeInstructions(arm, language, route) {
  const readingRules = NATIVE_READING_RULES[language];
  const safety = !route?.safetyLevel ? ''
    : DIET_ANSWERS.includes(route.safetyLevel) ? `\n- ${SAFETY_LEVELS[route.safetyLevel]}`
      : `\n${SAFETY_SECTION}- ${SAFETY_LEVELS[route.safetyLevel]}`;
  return NATIVE_TEMPLATE
    .replace('{{FACTS_SECTION}}', `\n${FACTS_SECTION}${safety}\n`)
    .replace('{{FACTS_CONSISTENCY}}', ', including learnerFacts')
    .replace('{{NO_ADDITIONS}}', readingRules ? NO_ADDITIONS.readings : NO_ADDITIONS.plain)
    .replace('{{READINGS_SECTION}}', readingRules ? `${readingRules}\n` : '')
    .replace('{{ORDER_NOTE}}', ORDER_NOTE)
    .replace('{{EXAMPLE}}', JSON.stringify(ordered(HAIRCUT_EXAMPLE, CONVERSATION_FIRST), null, 2));
}

const glossInstructions = language => GLOSS_TEMPLATE.replace('{{READING_RULES}}', GLOSS_ROMANIZATION_RULES[language] || '');

/** ja, zh: the gloss call sees the plain text; Japanese also the text with its inline readings. */
function withRuns(entry, language) {
  if (!hasReadings(language)) return entry;
  const plain = parseInlineReading(entry.text).text;
  return language === 'ja' ? { ...entry, text: plain, reading: entry.text } : { ...entry, text: plain };
}

function glossSchema(topic, language) {
  const flat = flattenTopic(topic);
  const text = { type: 'string', minLength: 1, maxLength: 2000 };
  // Exact minItems/maxItems on arrays of objects exceed Vertex's schema complexity limit (400 INVALID_ARGUMENT)
  // for Japanese topics, so counts are checked in code (applyGloss) instead.
  const exact = (count, items) => ({ type: 'array', items });
  const object = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, required, properties });
  const pron = language === 'ja' ? { romanization: text } : {};
  const phrase = object({ gloss: text, ...pron, problem: text, conflict: text }, ['gloss', ...Object.keys(pron)]);
  const word = object({
    gloss: text, partOfSpeech: { type: 'string', enum: PARTS_OF_SPEECH },
    senseKey: { type: 'string', minLength: 1, maxLength: 120, pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' }, ...pron,
    source: object({ phraseIndex: { type: 'integer', minimum: 0 }, surface: text, occurrence: { type: 'integer', minimum: 0 } }),
    problem: text,
  }, ['gloss', 'partOfSpeech', 'senseKey', ...Object.keys(pron)]);
  return object({
    exchangeTitles: exact(topic.likelyExchanges.length, text),
    familyTitles: exact(topic.words.length, text),
    phrases: exact(flat.phrases.length, phrase),
    words: exact(flat.words.length, word),
  });
}

const slug = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/gu, '')
  .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 120).replace(/-+$/u, '');

/**
 * Soft checks for Words (owner decision 2026-12-03: content checks are soft; only an empty topic fails).
 * Before validation: an invalid part of speech becomes "other"; a malformed senseKey is rebuilt from it or the
 * gloss; a Word with a blank gloss, or (ja, zh) a kanji or hanzi without a reading, is dropped; a family left
 * with fewer than 2 Words is dropped. Each drop adds a content-dropped flag.
 */
function repairWords(topic, gloss, language) {
  if (!Array.isArray(gloss?.words) || !Array.isArray(gloss?.familyTitles)) return { topic, gloss, flags: [], notes: [] };
  const flat = flattenTopic(topic).words;
  if (gloss.words.length !== flat.length || gloss.familyTitles.length !== topic.words.length) return { topic, gloss, flags: [], notes: [] };
  const flags = [];
  const notes = [];
  const cjk = hasReadings(language);
  const fixed = gloss.words.map((entry, i) => {
    const word = { ...entry };
    if (!PARTS_OF_SPEECH.includes(word.partOfSpeech)) {
      const lower = String(word.partOfSpeech ?? '').trim().toLowerCase();
      const repairedPos = PARTS_OF_SPEECH.includes(lower) ? lower : 'other';
      notes.push(`words[${i}] partOfSpeech "${word.partOfSpeech}" -> ${repairedPos}`);
      word.partOfSpeech = repairedPos;
    }
    if (typeof word.senseKey !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(word.senseKey) || word.senseKey.length > 120) {
      const rebuilt = slug(word.senseKey) || slug(word.gloss) || 'word';
      notes.push(`words[${i}] senseKey "${word.senseKey}" -> ${rebuilt}`);
      word.senseKey = rebuilt;
    }
    const text = flat[i];
    const missing = cjk && (PAREN_READING.test(text) || parseInlineReading(text).reading.some(([base, ann]) => ann === null && CJK_RUN_TEST.test(base)));
    const blank = typeof word.gloss !== 'string' || !word.gloss.trim();
    if (missing || blank) { notes.push(`words[${i}] dropped: ${missing ? 'no reading' : 'blank gloss'}`); return null; }
    return word;
  });
  let w = 0;
  const families = [];
  const familyTitles = [];
  const words = [];
  topic.words.forEach((family, f) => {
    const kept = family.items.map(item => ({ item, word: fixed[w++] })).filter(entry => entry.word);
    const dropped = family.items.length - kept.length;
    for (let k = 0; k < dropped; k++) flags.push({ code: 'content-dropped', section: 'words', reason: 'invalid-entry' });
    if (kept.length >= 2) {
      families.push({ ...family, items: kept.map(entry => entry.item) });
      familyTitles.push(gloss.familyTitles[f]);
      words.push(...kept.map(entry => entry.word));
    } else if (kept.length === 1) {
      flags.push({ code: 'content-dropped', section: 'words', reason: 'single-word-family' });
      notes.push(`family ${f} dropped: one Word left`);
    }
  });
  return { topic: { ...topic, words: families }, gloss: { ...gloss, words, familyTitles }, flags, notes };
}

/** Gloss prompt v4 input: the chapter as nested conversations in order, each line with its flat phrase index. */
function nestedGlossInput(task, language, topic, learnerFacts) {
  let index = 0;
  const line = (text, extra = {}) => withRuns({ index: index++, ...extra, text }, language);
  const thingsToSay = topic.thingsToSay.map(text => line(text));
  const exchanges = topic.likelyExchanges.map(exchange => ({
    title: parseInlineReading(exchange.title).text,
    turns: exchange.lines.map(turn => ({ speaker: turn.speaker, options: turn.text.map(text => line(text)) })),
  }));
  const exampleConversation = topic.exampleConversation.map(entry => line(entry.text, { speaker: entry.speaker }));
  let wordIndex = 0;
  const families = topic.words.map(family => ({
    title: parseInlineReading(family.title).text,
    words: family.items.map(text => withRuns({ index: wordIndex++, text }, language)),
  }));
  return { seed: task.seed, language, ability: task.ability, answers: task.answers, topic: task.topic,
    ...(learnerFacts ? { learnerFacts } : {}), thingsToSay, exchanges, exampleConversation, families };
}

/** Maps a native topic plus its gloss output onto the production translation contract and validates it. */
function applyGloss(nativeTopic, gloss, task, language) {
  const flat = flattenTopic(nativeTopic);
  const count = (field, expected) => {
    if (!Array.isArray(gloss[field]) || gloss[field].length !== expected) throw new Error(`${field} count must be ${expected}`);
  };
  count('exchangeTitles', nativeTopic.likelyExchanges.length);
  count('familyTitles', nativeTopic.words.length);
  count('phrases', flat.phrases.length);
  count('words', flat.words.length);
  // The text already carries its inline readings (ja, zh) and is the card target as it is.
  const phraseTargets = flat.phrases;
  const wordTargets = flat.words;
  let p = 0;
  let w = 0;
  const glosses = gloss.phrases.map(entry => entry.gloss);
  const english = {
    title: task.topic,
    thingsToSay: nativeTopic.thingsToSay.map(() => glosses[p++]),
    likelyExchanges: nativeTopic.likelyExchanges.map((exchange, e) => ({
      title: gloss.exchangeTitles[e],
      lines: exchange.lines.map(line => ({ speaker: line.speaker, text: line.text.map(() => glosses[p++]) })),
    })),
    words: nativeTopic.words.map((family, f) => ({ title: gloss.familyTitles[f], items: family.items.map(() => gloss.words[w++].gloss) })),
    exampleConversation: nativeTopic.exampleConversation.map(line => ({ speaker: line.speaker, text: glosses[p++] })),
  };
  // The production translation contract is keyed (2026-12-04): "key|text" phrases and keyed Words.
  const keys = translationKeys(english);
  const romanized = language === 'ja';
  const raw = {
    phrases: phraseTargets.map((target, i) => `${keys.phrases[i]}|${target ?? ''}${romanized && gloss.phrases[i].romanization ? `|${gloss.phrases[i].romanization}` : ''}`),
    words: gloss.words.map((entry, i) => ({
      key: keys.words[i], target: wordTargets[i], partOfSpeech: entry.partOfSpeech, senseKey: entry.senseKey,
      ...(entry.source ? { source: { phraseKey: keys.phrases[entry.source.phraseIndex], surface: entry.source.surface, occurrence: entry.source.occurrence } } : {}),
      ...(romanized && entry.romanization ? { romanization: entry.romanization } : {}),
    })),
  };
  const translation = validateTranslationResponse(JSON.stringify(raw), english, language);
  const problems = [
    ...gloss.phrases.flatMap((entry, i) => entry.problem ? [{ kind: 'phrase', text: flat.phrases[i], problem: entry.problem }] : []),
    ...gloss.phrases.flatMap((entry, i) => entry.conflict ? [{ kind: 'conflict', phraseIndex: i, text: flat.phrases[i], gloss: entry.gloss, problem: entry.conflict }] : []),
    // A placeholder in the text must reach the gloss unchanged (soft check: flag only).
    ...gloss.phrases.flatMap((entry, i) => {
      const inText = [...String(flat.phrases[i]).matchAll(PLACEHOLDER)].map(m => m[0]).sort().join(' ');
      const inGloss = [...String(entry.gloss).matchAll(PLACEHOLDER)].map(m => m[0]).sort().join(' ');
      return inText === inGloss ? [] : [{ kind: 'placeholder', phraseIndex: i, text: flat.phrases[i], gloss: entry.gloss, problem: `placeholders differ: "${inText}" vs "${inGloss}"` }];
    }),
    ...gloss.words.flatMap((entry, i) => entry.problem ? [{ kind: 'word', text: flat.words[i], problem: entry.problem }] : []),
  ];
  return { english, translation, problems };
}

async function timedCall(modelKey, prompt, options, calls, stage) {
  const model = MODELS[modelKey];
  const started = performance.now();
  const startOffset = started - runScope.getStore().startedAt;
  const record = { stage, model: model.name, startMs: Math.round(startOffset) };
  calls.push(record);
  try {
    const reply = await model.call(prompt, { maxOutputTokens: MAX_TOKENS, signal: AbortSignal.timeout(CALL_TIMEOUT_MS), ...options });
    record.durationMs = Math.round(performance.now() - started);
    record.inputTokens = reply.usage?.inputTokens;
    record.outputTokens = reply.usage?.outputTokens;
    record.costUsd = reply.usage?.costUsd ?? reply.costUsd
      ?? computeCostUsd(reply.model, { inputTokens: reply.usage?.inputTokens ?? 0, outputTokens: reply.usage?.outputTokens ?? 0 });
    record.outcome = 'ok';
    return reply;
  } catch (error) {
    record.durationMs = Math.round(performance.now() - started);
    record.outcome = 'error';
    record.error = String(error?.message ?? error).slice(0, 300);
    if (process.env.DEBUG_ERRORS) console.error(stage, error, error?.cause);
    throw error;
  }
}

// ---------- pipelines ----------

async function runNativeTopic(arm, parsed, task, topicIndex, calls, notes, route) {
  const language = parsed.language;
  const instructions = nativeInstructions(arm, language, route);
  const input = JSON.stringify({ seed: task.seed, language, ability: task.ability, answers: task.answers, topic: task.topic, otherTopics: task.otherTopics });
  const readings = hasReadings(language);
  let nativeTopic;
  let learnerFacts;
  let genFlags = [];
  let glossSource;
  // Proposal checks: a reply with lines in the wrong script (or Russian letters in uk) earns one more attempt;
  // the attempt with fewer such lines is kept.
  const candidates = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await timedCall(arm.gen, { instructions, input }, { responseJsonSchema: nativeSchema() }, calls, `generate:${topicIndex}`);
      // learnerFacts is not part of the chapter contract: keep it for review and pass it to the gloss call.
      const { learnerFacts: facts, ...chapter } = JSON.parse(reply.text);
      learnerFacts = Array.isArray(facts) ? facts.map(fact => parseInlineReading(String(fact)).text) : [];
      const shaped = readGenerationReply(JSON.stringify(chapter), task.topic);
      if (unusableSections([shaped]).length) {
        notes.push({ topicIndex, stage: 'generate', attempt, problem: 'unusable sections' });
        continue;
      }
      const combined = combineGenerationAttempts([shaped]);
      const bad = [...scriptFailures(combined.topic, language), ...(readings ? missingReadings(combined.topic) : [])];
      candidates.push({ combined, bad, learnerFacts });
      if (bad.length === 0) break;
      notes.push({ topicIndex, stage: 'generate', attempt, problem: `${bad.length} line(s) in the wrong script, with Russian letters or with missing readings`, examples: bad.slice(0, 3) });
    } catch (error) {
      notes.push({ topicIndex, stage: 'generate', attempt, problem: String(error.message).slice(0, 200) });
    }
  }
  if (!candidates.length) throw new Error(`topic ${topicIndex}: no usable generation`);
  candidates.sort((a, b) => a.bad.length - b.bad.length);
  ({ topic: nativeTopic, flags: genFlags } = candidates[0].combined);
  learnerFacts = candidates[0].learnerFacts;
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await timedCall(arm.gloss, {
        instructions: glossInstructions(language), input: JSON.stringify(nestedGlossInput(task, language, nativeTopic, learnerFacts)),
      }, { responseJsonSchema: glossSchema(nativeTopic, language) }, calls, `gloss:${topicIndex}`);
      const gloss = JSON.parse(reply.text);
      // Soft checks (owner decision 2026-12-03): repair or drop single Words instead of failing the topic.
      const repaired = repairWords(nativeTopic, gloss, language);
      glossSource = applyGloss(repaired.topic, repaired.gloss, task, language);
      nativeTopic = repaired.topic;
      genFlags = [...genFlags, ...repaired.flags];
      if (repaired.notes.length) notes.push({ topicIndex, stage: 'repair', attempt, problem: repaired.notes.join('; ') });
      break;
    } catch (error) {
      lastError = error;
      notes.push({ topicIndex, stage: 'gloss', attempt, problem: String(error.message).slice(0, 200) });
    }
  }
  if (!glossSource) throw new Error(`topic ${topicIndex}: ${lastError?.message}`);
  return { english: glossSource.english, translation: glossSource.translation, genFlags, problems: glossSource.problems, learnerFacts };
}

async function runNative(arm, request) {
  const { value: parsed, error } = parsePhrasebookRequest(request);
  if (error) throw new Error(error);
  const tasks = generationTasks(parsed);
  const scope = runScope.getStore();
  const calls = scope.calls;
  const notes = scope.notes;
  // The severity answer alone decides the safety section; no answer, no section.
  const route = routeFor(parsed.answers);
  scope.route = route;
  const results = await Promise.all(tasks.map((task, i) => runNativeTopic(arm, parsed, task, i, calls, notes, route)));
  const response = assemblePhrasebook({
    seed: parsed.seed, language: parsed.language,
    // Soft checks in validateTranslationResponse can drop entries; assembly uses the topic it returns.
    topics: results.map(r => r.translation.topic ?? r.english),
    generationFlags: results.map(r => r.genFlags.flatMap(flag => {
      if (flag.code !== 'word-family-merged' || !r.translation.familyMap) return [flag];
      const familyIndex = r.translation.familyMap.get(flag.familyIndex);
      return familyIndex === undefined ? [] : [{ ...flag, familyIndex }];
    })), translations: results.map(r => r.translation),
  });
  const usage = summarizeUsage(calls, performance.now() - scope.startedAt);
  const validated = validatePhrasebookResponse({ ...response, usage });
  return { response: validated, problems: results.flatMap((r, topicIndex) => r.problems.map(p => ({ topicIndex, ...p }))),
    learnerFacts: results.map(r => r.learnerFacts ?? null) };
}

async function runCurrent(request) {
  const { value: parsed, error } = parsePhrasebookRequest(request);
  if (error) throw new Error(error);
  const registry = { ...LLM_REGISTRY, 'gemini-3.5-flash-lite': openRouterGemini('google/gemini-3.5-flash-lite') };
  const response = await performPhrasebook(parsed, registry);
  const scope = runScope.getStore();
  for (const event of scope.events.filter(e => e.event === 'llm_call')) {
    scope.calls.push({
      stage: `${event.route === 'phrasebook:generate' ? 'generate' : 'translate'}:${event.topicIndex}`,
      model: event.model ?? event.llm, durationMs: event.durationMs, outcome: event.outcome,
      outputTokens: event.outputTokens, provider: event.provider,
    });
  }
  return { response, problems: [] };
}

function summarizeUsage(calls, elapsed) {
  const models = [...new Set(calls.map(c => c.model))].sort().join(' + ') || 'none';
  const inputTokens = calls.reduce((s, c) => s + (c.inputTokens ?? 0), 0);
  const outputTokens = calls.reduce((s, c) => s + (c.outputTokens ?? 0), 0);
  const costs = calls.filter(c => c.outcome === 'ok').map(c => c.costUsd);
  return { model: models, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    costUsd: costs.some(c => c == null) ? null : costs.reduce((s, c) => s + c, 0), durationMs: Math.round(elapsed) };
}

// ---------- checks ----------

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const RUSSIAN_ONLY = /[ыэъёЫЭЪЁ]/u;
const FOREIGN_MARKS = { es: /[¿¡ñÑáéíóúÁÉÍÓÚ]/u, cs: /[ěščřžůťďňĚŠČŘŽŮŤĎŇ]/u };
const norm = s => String(s).toLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim();

function glossNotEnglish(language, gloss) {
  const outside = gloss.replace(/\([^)]*\)/gu, '');
  if (language === 'zh' || language === 'ja') return HAN.test(outside) || KANA.test(outside);
  if (language === 'uk') return CYRILLIC.test(outside);
  return FOREIGN_MARKS[language].test(outside);
}

function targetWrongScript(language, text) {
  if (language === 'zh') return !HAN.test(text);
  if (language === 'ja') return !(HAN.test(text) || KANA.test(text));
  if (language === 'uk') return !CYRILLIC.test(text);
  return false;
}

function scriptFailures(topic, language) {
  const { phrases, words } = flattenTopic(topic);
  return [...phrases, ...words].map(text => parseInlineReading(text).text)
    .filter(text => targetWrongScript(language, text) || (language === 'uk' && RUSSIAN_ONLY.test(text)));
}

// Readings written in parentheses instead of the characters, such as (どうぶつせい)の(もの) or (nǐ)(hǎo).
const PAREN_READING = /[(（][\p{Script=Hiragana}\p{Script=Katakana}ー]+[)）]|[(（][a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]+(?: [a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]+)*[)）]/u;

/** Lines whose inline readings leave a kanji or hanzi without a reading, or that put readings in parentheses. */
function missingReadings(topic) {
  const { phrases, words } = flattenTopic(topic);
  return [...phrases, ...words].filter(text => PAREN_READING.test(text) || parseInlineReading(text).reading
    .some(([base, annotation]) => annotation === null && CJK_RUN_TEST.test(base)));
}

function allCards(response) {
  const cards = [];
  response.groups.forEach((group, g) => {
    group.thingsToSay.forEach(({ card }) => cards.push({ g, kind: 'phrase', card }));
    group.likelyExchanges.forEach(exchange => exchange.lines.forEach(line => line.responses.forEach(({ card }) => cards.push({ g, kind: 'phrase', card }))));
    group.exampleConversation.forEach(({ card }) => cards.push({ g, kind: 'phrase', card }));
    group.words.forEach(family => family.items.forEach(({ card }) => cards.push({ g, kind: 'word', card })));
  });
  return cards;
}

function checkResponse(language, response) {
  const cards = allCards(response);
  const titles = response.groups.flatMap(group => [...group.likelyExchanges.map(e => e.title), ...group.words.map(f => f.title)]);
  const list = predicate => cards.filter(predicate).map(({ g, card }) => ({ g, text: card.text, gloss: card.translation }));
  return {
    cards: cards.length,
    phrases: cards.filter(c => c.kind === 'phrase').length,
    words: cards.filter(c => c.kind === 'word').length,
    sameTextAndGloss: list(({ card }) => norm(card.text) === norm(card.translation)),
    glossNotEnglish: list(({ card }) => glossNotEnglish(language, card.translation)),
    targetWrongScript: list(({ card }) => targetWrongScript(language, card.text)),
    russianLetters: language === 'uk' ? list(({ card }) => RUSSIAN_ONLY.test(card.text)) : [],
    titlesNotEnglish: titles.filter(title => glossNotEnglish(language, title)),
    glossNotes: list(({ card }) => /\([^)]+\)/u.test(card.translation)),
    // ja/zh: a kanji or hanzi left without a reading, and (ja) okurigana repeated inside a reading: 抜[ぬき]き.
    missingReadings: language === 'ja' || language === 'zh'
      ? list(({ card }) => !card.reading ? HAN.test(card.text) : card.reading.some(([base, ann]) => ann === null && HAN.test(base))) : [],
    doubledOkurigana: language === 'ja' ? list(({ card }) => (card.reading ?? []).some(([base, ann], i) => {
      const next = (card.reading[i + 1]?.[0] ?? '')[0];
      return ann && next && /[きくけしすせちつてっにぬねひふへみむめりるれ]/u.test(next) && ann.endsWith(next) && ann.length > 1;
    })) : [],
    flags: response.flags.map(flag => flag.code),
  };
}

// ---------- runner ----------

function parseFlags(argv) {
  const flags = { arms: Object.keys(ARMS), requests: REQUESTS.map(r => r.id), repetitions: 3, concurrency: 4, out: null, report: null };
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/u, '').split('=');
    if (key === 'arms' || key === 'requests') flags[key] = value.split(',');
    else if (key === 'repetitions' || key === 'concurrency') flags[key] = Number(value);
    else if (key === 'out' || key === 'report') flags[key] = value;
    else throw new Error(`Unknown option ${arg}`);
  }
  for (const arm of flags.arms) if (!ARMS[arm]) throw new Error(`Unknown arm ${arm}`);
  return flags;
}

async function runJob(job) {
  const request = REQUESTS.find(r => r.id === job.requestId).request;
  const scope = { events: [], calls: [], notes: [], startedAt: performance.now() };
  return runScope.run(scope, async () => {
    const result = { ...job, calls: scope.calls, notes: scope.notes };
    try {
      const arm = ARMS[job.arm];
      const { response, problems, learnerFacts } = arm.kind === 'current' ? await runCurrent(request) : await runNative(arm, request);
      result.ok = true;
      if (learnerFacts?.some(Boolean)) result.learnerFacts = learnerFacts;
      result.response = response;
      result.problems = problems;
      result.checks = checkResponse(request.language, response);
    } catch (error) {
      result.ok = false;
      result.error = String(error?.message ?? error) + (error?.cause ? ` (cause: ${error.cause.message ?? error.cause})` : '');
    }
    result.elapsedMs = Math.round(performance.now() - scope.startedAt);
    if (scope.route) result.route = scope.route;
    result.costUsd = result.response?.usage?.costUsd ?? summarizeUsage(scope.calls, 0).costUsd;
    result.events = scope.events.filter(e => e.event !== 'llm_call' && e.event !== 'usage' && e.event !== 'phrasebook_ok');
    return result;
  });
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.report) {
    const data = JSON.parse(fs.readFileSync(flags.report, 'utf8'));
    const out = path.join(path.dirname(flags.report), 'report.html');
    fs.writeFileSync(out, require('./native-phrasebook-report').renderReport(data, { ARMS, REQUESTS }));
    console.log(out);
    return;
  }
  const outDir = flags.out ?? path.resolve(__dirname, '../artifacts', `native-phrasebook-${new Date().toISOString().replace(/[:.]/gu, '-')}`);
  fs.mkdirSync(outDir, { recursive: true });
  const jobs = [];
  for (let rep = 1; rep <= flags.repetitions; rep++) {
    for (const requestId of flags.requests) for (const arm of flags.arms) jobs.push({ arm, requestId, rep });
  }
  const results = [];
  let next = 0;
  const save = () => fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({
    createdAt: new Date().toISOString(), flags, prompts: { native: NATIVE_TEMPLATE, facts: FACTS_SECTION, safety: SAFETY_SECTION, gloss: GLOSS_TEMPLATE }, results,
  }, null, 1));
  await Promise.all(Array.from({ length: flags.concurrency }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const result = await runJob(job);
      results.push(result);
      console.log(`${results.length}/${jobs.length} ${job.arm} ${job.requestId} rep${job.rep} ${result.ok ? 'ok' : 'FAIL ' + result.error.slice(0, 120)} ${result.elapsedMs}ms`);
      save();
    }
  }));
  save();
  const data = JSON.parse(fs.readFileSync(path.join(outDir, 'results.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'report.html'), require('./native-phrasebook-report').renderReport(data, { ARMS, REQUESTS }));
  console.log(outDir);
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
