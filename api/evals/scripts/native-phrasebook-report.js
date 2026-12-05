'use strict';

/** Renders results.json of eval-native-phrasebook.js as one self-contained, phone-friendly HTML page. */

const esc = value => String(value ?? '').replace(/[&<>"]/gu, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const p90 = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)] : null;
};
const mean = values => {
  const finite = values.filter(Number.isFinite);
  return finite.length ? finite.reduce((s, v) => s + v, 0) / finite.length : null;
};
const fmtS = ms => ms == null ? '–' : `${(ms / 1000).toFixed(1)} s`;
const fmtUsd = usd => usd == null ? '–' : `$${usd.toFixed(4)}`;

function summarize(results) {
  const ok = results.filter(r => r.ok);
  const sum = key => ok.reduce((s, r) => s + r.checks[key].length, 0);
  const stage = prefix => median(results.flatMap(r => {
    const byTopic = {};
    for (const call of r.calls.filter(c => c.stage?.startsWith(prefix) && c.outcome === 'ok')) {
      byTopic[call.stage] = (byTopic[call.stage] ?? 0) + call.durationMs;
    }
    return Object.values(byTopic);
  }));
  return {
    runs: results.length,
    ok: ok.length,
    medianMs: median(ok.map(r => r.elapsedMs)),
    p90Ms: p90(ok.map(r => r.elapsedMs)),
    meanCost: mean(ok.map(r => r.costUsd)),
    meanCards: mean(ok.map(r => r.checks.cards)),
    sameText: sum('sameTextAndGloss'),
    glossNotEnglish: sum('glossNotEnglish'),
    wrongScript: sum('targetWrongScript'),
    russian: sum('russianLetters'),
    titlesNotEnglish: sum('titlesNotEnglish'),
    glossNotes: sum('glossNotes'),
    missingReadings: ok.reduce((t, r) => t + (r.checks.missingReadings?.length ?? 0), 0),
    doubledOkurigana: ok.reduce((t, r) => t + (r.checks.doubledOkurigana?.length ?? 0), 0),
    problems: ok.reduce((s, r) => s + (r.problems?.length ?? 0), 0),
    retries: results.reduce((s, r) => s + r.notes.length, 0),
    genStageMs: stage('generate'),
    secondStageMs: stage('gloss') ?? stage('translate'),
  };
}

const SUMMARY_COLUMNS = [
  ['ok', 'OK', (s) => `${s.ok}/${s.runs}`],
  ['medianMs', 'Median time', s => fmtS(s.medianMs)],
  ['p90Ms', 'p90 time', s => fmtS(s.p90Ms)],
  ['genStageMs', 'Median stage 1 per topic', s => fmtS(s.genStageMs)],
  ['secondStageMs', 'Median stage 2 per topic', s => fmtS(s.secondStageMs)],
  ['meanCost', 'Mean cost', s => fmtUsd(s.meanCost)],
  ['meanCards', 'Mean cards', s => s.meanCards == null ? '–' : s.meanCards.toFixed(0)],
  ['sameText', 'Text = gloss', s => s.sameText],
  ['glossNotEnglish', 'Gloss not English', s => s.glossNotEnglish],
  ['titlesNotEnglish', 'Titles not English', s => s.titlesNotEnglish],
  ['wrongScript', 'Target wrong script', s => s.wrongScript],
  ['russian', 'Russian letters (uk)', s => s.russian],
  ['glossNotes', 'Gloss notes ( )', s => s.glossNotes],
  ['missingReadings', 'Cards missing readings', s => s.missingReadings],
  ['doubledOkurigana', 'Doubled okurigana', s => s.doubledOkurigana],
  ['problems', 'Problems reported by gloss', s => s.problems],
  ['retries', 'Retries', s => s.retries],
];

function summaryTable(rows) {
  return `<div class="scroll"><table><thead><tr><th>Arm</th>${SUMMARY_COLUMNS.map(([, label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead><tbody>${
    rows.map(([label, s]) => `<tr><th>${esc(label)}</th>${SUMMARY_COLUMNS.map(([, , fn]) => `<td>${esc(fn(s))}</td>`).join('')}</tr>`).join('')
  }</tbody></table></div>`;
}

function pronunciation(card) {
  if (card.romanization) return card.romanization;
  if (card.lang === 'zh' && card.reading) return card.reading.map(([base, ann]) => ann ?? base).join(' ').replace(/\s+([，。？！、,.?!])/gu, '$1');
  return '';
}

function cardHtml(card, speaker) {
  const who = speaker ? `<span class="who ${speaker}">${speaker === 'you' ? 'You' : 'Them'}</span>` : '';
  const pron = pronunciation(card);
  return `<div class="card">${who}<div class="t">${esc(card.text)}</div>${pron ? `<div class="r">${esc(pron)}</div>` : ''}<div class="g">${esc(card.translation)}</div></div>`;
}

function groupHtml(group) {
  const parts = [];
  parts.push(`<h5>Example conversation</h5>${group.exampleConversation.map(line => cardHtml(line.card, line.speaker)).join('')}`);
  parts.push(`<h5>Likely exchanges</h5>${group.likelyExchanges.map(exchange => `<div class="ex"><div class="et">${esc(exchange.title)}</div>${
    exchange.lines.map(line => line.responses.map((r, i) => (i ? '<div class="or">or</div>' : '') + cardHtml(r.card, line.speaker)).join('')).join('')}</div>`).join('')}`);
  parts.push(`<h5>Things to say</h5>${group.thingsToSay.map(item => cardHtml(item.card)).join('')}`);
  parts.push(`<h5>Words</h5>${group.words.map(family => `<div class="ex"><div class="et">${esc(family.title)}</div>${family.items.map(item => cardHtml(item.card)).join('')}</div>`).join('')}`);
  return parts.join('');
}

function renderReport(data, { ARMS, REQUESTS }) {
  const results = data.results;
  const arms = data.flags.arms;
  const overall = arms.map(arm => [ARMS[arm].label, summarize(results.filter(r => r.arm === arm))]);
  const perRequest = data.flags.requests.map(requestId => {
    const request = REQUESTS.find(r => r.id === requestId);
    const rows = arms.map(arm => [arm, summarize(results.filter(r => r.arm === arm && r.requestId === requestId))]);
    const rep1 = Object.fromEntries(arms.map(arm => [arm, results.find(r => r.arm === arm && r.requestId === requestId && r.rep === 1)]));
    const topics = request.request.checklist.map((topic, t) => `<section class="topic"><h4>${esc(topic)}</h4><div class="cols">${arms.map(arm => {
      const run = rep1[arm];
      const body = !run ? '<p>No run.</p>' : !run.ok ? `<p class="err">Failed: ${esc(run.error)}</p>` : groupHtml(run.response.groups[t]);
      const problems = (run?.problems ?? []).filter(p => p.topicIndex === t);
      return `<div class="col"><h5 class="arm">${esc(ARMS[arm].label)}</h5>${problems.length ? `<div class="probs"><b>Gloss model reported:</b><ul>${problems.map(p => `<li>${esc(p.text)} — ${esc(p.problem)}</li>`).join('')}</ul></div>` : ''}${body}</div>`;
    }).join('')}</div></section>`).join('');
    return `<section class="req"><h2>${esc(requestId)}</h2><p class="meta">${esc(request.request.seed)} · ${esc(request.request.language)} · ${esc(request.request.ability)} · ${esc(Object.values(request.request.answers).join('; '))}</p>${summaryTable(rows)}<details><summary>Repetition 1 side by side (swipe sideways)</summary>${topics}</details></section>`;
  }).join('');
  const failures = results.filter(r => !r.ok).map(r => `<li>${esc(r.arm)} ${esc(r.requestId)} rep ${r.rep}: ${esc(r.error)}</li>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Native-first phrasebook comparison</title><style>
body{font:15px/1.4 -apple-system,system-ui,sans-serif;margin:0;padding:12px;color:#1b1b1b;background:#fafafa}
h1{font-size:20px}h2{font-size:18px;margin:28px 0 4px}h4{margin:16px 0 6px}h5{margin:10px 0 4px;font-size:12px;text-transform:uppercase;color:#666}
.meta{color:#555;margin:0 0 8px}.scroll{overflow-x:auto}table{border-collapse:collapse;font-size:12px}th,td{border:1px solid #ddd;padding:4px 6px;text-align:left;white-space:nowrap}thead th{background:#eee}
.cols{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:8px}.col{flex:0 0 300px;scroll-snap-align:start;background:#fff;border:1px solid #ddd;border-radius:8px;padding:8px}
.arm{color:#0a5;text-transform:none;font-size:13px}.card{border-bottom:1px solid #eee;padding:4px 0}.t{font-size:16px}.r{color:#7a4;font-size:13px}.g{color:#666;font-size:13px}
.who{float:right;font-size:11px;border-radius:6px;padding:0 5px;background:#eef}.who.you{background:#efe}.ex{margin:6px 0;padding-left:6px;border-left:3px solid #ddd}.et{font-weight:600;font-size:13px}.or{font-size:11px;color:#999}
.err{color:#b00}.probs{background:#fff4e5;padding:4px 8px;border-radius:6px;font-size:12px}details summary{cursor:pointer;margin:8px 0;color:#05a}
</style></head><body>
<h1>Native-first phrasebook comparison</h1>
<p class="meta">${esc(data.createdAt)} · ${results.length} phrasebooks · repetitions ${data.flags.repetitions}. Checks are deterministic; "Text = gloss" counts cards whose two sides are the same (drift in arm A, English target text in the others).</p>
<h2>All requests</h2>${summaryTable(overall)}
${failures ? `<h2>Failures</h2><ul>${failures}</ul>` : ''}
${perRequest}
</body></html>`;
}

module.exports = { renderReport, summarize };
