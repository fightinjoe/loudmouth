#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { createRequire } = require('node:module');

const sharp = createRequire(path.resolve(__dirname, '../../src/package.json'))('sharp');
const { buildStampSheetPrompt, stampRows } = require('../../src/phrasebook-image/prompt');

const EVALS = path.resolve(__dirname, '..');
const OPENROUTER = 'https://openrouter.ai/api/v1';
const TIMEOUT_MS = 180_000;
const SIZES = new Set(['large', 'medium', 'small']);
const MODELS = {
  flux: { id: 'black-forest-labs/flux.2-klein-4b', api: 'images', provider: 'black-forest-labs' },
  'nano-lite': { id: 'google/gemini-3.1-flash-lite-image', api: 'chat', provider: 'google-vertex' },
};

const help = () => `Generate stamp sprite sheets (8 two-ink rubber stamps, two rows of four) for visual review.
Makes paid OpenRouter calls: one image per case, prompt version and model. No server required.

From the repository root:
  node --env-file=api/.env api/evals/scripts/eval-stamp-sheet.js --case=costa-rica-surf

Options:
  --fixtures=PATH   Fixture array (default: evals/fixtures/stamp-sheets.json)
  --case=ID         Run one fixture (repeatable; default: all)
  --model=KEY       ${Object.keys(MODELS).join(', ')} (repeatable; default: all)
  --prompt=VERSION  ${Object.keys(PROMPTS).join(', ')} (repeatable; default: all)
  --out=DIR         New run directory (default: evals/artifacts/stamp-sheets/<timestamp>)
  --dry-run         Print prompts without calling models
  --help            Show this help

Each image is saved next to run.json, which records the prompt, model, cost and duration.
`;

function validateCase(entry) {
  const where = `fixture ${entry?.id ?? '(no id)'}`;
  if (typeof entry?.id !== 'string' || typeof entry.seed !== 'string') throw new Error(`${where}: id and seed are required`);
  if (!Array.isArray(entry.stamps) || entry.stamps.length !== 8) throw new Error(`${where}: exactly 8 stamps are required`);
  for (const stamp of entry.stamps) {
    if (typeof stamp.subject !== 'string' || !SIZES.has(stamp.size)) throw new Error(`${where}: each stamp needs a subject and a size of ${[...SIZES].join('/')}`);
  }
  const accents = entry.stamps.filter(stamp => stamp.accent).length;
  if (accents < 1 || accents > 2) throw new Error(`${where}: 1–2 stamps carry the accent, found ${accents}`);
  return entry;
}

const LETTERPRESS_GAPS = 'Leave wide, completely clean white gaps between neighbouring prints and between the two rows: no ink, specks, smudges or marks anywhere outside the prints. No print touches or overlaps another print or the edge of the image.';
const LETTERPRESS_INKS = [
  'Inks: exactly two flat inks, black and red. Print everything in pure black ink, except the part named after ACCENT, which is printed in pure red ink (#FF0000) instead of black. The accent is a small, clearly defined part of its print, no more than about a quarter of it, sitting against black linework of the same print; the rest of that print is black. Prints without an ACCENT contain no red at all.',
  'No other colours, no grey tones, no tonal shading, halftones, washes, gradients or drop shadows, no borders or frames around the prints, no text or labels, no paper texture and no marks on the background.',
];

const letterpressPrompt = (opening, styleLines) => stamps => [
  opening,
  LETTERPRESS_GAPS,
  '',
  ...stampRows(stamps),
  '',
  ...styleLines,
  '',
  ...LETTERPRESS_INKS,
].join('\n');

// Prompt versions live side by side so runs can compare them; never edit a version once it has been run.
// v2 is the production prompt, owned by api/src/phrasebook-image/prompt.js.
const PROMPTS = {
  v1: stamps => [
    'A sheet of eight hand-carved rubber-stamp prints on plain, pure white paper, arranged in two rows of four.',
    'Leave wide, completely empty white gaps between neighbouring prints and between the two rows. No print touches or overlaps another print or the edge of the image.',
    '',
    ...stampRows(stamps),
    '',
    'Style: vintage hand-printed rubber stamps in the manner of a linocut. Bold, simplified silhouettes built from solid ink areas, with details carved out as white lines, and slightly uneven, speckled ink coverage. Each print shows only its subject, upright, with no scenery around it.',
    'Every print was carved with the same tool, so lines and carved details have the same thickness in every print regardless of its size. Large prints are about twice as tall as small prints; medium prints fall between.',
    '',
    'Inks: exactly two flat inks. Print everything in pure black ink, except the part named after ACCENT, which is printed in pure red ink (#FF0000) instead of black. Prints without an ACCENT contain no red at all.',
    'No other colours, no grey tones, no shading, gradients or shadows, no outlines or borders around the prints, no text or labels, no frames, no paper texture and no marks on the background.',
  ].join('\n'),
  v2: buildStampSheetPrompt,
  'v3-woodcut': letterpressPrompt(
    'A sheet of eight fine letterpress wood-engraving spot illustrations on plain, pure white paper, arranged in two rows of four.',
    [
      'Style: refined vintage letterpress relief prints, like fine wood-engraved printer\'s cuts in a classic travel guidebook, drawn with realistic, understated editorial proportions rather than cute or cartoon shapes. Balance crisp fine black linework, open uninked white paper, and selective small solid ink areas, using clean parallel engraved lines and restrained hatching to suggest form, folds, leaves, feathers, fur, weave or grain. Crisp, even letterpress ink edges with only minimal organic irregularity—no heavy chalky speckling or blotchy rubber-stamp distress. Keep linework clean and legible when printed around 3 cm tall, without microscopic cross-hatching that clogs together. Each print is a cohesive, self-contained subject shown upright with no scenery or floating loose dots around it.',
      'Every print belongs to the same type-foundry set, engraved with the same burin so line weight is consistent across all eight prints regardless of size. Large prints are about twice as tall as small prints; medium prints fall between.',
    ],
  ),
  'v3-linepress': letterpressPrompt(
    'A sheet of eight fine letterpress line-cut spot illustrations on plain, pure white paper, arranged in two rows of four.',
    [
      'Style: refined letterpress line-cut spot illustrations, like small metal-plate vignettes in a literary pocket guidebook or bespoke stationery. Drawn primarily in crisp, fine black ink lines with generous open white space inside each object—avoid heavy solid-black silhouettes. Use delicate interior details and sparse, rhythmic parallel shading lines for depth and texture, with crisp even ink edges and no distressed rubber-stamp speckling. Realistic, understated editorial proportions—never chunky, childish, or clip-art. Keep linework clean and legible when printed around 3 cm tall, without microscopic cross-hatching that clogs together. Each print is a cohesive, self-contained subject shown upright with no scenery or floating loose dots around it.',
      'Every print belongs to the same type-foundry set, etched to the same line weight across all eight prints regardless of size. Large prints are about twice as tall as small prints; medium prints fall between.',
    ],
  ),
  'v3-botanical': letterpressPrompt(
    'A sheet of eight vintage field-guide letterpress engravings on plain, pure white paper, arranged in two rows of four.',
    [
      'Style: vintage field-guide letterpress engravings, like 19th-century botanical and travel-journal relief cuts. Crisp, precise black ink linework with fine descriptive detail and neat directional parallel-line shading (never dense muddy cross-hatching), keeping plenty of clean white paper showing through so every print stays sharp at about 3 cm tall. Naturalistic, adult editorial proportions—never bold icons, chunky silhouettes, or cartoon clip art. Crisp, clean letterpress ink edges with no blotchy rubber-stamp speckling. Each print is a cohesive, self-contained subject shown upright with no scenery or floating loose dots around it.',
      'Every print belongs to the same natural-history plate series, engraved with the same fine line weight across all eight prints regardless of size. Large prints are about twice as tall as small prints; medium prints fall between.',
    ],
  ),
};

async function readJson(response) {
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

async function generate(model, prompt, signal) {
  const headers = { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' };
  if (model.api === 'images') {
    const result = await readJson(await fetch(`${OPENROUTER}/images`, {
      method: 'POST', headers, signal,
      body: JSON.stringify({ model: model.id, prompt, aspect_ratio: '16:9', output_format: 'png', n: 1,
        provider: { only: [model.provider], allow_fallbacks: false } }),
    }));
    const base64 = result.data?.[0]?.b64_json;
    if (typeof base64 !== 'string') throw new Error('No inline image in the response');
    return { bytes: Buffer.from(base64, 'base64'), costUsd: result.usage?.cost ?? null, note: null };
  }
  const result = await readJson(await fetch(`${OPENROUTER}/chat/completions`, {
    method: 'POST', headers, signal,
    body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: prompt }],
      modalities: ['image', 'text'], image_config: { aspect_ratio: '16:9' },
      provider: { only: [model.provider], allow_fallbacks: false } }),
  }));
  const message = result.choices?.[0]?.message;
  const url = message?.images?.[0]?.image_url?.url;
  const match = typeof url === 'string' && /^data:image\/[a-z]+;base64,(.+)$/u.exec(url);
  if (!match) throw new Error(`No inline image in the response${message?.content ? `; text: ${String(message.content).slice(0, 300)}` : ''}`);
  return { bytes: Buffer.from(match[1], 'base64'), costUsd: result.usage?.cost ?? null, note: message.content || null };
}

async function runOne(entry, version, modelKey, outDir) {
  const model = MODELS[modelKey];
  const prompt = PROMPTS[version](entry.stamps);
  const startedAt = performance.now();
  const record = { case: entry.id, seed: entry.seed, promptVersion: version, model: model.id, prompt };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Exceeded ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
  try {
    const { bytes, costUsd, note } = await generate(model, prompt, controller.signal);
    const { format, width, height } = await sharp(bytes).metadata();
    const file = `${entry.id}--${version}--${modelKey}.${format === 'jpeg' ? 'jpg' : format}`;
    fs.writeFileSync(path.join(outDir, file), bytes);
    Object.assign(record, { file, format, width, height, costUsd, note });
  } catch (error) {
    record.error = error.message;
  } finally {
    clearTimeout(timer);
    record.durationMs = Math.round(performance.now() - startedAt);
  }
  const outcome = record.error ? `ERROR ${record.error}` : `${record.file} ${record.width}×${record.height} $${record.costUsd ?? '?'}`;
  console.log(`${entry.id} | ${version} | ${modelKey} | ${(record.durationMs / 1000).toFixed(1)}s | ${outcome}`);
  return record;
}

async function main() {
  const { values } = parseArgs({ options: {
    fixtures: { type: 'string' }, case: { type: 'string', multiple: true }, model: { type: 'string', multiple: true },
    prompt: { type: 'string', multiple: true }, out: { type: 'string' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) return void console.log(help());
  const fixtures = JSON.parse(fs.readFileSync(values.fixtures ?? path.join(EVALS, 'fixtures', 'stamp-sheets.json'), 'utf8')).map(validateCase);
  const cases = values.case ? values.case.map(id => fixtures.find(entry => entry.id === id) ?? (() => { throw new Error(`Unknown case ${id}`); })()) : fixtures;
  const modelKeys = values.model ?? Object.keys(MODELS);
  for (const key of modelKeys) if (!MODELS[key]) throw new Error(`Unknown model ${key}; choose from ${Object.keys(MODELS).join(', ')}`);
  const versions = values.prompt ?? Object.keys(PROMPTS);
  for (const version of versions) if (!PROMPTS[version]) throw new Error(`Unknown prompt ${version}; choose from ${Object.keys(PROMPTS).join(', ')}`);

  if (values['dry-run']) {
    for (const entry of cases) for (const version of versions) console.log(`--- ${entry.id} ${version} (${entry.seed})\n${PROMPTS[version](entry.stamps)}\n`);
    return;
  }
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set; run with --env-file=api/.env');
  const startedAt = new Date().toISOString();
  const outDir = path.resolve(values.out ?? path.join(EVALS, 'artifacts', 'stamp-sheets', startedAt.replace(/[:.]/gu, '-')));
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new Error(`${outDir} is not empty; never overwrite a run`);
  fs.mkdirSync(outDir, { recursive: true });

  const records = await Promise.all(cases.flatMap(entry =>
    versions.flatMap(version => modelKeys.map(key => runOne(entry, version, key, outDir)))));
  fs.writeFileSync(path.join(outDir, 'run.json'), `${JSON.stringify({ startedAt, records }, null, 2)}\n`);
  const total = records.reduce((sum, record) => sum + (record.costUsd ?? 0), 0);
  console.log(`\n${records.length} calls, reported cost $${total.toFixed(4)}; saved to ${path.relative(process.cwd(), outDir)}`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
