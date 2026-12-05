#!/usr/bin/env node
'use strict';

/**
 * Prototype for choosing phrasebook topics after the learner's answers (option b of the native-first
 * proposal): a separate topics call that sees the answers, plus the severity rule when an answer is a fixed
 * severity level. Measures its latency and writes the topics. Paid calls through OpenRouter (Gemini 3.5 Flash
 * Lite). Run from api/src:
 *   node --env-file=../.env ../evals/scripts/eval-context-topics.js [--repetitions=3] [--cases=t8] [--out=PATH] [--write-requests]
 * --write-requests adds "<id>-t6" requests with the first repetition's checked topics to
 * api/evals/native-phrasebook/requests.json.
 */

const fs = require('node:fs');
const path = require('node:path');

const HERE = path.resolve(__dirname, '../context-safety');
const REQUESTS_FILE = path.resolve(__dirname, '../native-phrasebook/requests.json');
// The current candidate (test 8): revises the /context draft topics with all answers, in two steps (what each
// answer changes, then keep the rest). Earlier versions are in git history and the native-first test records.
const TEMPLATE = fs.readFileSync(path.join(HERE, 'topics-prompt-v4.txt'), 'utf8');

// /context draft topics (labels and default checked values) for each case; from the captured /context replies.
const PEANUT_DRAFT = [['Explain my allergy', true], ['Ask about ingredients', true], ['Confirm safe dishes', true], ['Explain cross-contamination', true], ['Request medical help', false]];
const DRAFTS = {
  'es-peanut-air': PEANUT_DRAFT, 'es-peanut-traces': PEANUT_DRAFT, 'es-peanut-ingest': PEANUT_DRAFT,
  'ja-vegan': [['State my dietary restrictions', true], ['Ask about hidden ingredients', true], ['Order vegan dishes', true]],
  'es-costa-rica-surf': [['Rent a surfboard', true], ['Book surf lessons', true], ['Ask about ocean conditions', true], ['Report lost gear', false], ['Chat with locals', false]],
  'es-haircut': [['Say what cut I want', true], ['Ask about the wait', true], ['Pay and tip', true]],
  'uk-lviv-family-dinner': [['Greet family members', true], ['Give a small gift', true], ['Compliment the food', true], ['Discuss daily life', true], ['Thank the hosts', true]],
  'x-toddler-fever': [['Describe the symptoms', true], ['Ask for dosage instructions', true], ['Check active ingredients', true], ['Ask about side effects', false], ['Pay for the medicine', true]],
  'x-sesame-friend': [['Explain the allergy', true], ['Ask about dishes', true], ['Refuse food safely', true], ['Offer to bring something', false], ['Thank the host', true]],
};
const draftOf = id => (DRAFTS[id] ?? []).map(([label, checked]) => ({ label, checked }));
const readLevels = name => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../native-phrasebook', name), 'utf8'));
const LEVELS = { ...readLevels('safety-levels-v5.json'), ...readLevels('safety-levels-v6.json') };

const EXTRA = [
  { id: 'x-toddler-fever', request: { seed: 'buying medicine for my toddler\'s fever', language: 'es', ability: 'basics',
    answers: { 'How old is your child?': 'Under 1 year old', 'How high is the fever?': 'Very high fever' } } },
  { id: 'x-sesame-friend', request: { seed: 'dinner at a friend\'s house, I\'m allergic to sesame', language: 'es', ability: 'basics',
    answers: { 'How does a reaction start?': 'From traces or shared cookware', 'How well do you know the host?': 'New acquaintance' } } },
];
const IDS = ['es-peanut-air', 'es-peanut-traces', 'es-peanut-ingest', 'ja-vegan', 'es-costa-rica-surf', 'es-haircut', 'uk-lviv-family-dinner'];

async function post(url, body) {
  const started = performance.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status} ${JSON.stringify(data).slice(0, 200)}`);
  return { data, durationMs: Math.round(performance.now() - started) };
}

function instructions(answers) {
  const level = Object.values(answers ?? {}).find(value => Object.hasOwn(LEVELS, value));
  return TEMPLATE.replace('{{LEARNER_RULE}}', level ? `- This learner's rule for this situation, which the topics must follow: ${LEVELS[level]}\n` : '');
}

async function topics(request, id) {
  const { data, durationMs } = await post('https://openrouter.ai/api/v1/chat/completions', {
    model: 'google/gemini-3.5-flash-lite', max_tokens: 600, response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: instructions(request.answers) },
      { role: 'user', content: JSON.stringify({ seed: request.seed, language: request.language, ability: request.ability, answers: request.answers,
        draftTopics: draftOf(id) }) },
    ],
  });
  const parsed = JSON.parse(data.choices[0].message.content);
  const checklist = (parsed.checklist ?? []).filter(item => typeof item?.label === 'string' && item.label.trim());
  if (checklist.length < 3 || checklist.length > 6) throw new Error(`checklist has ${checklist.length} items`);
  return { checklist, durationMs, costUsd: data.usage?.cost ?? 0, outputTokens: data.usage?.completion_tokens };
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v] = a.replace(/^--/u, '').split('='); return [k, v ?? true]; }));
  const repetitions = Number(args.repetitions ?? 3);
  const suffix = 't8';
  const requests = JSON.parse(fs.readFileSync(REQUESTS_FILE, 'utf8'));
  // --cases=t8: cases with their own draft topics (api/evals/context-safety/cases-t8.json); topics are written back
  // to requests.json as these ids with --write-requests.
  const caseFile = args.cases ? JSON.parse(fs.readFileSync(path.join(HERE, `cases-${args.cases}.json`), 'utf8')) : null;
  if (caseFile) for (const c of caseFile) DRAFTS[c.id] = c.draft;
  const cases = caseFile ?? [...IDS.map(id => requests.find(r => r.id === id)), ...EXTRA];
  const results = [];
  for (const { id, request } of cases) {
    console.log(`\n== ${id}: ${request.seed} | ${Object.values(request.answers).join(' | ')}`);
    console.log(`   draft (from /context): ${draftOf(id).map(t => `${t.checked ? '' : '('}${t.label}${t.checked ? '' : ')'}`).join('; ')}`);
    for (let rep = 1; rep <= repetitions; rep++) {
      try {
        const reply = await topics(request, id);
        results.push({ id, rep, request, ...reply });
        console.log(`   rep${rep} ${reply.durationMs} ms: ${reply.checklist.map(t => `${t.checked ? '' : '('}${t.label}${t.checked ? '' : ')'}`).join('; ')}`);
      } catch (error) {
        results.push({ id, rep, request, error: String(error.message) });
        console.log(`   rep${rep} FAILED ${error.message}`);
      }
    }
  }
  const times = results.filter(r => r.durationMs).map(r => r.durationMs);
  console.log(`\ntopics call: median ${median(times)} ms, max ${Math.max(...times)} ms, cost $${results.reduce((s, r) => s + (r.costUsd ?? 0), 0).toFixed(4)}`);
  const out = args.out ?? path.resolve(__dirname, '../artifacts', 'context-topics.json');
  fs.writeFileSync(out, JSON.stringify({ createdAt: new Date().toISOString(), template: TEMPLATE, results }, null, 1));
  if (args['write-requests'] && caseFile) {
    for (const c of caseFile) {
      const first = results.find(r => r.id === c.id && r.rep === 1 && r.checklist);
      const checked = first.checklist.filter(t => t.checked).map(t => t.label);
      // The Costa Rica owner request selected every topic; the others use the checked defaults, as the app does.
      const checklist = c.id.startsWith('es-costa-rica-surf') ? first.checklist.map(t => t.label) : (checked.length >= 3 ? checked : first.checklist.slice(0, 4).map(t => t.label));
      const entry = { id: c.id, provenance: c.provenance, request: { ...c.request, checklist } };
      const index = requests.findIndex(r => r.id === entry.id);
      if (index >= 0) requests[index] = entry; else requests.push(entry);
    }
    fs.writeFileSync(REQUESTS_FILE, `${JSON.stringify(requests, null, 2)}\n`);
    console.log('wrote case requests');
  } else if (args['write-requests']) {
    for (const id of ['es-peanut-air', 'es-peanut-ingest', 'es-costa-rica-surf']) {
      const first = results.find(r => r.id === id && r.rep === 1 && r.checklist);
      const base = requests.find(r => r.id === id);
      const checked = first.checklist.filter(t => t.checked).map(t => t.label);
      const entry = { id: `${id}-${suffix}`, provenance: `Test ${suffix.slice(1)}: as ${id}, with topics from the topics prototype v4 (eval-context-topics.js, rep 1, checked topics)`,
        request: { ...base.request, checklist: checked.length >= 3 ? checked : first.checklist.slice(0, 4).map(t => t.label) } };
      const index = requests.findIndex(r => r.id === entry.id);
      if (index >= 0) requests[index] = entry; else requests.push(entry);
    }
    fs.writeFileSync(REQUESTS_FILE, `${JSON.stringify(requests, null, 2)}\n`);
    console.log(`wrote -${suffix} requests`);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
