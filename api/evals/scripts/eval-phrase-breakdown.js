#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { LLM_REGISTRY, getBackendName } = require('../../src/llm-config');
const { buildPhraseBreakdownPrompt } = require('../../src/phrase-breakdown/prompt');
const {
  parsePhraseBreakdownRequest, validatePhraseBreakdownResponse,
  PHRASE_BREAKDOWN_MAX_TOKENS, PHRASE_BREAKDOWN_TIMEOUT_MS,
} = require('../../src/phrase-breakdown');
const { buildUsageReport } = require('../../src/pricing');
const { validateBreakdownResponse } = require('../../src/schema');

const EVALS = path.resolve(__dirname, '..');
const HELP = `Evaluate /phrase-breakdown using real providers and production validation/normalization.
No HTTP server required. Makes paid calls; does not modify the production prompt.

From the repository root:
  node --env-file=api/.env api/evals/scripts/eval-phrase-breakdown.js

Options:
  --prompt=PATH           Compare a candidate against production (otherwise production only)
  --candidate-only        With --prompt, skip the production reference (e.g. a follow-up round
                          compared with an earlier artifact); halves the paid calls
  --fixtures=PATH         Fixture array (default: evals/fixtures/phrase-breakdown.json)
  --case=ID               Run one fixture
  --backend=NAME          Provider registry key (default: server configuration)
  --openrouter-model=ID   Instead of --backend, any OpenRouter model ID (eval only), e.g. openai/gpt-5.6-luna
  --reasoning=LEVEL       minimal or low thinking: Gemini adapters (thinking level; Gemini 3.8 Flash
                          accepts only low) and --openrouter-model (reasoning effort)
  --repetitions=N         Samples per phrase and prompt (default: 1)
  --out=PATH              New artifact file; never overwrite an existing run
  --replay=PATH           Print saved results without model calls or revalidation
  --verbose              Include roles, explanations, provenance, and review questions
  --help                 Show this help

Compact output groups dictionary Words beneath each contextual chunk and identifies its
explicit Word or Chunk target. Raw and normalized boundaries are shown when punctuation
normalization removes a chunk. Full responses are always saved. PASS means mechanical
checks only, not linguistic correctness. No runner retries.
`;

async function callModel(handler, prompt, options) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      handler(prompt, {
        maxOutputTokens: options.maxOutputTokens,
        signal: controller.signal,
        ...(options.reasoning ? { reasoning: options.reasoning } : {}),
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`Model call exceeded ${options.timeoutMs}ms`);
          controller.abort(error);
          reject(error);
        }, options.timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Eval-only OpenRouter call for a model without a production adapter, in the production
 * adapters' reply shape. Default reasoning, no JSON mode and no stored prompts, like `chatgpt`.
 */
function openRouterHandler(model) {
  const handler = async (prompt, { maxOutputTokens, signal, reasoning }) => {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) throw new Error('OPENROUTER_API_KEY environment variable is not set');
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: maxOutputTokens,
        ...(reasoning ? { reasoning: { effort: reasoning } } : {}),
        provider: { data_collection: 'deny' },
        messages: [
          { role: 'system', content: prompt.instructions },
          { role: 'user', content: prompt.input },
        ],
      }),
    });
    const data = await response.json();
    const choice = data?.choices?.[0];
    if (!response.ok || data?.error || !choice?.message?.content) {
      throw new Error(`OpenRouter ${response.status}: ${data?.error?.message ?? choice?.finish_reason ?? 'no content'}`);
    }
    const usage = data.usage ?? {};
    return {
      model: data.model ?? model,
      text: choice.message.content,
      usage: {
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens,
        reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
        ...(Number.isFinite(usage.cost) ? { costUsd: usage.cost } : {}),
      },
    };
  };
  handler.timeoutMs = 60000;
  return handler;
}

function printRecord(record, verbose = false) {
  const usage = record.usage;
  const snapshot = record.request.source.snapshot;
  console.log(`\n${snapshot.lang} | ${usage?.model ?? 'no model response'} | ${record.variant} #${record.repetition} | ${record.findings.length ? 'FAIL' : 'PASS'} mechanical${usage ? ` | ${(usage.durationMs / 1000).toFixed(2)}s | ${usage.outputTokens} output tokens` : ''}`);
  console.log(`${snapshot.text} → ${snapshot.translation}`);
  if (record.request.context) {
    console.log(`Context: ${typeof record.request.context === 'string'
      ? record.request.context : JSON.stringify(record.request.context)}`);
  }
  for (const finding of record.findings) console.log(`! ${finding}`);
  for (const reason of record.droppedExtras ?? []) console.log(`~ dropped extra: ${reason}`);
  if (verbose && record.provenance) console.log(`Provenance: ${record.provenance}`);
  if (record.raw != null) {
    try {
      const raw = JSON.parse(record.raw);
      const data = record.normalized ?? raw;
      if (record.normalization?.removed.length || verbose) {
        console.log(`Raw chunks:        ${raw.chunks.map(c => JSON.stringify(c.text)).join(' | ')}`);
        console.log(`Normalized chunks: ${data.chunks.map(c => JSON.stringify(c.text)).join(' | ')}`);
        if (record.normalization) console.log(`Removed ${record.normalization.removed.length}; local validation/normalization ${record.normalization.durationMs.toFixed(2)}ms`);
        for (const finding of record.rawFindings ?? []) console.log(`Raw finding: ${finding}`);
      }
      for (const [index, chunk] of data.chunks.entries()) {
        console.log(`  ${index}. ${JSON.stringify(chunk.text)} → ${chunk.gloss}`);
        if (Array.isArray(chunk.words)) {
          if (chunk.words.length) {
            console.log(`     Words: ${chunk.words.map(candidate => {
              const card = candidate?.card ?? candidate;
              return `${card?.text} — ${card?.translation}`;
            }).join(' | ')}`);
          }
          const rawTarget = raw.chunks?.[index]?.equivalentWordIndex;
          const target = chunk.target?.kind === 'word'
            ? `word[${chunk.target.index}]`
            : chunk.target?.kind ?? (rawTarget === null
              ? 'chunk' : Number.isSafeInteger(rawTarget) ? `word[${rawTarget}]` : 'missing');
          console.log(`     Target: ${target}`);
        }
        if (chunk.grammar) console.log(`     Grammar: ${chunk.grammar.name} — ${chunk.grammar.note}`);
        for (const example of chunk.examples ?? []) {
          const reading = Array.isArray(example.reading)
            ? ` [${example.reading.map(([base, annotation]) => annotation ? `${base}(${annotation})` : base).join('')}]` : '';
          console.log(`     Example: ${example.text}${reading} → ${example.translation}`);
        }
        if (verbose) {
          console.log(`     Role: ${chunk.role}`);
          console.log(`     Explanation: ${chunk.explanation}`);
        }
      }
    } catch {
      console.log(record.raw);
    }
  }
  if (verbose) {
    console.log('Human review:');
    for (const question of record.review ?? []) console.log(`  - ${question}`);
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    prompt: { type: 'string' },
    fixtures: { type: 'string' }, case: { type: 'string' }, backend: { type: 'string' },
    repetitions: { type: 'string', default: '1' }, out: { type: 'string' },
    replay: { type: 'string' }, verbose: { type: 'boolean', default: false }, help: { type: 'boolean' },
    'candidate-only': { type: 'boolean', default: false }, 'openrouter-model': { type: 'string' },
    reasoning: { type: 'string' },
  } });
  if (values.help) return console.log(HELP);
  if (values.replay) {
    const saved = JSON.parse(fs.readFileSync(values.replay, 'utf8'));
    for (const record of saved.records) printRecord(record, values.verbose);
    return;
  }
  const repetitions = Number(values.repetitions);
  if (!Number.isSafeInteger(repetitions) || repetitions < 1) throw new Error('--repetitions must be a positive integer');
  if (values.backend && values['openrouter-model']) throw new Error('Use either --backend or --openrouter-model');
  const backend = values['openrouter-model'] ? `openrouter:${values['openrouter-model']}` : values.backend ?? getBackendName();
  if (!values['openrouter-model'] && !Object.hasOwn(LLM_REGISTRY, backend)) throw new Error(`Unknown backend: ${backend}`);
  const handler = values['openrouter-model'] ? openRouterHandler(values['openrouter-model']) : LLM_REGISTRY[backend];
  const promptPath = values.prompt ? path.resolve(values.prompt) : null;
  const candidate = promptPath ? fs.readFileSync(promptPath, 'utf8') : null;
  if (candidate !== null && !candidate.trim()) throw new Error('Candidate prompt must not be blank');
  if (values['candidate-only'] && candidate === null) throw new Error('--candidate-only requires --prompt');
  const fixturesPath = path.resolve(values.fixtures ?? path.join(EVALS, 'fixtures/phrase-breakdown.json'));
  const fixtures = JSON.parse(fs.readFileSync(fixturesPath, 'utf8'));
  if (!Array.isArray(fixtures)) throw new Error('Fixtures must be an array');
  const selected = fixtures.filter(f => !values.case || f.id === values.case);
  if (!selected.length) throw new Error('No matching fixtures');
  const ids = new Set();
  for (const fixture of selected) {
    if (typeof fixture.id !== 'string' || !fixture.id || ids.has(fixture.id)) throw new Error('Fixture IDs must be nonempty and unique');
    ids.add(fixture.id);
    if (!Array.isArray(fixture.review) || fixture.review.some(q => typeof q !== 'string')) throw new Error(`${fixture.id}: review must be a string array`);
    const parsed = parsePhraseBreakdownRequest(fixture.request);
    if (parsed.error) throw new Error(`${fixture.id}: ${parsed.error}`);
    fixture.request = parsed.value;
  }
  if (values.reasoning !== undefined && !['minimal', 'low'].includes(values.reasoning)) throw new Error('--reasoning accepts minimal or low');
  if (values.reasoning && !values['openrouter-model'] && !['gemini-3.5-flash-lite', 'g-flash'].includes(backend)) {
    throw new Error(`--reasoning is not supported by backend ${backend}`);
  }
  const options = {
    maxOutputTokens: Math.min(PHRASE_BREAKDOWN_MAX_TOKENS, handler.maxOutputTokens ?? Infinity),
    timeoutMs: handler.timeoutMs || PHRASE_BREAKDOWN_TIMEOUT_MS,
    ...(values.reasoning ? { reasoning: values.reasoning } : {}),
  };
  const artifact = { startedAt: new Date().toISOString(), backend, promptPath, fixturesPath, options, records: [] };
  const outputPath = path.resolve(values.out ?? path.join(EVALS, 'artifacts', `phrase-breakdown-${artifact.startedAt.replace(/[:.]/gu, '-')}.json`));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(artifact, null, 2) + '\n', { flag: 'wx' });
  const perRepetition = candidate === null || values['candidate-only'] ? 1 : 2;
  console.log(`Running ${selected.length * repetitions * perRepetition} provider calls. Artifact: ${outputPath}`);
  for (const fixture of selected) {
    for (let repetition = 1; repetition <= repetitions; repetition++) {
      const variants = candidate === null ? ['production']
        : values['candidate-only'] ? ['candidate']
        : repetition % 2 ? ['production', 'candidate'] : ['candidate', 'production'];
      for (const variant of variants) {
        const prompt = buildPhraseBreakdownPrompt(fixture.request);
        if (variant === 'candidate') prompt.instructions = candidate;
        const record = {
          caseId: fixture.id, provenance: fixture.provenance, request: fixture.request,
          itemFormat: 'v2-candidates', variant, repetition, prompt, review: fixture.review,
          findings: [], rawFindings: [], droppedExtras: [],
        };
        const start = performance.now();
        try {
          const reply = await callModel(handler, prompt, options);
          record.raw = reply.text;
          // A provider-reported charge (OpenRouter) is the actual cost; otherwise list rates apply.
          // Reasoning tokens stay beside usage: the wire usage block has exact fields.
          record.usage = {
            ...buildUsageReport(reply.model, reply.usage, performance.now() - start),
            ...(Number.isFinite(reply.usage?.costUsd) ? { costUsd: reply.usage.costUsd } : {}),
          };
          if (Number.isFinite(reply.usage?.reasoningTokens)) record.reasoningTokens = reply.usage.reasoningTokens;
          const normalizationStart = performance.now();
          try {
            const raw = JSON.parse(reply.text);
            const removed = [];
            const indexMap = [];
            let kept = 0;
            for (const [index, chunk] of (Array.isArray(raw?.chunks) ? raw.chunks : []).entries()) {
              if (typeof chunk?.text === 'string' && /^[\p{P}\p{White_Space}]+$/u.test(chunk.text)) {
                removed.push({ index, text: chunk.text });
                indexMap.push(null);
                record.rawFindings.push(`chunks[${index}] is punctuation/whitespace-only: ${JSON.stringify(chunk.text)}`);
              } else indexMap.push(kept++);
            }
            const assembled = validatePhraseBreakdownResponse(reply.text, fixture.request, record.droppedExtras);
            record.normalized = validateBreakdownResponse(
              { ...assembled, usage: record.usage },
              fixture.request,
            );
            record.normalization = { removed, indexMap, durationMs: performance.now() - normalizationStart };
            const seen = new Set();
            for (const chunk of record.normalized.chunks) {
              for (const candidate of chunk.words) {
                const card = candidate.card;
                const key = JSON.stringify([card.lang, card.text, card.partOfSpeech, card.senseKey]);
                if (seen.has(key)) record.findings.push(`Repeated Word identity: ${card.text} (${card.senseKey})`);
                seen.add(key);
              }
            }
          } catch (error) {
            record.findings.push(`validation: ${error.message}`);
          }
        } catch (error) {
          record.findings.push(`provider: ${error.message}`);
          record.durationMs = Math.round(performance.now() - start);
        }
        artifact.records.push(record);
        fs.writeFileSync(outputPath, JSON.stringify(artifact, null, 2) + '\n');
        printRecord(record, values.verbose);
      }
    }
  }
  console.log(`\nSaved: ${outputPath}`);
  if (artifact.records.some(r => r.findings.length)) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
