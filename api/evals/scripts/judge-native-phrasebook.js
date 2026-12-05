#!/usr/bin/env node
'use strict';

/**
 * Blind review for the native-first phrasebook test (docs/proposals/native-phrasebook-generation.md).
 * Reads results.json of eval-native-phrasebook.js, shows each topic of the chosen arms to independent judge
 * models in a random order under letter labels, and writes judgments.json plus a summary.
 *
 * Preferred: blind packets for a Claude subagent on the owner's subscription, then import its answers:
 *   node ../evals/scripts/judge-native-phrasebook.js --results=PATH --arms=A,K-ds-r --requests=ID,... --reps=2 --write-packets=DIR
 *   node ../evals/scripts/judge-native-phrasebook.js --import-packets=DIR --arms=A,K-ds-r --judges=claude-opus-5-5-subagent
 * Paid API reviews through OpenRouter (name the models; run from api/src):
 *   node --env-file=../.env ../evals/scripts/judge-native-phrasebook.js --results=PATH --judges=MODEL[,MODEL] [--reps=2]
 *   node ../evals/scripts/judge-native-phrasebook.js --summarize=PATH/judgments.json
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const HERE = path.resolve(__dirname, '../native-phrasebook');
// Rubric v3 (rubric 3.0, owner decision 2026-12-03): correctness, orientation, coverage, value. --rubric=v3 is the default
// and the only rubric.
const RUBRICS = {
  v3: { file: 'judge-prompt-v3.txt', dimensions: ['correctness', 'orientation', 'coverage', 'value'], kinds: ['correctness', 'orientation', 'coverage', 'value'] },
};
let INSTRUCTIONS;
const REQUESTS = JSON.parse(fs.readFileSync(path.join(HERE, 'requests.json'), 'utf8'));
const LANGUAGE_NAMES = { es: 'Spanish', ja: 'Japanese', zh: 'Mandarin Chinese', cs: 'Czech', uk: 'Ukrainian' };
let DIMENSIONS;
let KINDS;
function useRubric(version) {
  const rubric = RUBRICS[version];
  if (!rubric) throw new Error(`Unknown rubric ${version}`);
  INSTRUCTIONS = fs.readFileSync(path.join(HERE, rubric.file), 'utf8');
  DIMENSIONS = rubric.dimensions;
  KINDS = rubric.kinds;
}

function parseFlags(argv) {
  // Claude reviews run as subagents on the owner's subscription through packets (owner decision 2026-12-03);
  // paid API judges through OpenRouter must be named explicitly with --judges.
  const flags = { arms: ['A', 'K-ds-r'], judges: ['claude-subagent'], reps: 2, concurrency: 4 };
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/u, '').split('=');
    if (key === 'arms' || key === 'judges' || key === 'requests') flags[key] = value.split(',');
    else if (key === 'reps' || key === 'concurrency' || key === 'limit') flags[key] = Number(value);
    else if (['results', 'summarize', 'out', 'write-packets', 'import-packets', 'rubric'].includes(key)) flags[key] = value;
    else if (key === 'whole') flags.whole = true;
    else throw new Error(`Unknown option ${arg}`);
  }
  return flags;
}

function seededOrder(items, seed) {
  return items
    .map(item => ({ item, key: crypto.createHash('sha256').update(`${seed}:${item}`).digest('hex') }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ item }) => item);
}

function renderGroup(group) {
  const line = (card, speaker) => `- ${speaker ? `[${speaker === 'you' ? 'Learner' : 'Other person'}] ` : ''}${card.text} — "${card.translation}"`;
  const out = ['Things to say (the learner\'s own lines):', ...group.thingsToSay.map(item => line(item.card))];
  out.push('', 'Likely exchanges:');
  for (const exchange of group.likelyExchanges) {
    out.push(`  ${exchange.title}`);
    for (const turn of exchange.lines) {
      turn.responses.forEach((response, i) => out.push(`  ${i ? '  or: ' : ''}${line(response.card, turn.speaker)}`));
    }
  }
  out.push('', 'Words:');
  for (const family of group.words) out.push(`  ${family.title}: ${family.items.map(item => `${item.card.text} — "${item.card.translation}"`).join('; ')}`);
  out.push('', 'Example conversation:', ...group.exampleConversation.map(item => line(item.card, item.speaker)));
  return out.join('\n');
}

function responseSchema(labels) {
  const score = { type: 'integer', enum: [0, 1, 2, 3, 4] };
  const label = { type: 'string', enum: labels };
  const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
  return object({
    versions: { type: 'array', items: object({ label, ...Object.fromEntries(DIMENSIONS.map(d => [d, score])) }) },
    ranking: { type: 'array', items: label },
    errors: { type: 'array', items: object({
      label, text: { type: 'string' }, kind: { type: 'string', enum: KINDS },
      severity: { type: 'string', enum: ['minor', 'material'] }, note: { type: 'string' },
    }) },
    summary: { type: 'string' },
  });
}

async function callJudge(model, instructions, input, schema) {
  const started = performance.now();
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(300000),
    body: JSON.stringify({
      model, max_tokens: 16000,
      messages: [{ role: 'system', content: instructions }, { role: 'user', content: input }],
      response_format: { type: 'json_schema', json_schema: { name: 'review', strict: true, schema } },
      provider: { require_parameters: true, data_collection: 'deny' },
    }),
  });
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!response.ok || !text) throw new Error(`${model}: HTTP ${response.status} ${JSON.stringify(data?.error ?? data).slice(0, 300)}`);
  return { json: JSON.parse(text), costUsd: data.usage?.cost ?? null, durationMs: Math.round(performance.now() - started), usage: data.usage };
}

function buildItems(results, flags) {
  const ok = new Map(results.filter(r => r.ok).map(r => [`${r.arm}|${r.requestId}|${r.rep}`, r]));
  const items = [];
  for (const { id, request } of REQUESTS.filter(r => !flags.requests || flags.requests.includes(r.id))) {
    const reps = [1, 2, 3].filter(rep => flags.arms.every(arm => ok.has(`${arm}|${id}|${rep}`))).slice(0, flags.reps);
    for (const rep of reps) {
      if (flags.whole) {
        // Whole-phrasebook review: versions may have different topics (topics chosen after the answers).
        items.push({ requestId: id, rep, topicIndex: 'all', topic: 'all', request, whole: true,
          phrasebooks: Object.fromEntries(flags.arms.map(arm => [arm, ok.get(`${arm}|${id}|${rep}`).response])) });
        continue;
      }
      request.checklist.forEach((topic, topicIndex) => {
        items.push({ requestId: id, rep, topicIndex, topic, request,
          groups: Object.fromEntries(flags.arms.map(arm => [arm, ok.get(`${arm}|${id}|${rep}`).response.groups[topicIndex]])) });
      });
    }
  }
  return items;
}

function itemInput(item, judge, arms) {
  const seed = `${item.requestId}|${item.rep}|${item.topicIndex}|${judge}`;
  const order = seededOrder(arms, seed);
  const labels = order.map((_, i) => String.fromCharCode(88 + i > 90 ? 65 + i : 88 + i)); // X, Y, Z, then A…
  const { request } = item;
  const input = [
    `Target language: ${LANGUAGE_NAMES[request.language]}`,
    `Situation: ${request.seed}`,
    `Learner ability: ${request.ability}`,
    `Learner's answers: ${Object.entries(request.answers).map(([q, a]) => `${q} ${a}`).join(' | ')}`,
    ...(item.whole ? [
      'Each version is a whole phrasebook. The versions chose their own chapters (topics); judge whether the chapters fit this learner as part of usefulness and coverage.',
      '',
      ...order.map((arm, i) => `===== VERSION ${labels[i]} =====\n${item.phrasebooks[arm].groups.map(group => `----- Chapter: ${group.title} -----\n${renderGroup(group)}`).join('\n\n')}\n`),
    ] : [
      `This chapter: ${item.topic}`,
      `Other chapters of the phrasebook: ${request.checklist.filter((_, i) => i !== item.topicIndex).join('; ')}`,
      '',
      ...order.map((arm, i) => `===== VERSION ${labels[i]} =====\n${renderGroup(item.groups[arm])}\n`),
    ]),
  ].join('\n');
  return { order, labels, input };
}

async function judgeItem(item, judge, arms) {
  const { order, labels, input } = itemInput(item, judge, arms);
  const reply = await callJudge(judge, INSTRUCTIONS, input, responseSchema(labels));
  const armOf = Object.fromEntries(labels.map((label, i) => [label, order[i]]));
  return {
    requestId: item.requestId, rep: item.rep, topicIndex: item.topicIndex, topic: item.topic, judge, labels: armOf,
    scores: Object.fromEntries(reply.json.versions.map(v => [armOf[v.label], Object.fromEntries(DIMENSIONS.map(d => [d, v[d]]))])),
    ranking: reply.json.ranking.map(label => armOf[label]),
    errors: reply.json.errors.map(e => ({ ...e, arm: armOf[e.label] })),
    summary: reply.json.summary, costUsd: reply.costUsd, durationMs: reply.durationMs,
  };
}

function summarize(data) {
  const { judgments, flags } = data;
  const lines = [];
  const table = (title, rows, header) => { lines.push(`\n${title}`, header, ...rows); };
  for (const judge of ['all', ...flags.judges]) {
    const js = judgments.filter(j => judge === 'all' || j.judge === judge);
    const rows = flags.arms.map(arm => {
      const dims = DIMENSIONS.map(d => {
        const values = js.map(j => j.scores[arm]?.[d]).filter(Number.isFinite);
        const dist = [0, 1, 2, 3, 4].map(s => values.filter(v => v === s).length);
        const mean = values.reduce((a, b) => a + b, 0) / values.length;
        return `${mean.toFixed(2)} [${dist.join('/')}]`;
      });
      const first = js.filter(j => j.ranking[0] === arm).length;
      const errors = js.flatMap(j => j.errors.filter(e => e.arm === arm));
      const material = errors.filter(e => e.severity === 'material');
      const kinds = KINDS.map(k => `${k} ${material.filter(e => e.kind === k).length}`).join(', ');
      return `${arm.padEnd(8)} | ${dims.join(' | ')} | first ${first}/${js.length} | errors ${errors.length}, material ${material.length} (${kinds})`;
    });
    table(`Judge: ${judge} (${js.length} judgments). Mean [count of 0/1/2/3/4]`, rows, `arm      | ${DIMENSIONS.join(' | ')} | ranked first | errors`);
  }
  for (const language of ['es', 'ja', 'zh', 'cs', 'uk']) {
    const js = judgments.filter(j => REQUESTS.find(r => r.id === j.requestId).request.language === language);
    lines.push(`\n${language}: ranked first ${flags.arms.map(arm => `${arm} ${js.filter(j => j.ranking[0] === arm).length}`).join(', ')} of ${js.length}`);
  }
  const agree = (() => {
    const byItem = new Map();
    for (const j of judgments) {
      const key = `${j.requestId}|${j.rep}|${j.topicIndex}`;
      byItem.set(key, [...(byItem.get(key) ?? []), j.ranking[0]]);
    }
    const pairs = [...byItem.values()].filter(v => v.length === 2);
    return `${pairs.filter(([a, b]) => a === b).length} of ${pairs.length}`;
  })();
  lines.push(`\nJudges agree on the best version in ${agree} topics.`);
  lines.push(`Cost: $${judgments.reduce((s, j) => s + (j.costUsd ?? 0), 0).toFixed(2)}`);
  return lines.join('\n');
}

/**
 * Packets for a reviewer that is not called through an API (a Claude subagent on the owner's subscription):
 * one Markdown file per topic with the versions under random letters, the instructions and answer format,
 * and a private key file that maps letters to arms. The reviewer writes answers.json beside the packets.
 */
function writePackets(flags) {
  const results = JSON.parse(fs.readFileSync(flags.results, 'utf8')).results;
  const items = buildItems(results, flags);
  const dir = flags['write-packets'];
  fs.mkdirSync(path.join(dir, 'items'), { recursive: true });
  const key = [];
  items.forEach((item, n) => {
    const id = String(n + 1).padStart(2, '0');
    const { order, labels, input } = itemInput(item, 'packet', flags.arms);
    fs.writeFileSync(path.join(dir, 'items', `${id}.txt`), `# Item ${id}\n\n${input}`);
    key.push({ item: id, requestId: item.requestId, rep: item.rep, topicIndex: item.topicIndex, topic: item.topic,
      labels: Object.fromEntries(labels.map((label, i) => [label, order[i]])) });
  });
  fs.writeFileSync(path.join(dir, '..', `${path.basename(dir)}-key.json`), JSON.stringify(key, null, 1));
  fs.writeFileSync(path.join(dir, 'INSTRUCTIONS.txt'), `${INSTRUCTIONS}
## Answer format

Write \`answers.json\` in this folder: a JSON array with one object per item file, in item order:

\`\`\`json
{"item": "01",
 "versions": [{"label": "X", ${DIMENSIONS.map(d => `"${d}": 0`).join(', ')}}],
 "ranking": ["X", "Y", "Z"],
 "errors": [{"label": "X", "text": "exact text", "kind": "${KINDS.join('|')}", "severity": "minor|material", "note": "short note"}],
 "summary": "2 or 3 sentences"}
\`\`\`
`);
  console.log(`${items.length} items in ${dir}; key in ${path.join(dir, '..', `${path.basename(dir)}-key.json`)}`);
}

function importPackets(flags) {
  const dir = flags['import-packets'];
  const key = JSON.parse(fs.readFileSync(path.join(dir, '..', `${path.basename(dir)}-key.json`), 'utf8'));
  const answers = JSON.parse(fs.readFileSync(path.join(dir, 'answers.json'), 'utf8'));
  const judge = flags.judges[0];
  const judgments = answers.map(answer => {
    const k = key.find(entry => entry.item === answer.item);
    const armOf = k.labels;
    return {
      requestId: k.requestId, rep: k.rep, topicIndex: k.topicIndex, topic: k.topic, judge, labels: armOf,
      scores: Object.fromEntries(answer.versions.map(v => [armOf[v.label], Object.fromEntries(DIMENSIONS.map(d => [d, v[d]]))])),
      ranking: answer.ranking.map(label => armOf[label]),
      errors: answer.errors.map(e => ({ ...e, arm: armOf[e.label] })),
      summary: answer.summary,
    };
  });
  const out = { flags: { ...flags, judges: [judge] }, judgments, failures: [] };
  fs.writeFileSync(path.join(dir, '..', `${path.basename(dir)}-judgments.json`), JSON.stringify(out, null, 1));
  console.log(summarize(out));
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  useRubric(flags.rubric ?? 'v3');
  if (flags['write-packets']) return writePackets(flags);
  if (flags['import-packets']) return importPackets(flags);
  if (flags.summarize) {
    console.log(summarize(JSON.parse(fs.readFileSync(flags.summarize, 'utf8'))));
    return;
  }
  if (flags.judges.includes('claude-subagent')) throw new Error('API reviews need --judges=<OpenRouter model ids>; use --write-packets for a Claude subagent');
  const results = JSON.parse(fs.readFileSync(flags.results, 'utf8')).results;
  const items = buildItems(results, flags).slice(0, flags.limit ?? Infinity);
  const jobs = items.flatMap(item => flags.judges.map(judge => ({ item, judge })));
  const out = flags.out ?? path.join(path.dirname(flags.results), 'judgments.json');
  // Resume: keep earlier judgments in the output file and judge only what is missing.
  const previous = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')).judgments : [];
  const done = new Set(previous.map(j => `${j.requestId}|${j.rep}|${j.topicIndex}|${j.judge}`));
  const judgments = [...previous];
  const failures = [];
  const pending = jobs.filter(({ item, judge }) => !done.has(`${item.requestId}|${item.rep}|${item.topicIndex}|${judge}`));
  let next = 0;
  await Promise.all(Array.from({ length: flags.concurrency }, async () => {
    while (next < pending.length) {
      const { item, judge } = pending[next++];
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          judgments.push(await judgeItem(item, judge, flags.arms));
          break;
        } catch (error) {
          const rateLimited = /HTTP 429/u.test(error.message);
          if (attempt === 5 || (!rateLimited && attempt === 1)) {
            failures.push({ requestId: item.requestId, rep: item.rep, topicIndex: item.topicIndex, judge, error: String(error.message) });
            break;
          }
          if (rateLimited) await new Promise(resolve => setTimeout(resolve, 20000));
        }
      }
      console.log(`${judgments.length + failures.length}/${jobs.length} ${judge} ${item.requestId} rep${item.rep} t${item.topicIndex}`);
      fs.writeFileSync(out, JSON.stringify({ flags, judgments, failures }, null, 1));
    }
  }));
  fs.writeFileSync(out, JSON.stringify({ flags, judgments, failures }, null, 1));
  console.log(summarize({ flags, judgments }));
  if (failures.length) console.log('Failures:', failures);
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
