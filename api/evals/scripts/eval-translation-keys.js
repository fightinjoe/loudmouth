#!/usr/bin/env node
'use strict';

/**
 * Before-and-after evaluation of keyed translation output (owner approval 2026-12-04): the same frozen English
 * topics are translated by the previous positional prompt, schema and parser (a copy in api/src/phrasebook-before)
 * and by the keyed ones (api/src/phrasebook). Paid calls through OpenRouter (DeepSeek for the English, Gemini 3.5
 * Flash Lite for translation, as in production). Run from api/src:
 *   node --env-file=../.env ../evals/scripts/eval-translation-keys.js --generate [--out=DIR]
 *   node --env-file=../.env ../evals/scripts/eval-translation-keys.js --translate [--repetitions=2] [--out=DIR]
 *   node ../evals/scripts/eval-translation-keys.js --packets [--out=DIR]
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const SRC = path.resolve(__dirname, '../../src');
const log = require(path.join(SRC, 'log'));
const scope = new AsyncLocalStorage();
for (const level of ['info', 'warn', 'error']) log[level] = fields => { scope.getStore()?.push({ level, ...fields }); };

const { LLM_REGISTRY } = require(path.join(SRC, 'llm-config'));
// The "before" arm is a temporary copy of api/src/phrasebook at commit db3482f (positional translation), restored for
// a run with: for f in index.js parse.js prompt.js prompt.txt translate-prompt.txt reading-rules-ja.txt
// reading-rules-zh.txt; do git show db3482f:api/src/phrasebook/$f > api/src/phrasebook-before/$f; done
const BEFORE = path.join(SRC, 'phrasebook-before');
const ARMS = {
  ...(fs.existsSync(BEFORE) ? { before: {
    index: require(path.join(BEFORE, 'index.js')),
    parse: require(path.join(BEFORE, 'parse.js')),
    prompt: require(path.join(BEFORE, 'prompt.js')),
  } } : {}),
  after: {
    index: require(path.join(SRC, 'phrasebook/index.js')),
    parse: require(path.join(SRC, 'phrasebook/parse.js')),
    prompt: require(path.join(SRC, 'phrasebook/prompt.js')),
  },
};
const REQUESTS = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../native-phrasebook/requests.json'), 'utf8'));
const IDS = ['es-costa-rica-surf', 'es-haircut', 'ja-vegan', 'zh-sick'];

async function openRouter(model, prompt, schema, effort) {
  const started = performance.now();
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, max_tokens: 6000,
      messages: [{ role: 'system', content: prompt.instructions }, { role: 'user', content: prompt.input }],
      ...(effort ? { reasoning: { effort } } : {}),
      response_format: { type: 'json_schema', json_schema: { name: 'response', strict: true, schema } },
      provider: { require_parameters: true, data_collection: 'deny' },
    }),
  });
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!response.ok || !text) throw new Error(`${model}: HTTP ${response.status} ${JSON.stringify(data?.error ?? data).slice(0, 200)}`);
  return { text, durationMs: Math.round(performance.now() - started), inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens, costUsd: data.usage?.cost ?? 0 };
}

async function generate(out) {
  const { buildPhrasebookGenerationPrompt } = ARMS.after.prompt;
  const { buildGenerationResponseJsonSchema, generationTasks } = ARMS.after.index;
  const { parsePhrasebookRequest, validateGenerationResponse } = ARMS.after.parse;
  const topics = [];
  for (const id of IDS) {
    const { value: parsed } = parsePhrasebookRequest(REQUESTS.find(r => r.id === id).request);
    for (const [topicIndex, task] of generationTasks(parsed).entries()) {
      const reply = await LLM_REGISTRY['deepseek-v4.1-flash'](buildPhrasebookGenerationPrompt(task), {
        maxOutputTokens: 6000, responseJsonSchema: buildGenerationResponseJsonSchema(), reasoning: 'minimal',
      });
      const { topic } = validateGenerationResponse(reply.text, task.topic);
      topics.push({ id, topicIndex, request: parsed, topic, costUsd: reply.usage?.costUsd ?? 0 });
      console.log(`${id} t${topicIndex}: ${ARMS.after.parse.flattenTopic(topic).phrases.length} phrases`);
    }
  }
  fs.writeFileSync(path.join(out, 'english.json'), JSON.stringify(topics, null, 1));
  console.log(`cost $${topics.reduce((s, t) => s + t.costUsd, 0).toFixed(4)}`);
}

async function translate(out, repetitions, arms = Object.keys(ARMS), file = 'translations.json', only = null) {
  const topics = JSON.parse(fs.readFileSync(path.join(out, 'english.json'), 'utf8'));
  const results = [];
  for (let rep = 1; rep <= repetitions; rep++) {
    for (const item of topics.filter(t => !only || only.includes(`${t.id}:${t.topicIndex}`))) {
      for (const [arm, modules] of Object.entries(ARMS).filter(([name]) => arms.includes(name))) {
        const { seed, language, ability, answers } = item.request;
        const prompt = modules.prompt.buildPhrasebookTranslationPrompt({ seed, language, ability, answers, topic: item.topic });
        const schema = modules.index.buildTranslationResponseJsonSchema(item.topic, language);
        const events = [];
        const record = { id: item.id, topicIndex: item.topicIndex, arm, rep, language };
        try {
          const reply = await openRouter('google/gemini-3.5-flash-lite', prompt, schema);
          Object.assign(record, { durationMs: reply.durationMs, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, costUsd: reply.costUsd });
          record.raw = reply.text;
          const translated = scope.run(events, () => modules.parse.validateTranslationResponse(reply.text, item.topic, language));
          const topic = translated.topic ?? item.topic;
          const english = modules.parse.flattenTopic(topic);
          record.ok = true;
          record.flags = translated.flags;
          record.pairs = english.phrases.map((text, i) => ({ english: text, target: translated.phrases[i] }));
          record.words = english.words.map((text, i) => ({ english: text, target: translated.words[i].target }));
          record.dropped = modules.parse.flattenTopic(item.topic).phrases.length - english.phrases.length;
        } catch (error) {
          record.ok = false;
          record.error = String(error.message).slice(0, 300);
        }
        record.events = events.filter(e => /repair|romanization|validation/u.test(e.event ?? ''));
        results.push(record);
        console.log(`${arm.padEnd(6)} ${item.id} t${item.topicIndex} rep${rep}: ${record.ok ? 'ok' : `FAIL ${record.error}`} ${record.durationMs ?? '-'} ms, out ${record.outputTokens ?? '-'}`);
        fs.writeFileSync(path.join(out, file), JSON.stringify(results, null, 1));
      }
    }
  }
}

function packets(out, file = 'translations.json') {
  const results = JSON.parse(fs.readFileSync(path.join(out, file), 'utf8')).filter(r => r.ok && r.rep === 1);
  const dir = path.join(out, 'review');
  fs.mkdirSync(path.join(dir, 'items'), { recursive: true });
  const key = [];
  const topics = [...new Set(results.map(r => `${r.id}|${r.topicIndex}`))];
  topics.forEach((topicKey, n) => {
    const [id, topicIndex] = topicKey.split('|');
    const pair = ['before', 'after'].map(arm => results.find(r => r.arm === arm && `${r.id}|${r.topicIndex}` === topicKey));
    if (pair.some(r => !r)) return;
    const order = ['before', 'after'].sort((a, b) => crypto.createHash('sha256').update(`${topicKey}${a}`).digest('hex')
      .localeCompare(crypto.createHash('sha256').update(`${topicKey}${b}`).digest('hex')));
    const item = String(key.length + 1).padStart(2, '0');
    const request = REQUESTS.find(r => r.id === id).request;
    const render = arm => {
      const r = results.find(x => x.arm === arm && `${x.id}|${x.topicIndex}` === topicKey);
      return [...r.pairs.map(p => `- "${p.english}" → ${p.target}`), '', 'Words:', ...r.words.map(w => `- "${w.english}" → ${w.target}`)].join('\n');
    };
    fs.writeFileSync(path.join(dir, 'items', `${item}.txt`), [
      `# Item ${item}`, '', `Target language: ${request.language}`, `Situation: ${request.seed}`,
      `Learner's answers: ${Object.entries(request.answers).map(([q, a]) => `${q} ${a}`).join(' | ')}`,
      `Chapter: ${request.checklist[Number(topicIndex)]}`, '',
      ...order.map((arm, i) => `===== VERSION ${'XY'[i]} =====\n${render(arm)}\n`),
    ].join('\n'));
    key.push({ item, id, topicIndex: Number(topicIndex), labels: { X: order[0], Y: order[1] } });
  });
  fs.writeFileSync(path.join(out, 'review-key.json'), JSON.stringify(key, null, 1));
  console.log(`${key.length} items in ${dir}`);
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v] = a.replace(/^--/u, '').split('='); return [k, v ?? true]; }));
  const out = args.out ?? path.resolve(__dirname, '../artifacts/translation-keys');
  fs.mkdirSync(out, { recursive: true });
  if (args.generate) await generate(out);
  if (args.translate) await translate(out, Number(args.repetitions ?? 2), args.arms ? args.arms.split(',') : undefined, args.file, args.only ? args.only.split(',') : null);
  if (args.packets) packets(out, args.file);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
