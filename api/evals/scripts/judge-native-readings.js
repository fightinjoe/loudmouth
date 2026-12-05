#!/usr/bin/env node
'use strict';

/**
 * Reading review for the native-first phrasebook test: an independent model lists wrong Japanese readings,
 * romanization and Mandarin pinyin in phrasebooks from eval-native-phrasebook.js. Paid calls through
 * OpenRouter. Run from api/src:
 *   node --env-file=../.env ../evals/scripts/judge-native-readings.js --out=PATH --results=A.json[,B.json]
 *        [--arms=A,K-ds-r] [--requests=ja-vegan,zh-sick] [--reps=2] [--judge=anthropic/claude-opus-5.5]
 */

const fs = require('node:fs');

const INSTRUCTIONS = `You check pronunciation annotations in a language learner's phrasebook. You read Japanese and Mandarin Chinese like a native speaker and know modified Hepburn romanization and Hanyu Pinyin.

Each line shows the text with readings in square brackets after the characters they read: Japanese kanji runs carry hiragana readings, and Mandarin characters carry tone-marked pinyin. Japanese lines also show a romanization after "|".

List every error a learner would be misled by:
- reading: a bracketed reading that is wrong for this character in this word and sentence, including okurigana repeated inside the reading (抜[ぬき]き), a wrong tone, or a reading attached to the wrong characters.
- romanization: a Japanese romanization that does not match the text as read, or breaks modified Hepburn (particles は, へ, を as wa, e, o; macrons for long vowels).
Do not report a missing reading for kana, punctuation or Latin letters, spacing style, or a choice between two accepted readings. Mandarin neutral tones may be written without a mark; dictionary tones without tone sandhi are accepted.

Return only the JSON object.`;

function parseFlags(argv) {
  const flags = { arms: ['A', 'K-ds-r'], requests: ['ja-vegan', 'zh-sick'], reps: 2, judge: 'anthropic/claude-opus-5.5' };
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/u, '').split('=');
    if (['arms', 'requests', 'results'].includes(key)) flags[key] = value.split(',');
    else if (key === 'reps') flags[key] = Number(value);
    else flags[key] = value;
  }
  return flags;
}

function annotated(card) {
  const text = card.reading ? card.reading.map(([base, ann]) => (ann ? `${base}[${ann}]` : base)).join('') : card.text;
  return card.romanization ? `${text} | ${card.romanization}` : text;
}

function cardsOf(response) {
  return response.groups.flatMap(g => [
    ...g.thingsToSay.map(x => x.card),
    ...g.likelyExchanges.flatMap(e => e.lines.flatMap(l => l.responses.map(x => x.card))),
    ...g.exampleConversation.map(x => x.card),
    ...g.words.flatMap(f => f.items.map(x => x.card)),
  ]);
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const results = flags.results.flatMap(file => JSON.parse(fs.readFileSync(file, 'utf8')).results.map(r => ({ ...r, file })));
  const reviews = [];
  for (const requestId of flags.requests) {
    for (const arm of flags.arms) {
      const runs = results.filter(r => r.ok && r.arm === arm && r.requestId === requestId).slice(0, flags.reps);
      for (const run of runs) {
        const lines = [...new Set(cardsOf(run.response).filter(c => /\p{Script=Han}/u.test(c.text)).map(annotated))];
        const annotations = lines.reduce((n, line) => n + (line.split('|')[0].match(/\[/gu) ?? []).length, 0);
        const schema = { type: 'object', additionalProperties: false, required: ['errors'], properties: { errors: { type: 'array', items: {
          type: 'object', additionalProperties: false, required: ['line', 'kind', 'wrong', 'correct'],
          properties: { line: { type: 'string' }, kind: { type: 'string', enum: ['reading', 'romanization'] }, wrong: { type: 'string' }, correct: { type: 'string' } } } } } };
        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: flags.judge, max_tokens: 16000,
            messages: [{ role: 'system', content: INSTRUCTIONS }, { role: 'user', content: lines.join('\n') }],
            response_format: { type: 'json_schema', json_schema: { name: 'readings', strict: true, schema } },
            provider: { require_parameters: true, data_collection: 'deny' },
          }),
        });
        const data = await response.json();
        const errors = JSON.parse(data.choices[0].message.content).errors;
        reviews.push({ arm, requestId, rep: run.rep, file: run.file, lines: lines.length, annotations, errors, costUsd: data.usage?.cost });
        console.log(`${arm} ${requestId} rep${run.rep}: ${lines.length} lines, ${annotations} readings, ${errors.filter(e => e.kind === 'reading').length} reading errors, ${errors.filter(e => e.kind === 'romanization').length} romanization errors`);
        fs.writeFileSync(flags.out, JSON.stringify({ flags, reviews }, null, 1));
      }
    }
  }
  for (const requestId of flags.requests) for (const arm of flags.arms) {
    const rs = reviews.filter(r => r.arm === arm && r.requestId === requestId);
    if (!rs.length) continue;
    const ann = rs.reduce((n, r) => n + r.annotations, 0);
    const reading = rs.reduce((n, r) => n + r.errors.filter(e => e.kind === 'reading').length, 0);
    const roman = rs.reduce((n, r) => n + r.errors.filter(e => e.kind === 'romanization').length, 0);
    console.log(`${requestId} ${arm}: ${reading} reading errors in ${ann} readings (${(100 * reading / ann).toFixed(1)}%), ${roman} romanization errors, ${rs.length} phrasebooks`);
  }
  console.log(`Cost $${reviews.reduce((s, r) => s + (r.costUsd ?? 0), 0).toFixed(2)}`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
