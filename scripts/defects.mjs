#!/usr/bin/env node
// Defect collection tool for evals/fixtures/defects: real API responses with reviewed content defects, kept so tests,
// model comparisons and prompt changes can be checked against them. Run from anywhere inside the repository.
//
//   node scripts/defects.mjs scan [--dir api/tmp]
//   node scripts/defects.mjs add --capture <file> --id <slug> --summary <text> [--reported-by <name>]
//        [--detected] [--location response|request --pointer <json-pointer> --category <slug> --note <text>
//        [--expected <json>]]
//   node scripts/defects.mjs check
//   node scripts/defects.mjs list
//
// scan lists local captures (api/tmp, written by `npm run dev` in api/src) whose responses fail a deterministic
// detector. add copies one capture's request and the defective values into evals/fixtures/defects/<id>.json; with an
// existing id it appends defects. --detected adds every defect the detectors find; --pointer adds one reviewed defect
// that no detector finds (or a detector misses), with the value at that pointer. Only the request and the defective
// values are kept, never the whole response. check validates every entry and reports which defects each detector
// catches; it exits 1 on a malformed entry, not on a miss. The method is in docs/evals/defects.md.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const DIR = join(ROOT, 'evals/fixtures/defects');
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CAPTURE = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z)-([a-z-]+?)(?:-[0-9a-f]{8})?(?:\.json)?$/;
const PROMPTS = {
  '/phrasebook': ['api/src/phrasebook/prompt.txt', 'api/src/phrasebook/translate-prompt.txt', 'api/src/phrasebook/reading-rules-zh.txt', 'api/src/phrasebook/reading-rules-ja.txt'],
  '/phrase-breakdown': ['api/src/phrase-breakdown/prompt.txt'],
};

class UsageError extends Error {}
const fail = (message) => { throw new UsageError(message); };
const rel = (path) => relative(ROOT, path);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function schema() {
  const dist = join(ROOT, 'api/src/schema/dist/index.js');
  if (!existsSync(dist)) fail('the card schema is not built: run `npm run schema:build` in api/src');
  return createRequire(import.meta.url)(dist);
}

// ── Detectors: deterministic checks that find a defect category in a value. ──

const DETECTORS = {
  'reading-mismatch': {
    describe: 'readingSyllableMismatches (api/src/schema/index.ts): a Chinese reading token without one pinyin syllable per Han character',
    // A card or breakdown example: its own reading, with the language from the value or the request.
    test: (value, lang) => schema().readingSyllableMismatches(value?.lang ?? lang, value?.reading).length > 0,
  },
};

function requestLang(request) {
  return request?.language ?? request?.source?.snapshot?.lang;
}

// Generated values that carry a reading. Source snapshots and evidence repeat a phrase (or the client's input), so
// they are skipped: the defect belongs to the phrase where it was generated.
function* readingValues(value, pointer = '') {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) yield* readingValues(item, `${pointer}/${index}`);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  if (typeof value.text === 'string' && Array.isArray(value.reading)) yield { pointer, value };
  for (const [key, item] of Object.entries(value)) {
    if (['source', 'sources', 'snapshot', 'reading'].includes(key)) continue;
    yield* readingValues(item, `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
  }
}

function detect(request, response) {
  const lang = requestLang(request);
  const found = [];
  for (const { pointer, value } of readingValues(response)) {
    for (const [category, detector] of Object.entries(DETECTORS)) {
      if (detector.test(value, lang)) found.push({ category, location: 'response', pointer, received: value });
    }
  }
  return found;
}

function resolvePointer(document, pointer) {
  if (pointer === '') return document;
  if (!pointer.startsWith('/')) fail(`pointer ${pointer} must start with /`);
  let value = document;
  for (const raw of pointer.slice(1).split('/')) {
    const key = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) fail(`pointer ${pointer} does not resolve`);
    value = value[key];
  }
  return value;
}

// ── Captures ──

function readCapture(path) {
  const full = resolve(path);
  if (!existsSync(full)) fail(`no capture ${path}`);
  const name = basename(full);
  const match = name.match(CAPTURE);
  if (!match) fail(`${name} is not an api/tmp capture name`);
  if (statSync(full).isDirectory()) {
    // A failure folder: request.json and response.json ({status, body}).
    const response = readJson(join(full, 'response.json'));
    return { name, route: match[2], capturedAt: isoTime(match[1]), request: readJson(join(full, 'request.json')), status: response.status, body: response.body };
  }
  const capture = readJson(full);
  return { name, route: match[2], capturedAt: capture.timestamp ?? isoTime(match[1]), request: capture.request, status: capture.status, body: capture.body };
}

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const isoTime = (stamp) => stamp.replace(/T(\d{2})-(\d{2})-(\d{2})/, 'T$1:$2:$3');

function captureFiles(dir) {
  if (!existsSync(dir)) fail(`no directory ${rel(dir)}`);
  return readdirSync(dir).filter((name) => CAPTURE.test(name)).sort().map((name) => join(dir, name));
}

// ── Entries ──

function entries() {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR).filter((name) => name.endsWith('.json')).sort().map((name) => ({ path: join(DIR, name), entry: readJson(join(DIR, name)) }));
}

function promptHashes(endpoint) {
  return Object.fromEntries((PROMPTS[endpoint] ?? []).filter((path) => existsSync(join(ROOT, path))).map((path) => [
    path, createHash('sha256').update(readFileSync(join(ROOT, path))).digest('hex'),
  ]));
}

function validateEntry(entry, file) {
  const problems = [];
  const need = (ok, message) => { if (!ok) problems.push(`${file}: ${message}`); };
  need(entry.version === 1, 'version must be 1');
  need(typeof entry.id === 'string' && SLUG.test(entry.id) && file === `${entry.id}.json`, 'id must be kebab-case and match the file name');
  need(typeof entry.endpoint === 'string' && entry.endpoint.startsWith('/'), 'endpoint must be a route');
  for (const field of ['capture', 'capturedAt', 'recordedAt', 'summary', 'model']) need(typeof entry[field] === 'string' && entry[field].trim() !== '', `${field} must be a nonblank string`);
  need(entry.request !== null && typeof entry.request === 'object', 'request must be the captured request body');
  need(Array.isArray(entry.defects) && entry.defects.length > 0, 'defects must be a nonempty array');
  for (const [index, defect] of (entry.defects ?? []).entries()) {
    const at = `defects[${index}]`;
    need(typeof defect.category === 'string' && SLUG.test(defect.category), `${at}.category must be kebab-case`);
    need(['response', 'request'].includes(defect.location), `${at}.location must be response or request`);
    need(typeof defect.pointer === 'string' && (defect.pointer === '' || defect.pointer.startsWith('/')), `${at}.pointer must be a JSON pointer`);
    need(Object.hasOwn(defect, 'received'), `${at}.received is required`);
    need(typeof defect.note === 'string' && defect.note.trim() !== '', `${at}.note must explain the defect`);
    if (defect.location === 'request') {
      try {
        need(JSON.stringify(resolvePointer(entry.request, defect.pointer)) === JSON.stringify(defect.received), `${at}.received must equal the request value at its pointer`);
      } catch (error) {
        problems.push(`${file}: ${at}: ${error.message}`);
      }
    }
  }
  return problems;
}

function writeEntry(entry) {
  mkdirSync(DIR, { recursive: true });
  const path = join(DIR, `${entry.id}.json`);
  writeFileSync(path, `${JSON.stringify(entry, null, 2)}\n`);
  return path;
}

// ── Commands ──

function scan(args) {
  const dir = resolve(ROOT, args.dir ?? 'api/tmp');
  let found = 0;
  for (const path of captureFiles(dir)) {
    let capture;
    try { capture = readCapture(path); } catch { continue; }
    if (capture.status !== 200 || !capture.body) continue;
    const defects = detect(capture.request, capture.body);
    if (defects.length === 0) continue;
    found += 1;
    console.log(`${rel(path)}  /${capture.route}`);
    for (const defect of defects) {
      const shown = defect.received.reading.filter(([, annotation]) => annotation !== null).map(([base, annotation]) => `${base}[${annotation}]`).join('');
      console.log(`  ${defect.category}  ${defect.pointer}  ${defect.received.text}  ${shown}`);
    }
  }
  if (found === 0) console.log(`No detected defects in ${rel(dir)}.`);
}

function add(args) {
  if (!args.capture) fail('--capture is required');
  if (!args.id || !SLUG.test(args.id)) fail('--id must be lowercase kebab-case');
  const capture = readCapture(args.capture);
  if (!capture.body) fail(`${capture.name} has no response body`);
  const endpoint = `/${capture.route}`;
  const path = join(DIR, `${args.id}.json`);
  const existing = existsSync(path) ? readJson(path) : null;
  if (existing && existing.capture !== capture.name) fail(`${args.id} records ${existing.capture}, not ${capture.name}`);
  const entry = existing ?? {
    version: 1,
    id: args.id,
    endpoint,
    capture: capture.name,
    capturedAt: capture.capturedAt,
    recordedAt: localDate(),
    model: capture.body.usage?.model ?? 'unknown',
    reportedBy: args['reported-by'] ?? 'not recorded',
    summary: '',
    prompts: promptHashes(endpoint),
    request: capture.request,
    defects: [],
  };
  if (args.summary) entry.summary = args.summary.trim();
  if (!entry.summary) fail('--summary is required for a new entry');
  const added = [];
  if (args.detected) {
    for (const defect of detect(capture.request, capture.body)) {
      const detector = DETECTORS[defect.category];
      added.push({ ...defect, detector: detector.describe.split(' ')[0], note: `Found by ${detector.describe}.` });
    }
  }
  if (args.pointer !== undefined) {
    if (!args.category || !SLUG.test(args.category)) fail('--category must be kebab-case');
    if (!args.note) fail('--note is required with --pointer');
    const location = args.location ?? 'response';
    if (!['response', 'request'].includes(location)) fail('--location must be response or request');
    const received = resolvePointer(location === 'request' ? capture.request : capture.body, args.pointer);
    let expected;
    if (args.expected !== undefined) {
      try { expected = JSON.parse(args.expected); } catch { fail('--expected must be JSON'); }
    }
    added.push({ category: args.category, location, pointer: args.pointer, received, ...(expected === undefined ? {} : { expected }), note: args.note.trim() });
  }
  const known = new Set(entry.defects.map((defect) => `${defect.location} ${defect.pointer} ${defect.category}`));
  const fresh = added.filter((defect) => !known.has(`${defect.location} ${defect.pointer} ${defect.category}`));
  if (fresh.length === 0 && existing) fail('nothing new to add: give --detected or --pointer');
  entry.defects.push(...fresh);
  const problems = validateEntry(entry, `${entry.id}.json`);
  if (problems.length) fail(problems.join('\n'));
  console.log(`${existing ? 'Updated' : 'Wrote'} ${rel(writeEntry(entry))}: ${fresh.length} defect${fresh.length === 1 ? '' : 's'} added, ${entry.defects.length} in total.`);
}

function check() {
  const all = entries();
  const problems = all.flatMap(({ path, entry }) => validateEntry(entry, basename(path)));
  const tally = {};
  for (const { entry } of all) {
    const lang = requestLang(entry.request);
    for (const defect of entry.defects ?? []) {
      const row = (tally[defect.category] ??= { total: 0, caught: 0, missed: [] });
      row.total += 1;
      const detector = DETECTORS[defect.category];
      if (!detector) continue;
      if (detector.test(defect.received, lang)) row.caught += 1;
      else row.missed.push(`${entry.id} ${defect.pointer}`);
    }
  }
  console.log(`${all.length} entr${all.length === 1 ? 'y' : 'ies'} in ${rel(DIR)}`);
  for (const [category, row] of Object.entries(tally).sort()) {
    const coverage = DETECTORS[category] ? `${row.caught}/${row.total} caught by ${DETECTORS[category].describe.split(' ')[0]}` : `${row.total}, no detector`;
    console.log(`  ${category}: ${coverage}`);
    for (const miss of row.missed) console.log(`    missed: ${miss}`);
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
  }
}

function list() {
  for (const { entry } of entries()) {
    const categories = [...new Set(entry.defects.map((defect) => defect.category))].join(', ');
    console.log(`${entry.id}  ${entry.endpoint}  ${entry.model}  ${entry.defects.length} defects (${categories})\n  ${entry.summary}`);
  }
}

try {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: 'string' }, capture: { type: 'string' }, id: { type: 'string' }, summary: { type: 'string' },
      'reported-by': { type: 'string' }, detected: { type: 'boolean' }, location: { type: 'string' },
      pointer: { type: 'string' }, category: { type: 'string' }, note: { type: 'string' }, expected: { type: 'string' },
    },
  });
  if (command === 'scan') scan(values);
  else if (command === 'add') add(values);
  else if (command === 'check') check();
  else if (command === 'list') list();
  else fail('usage: node scripts/defects.mjs scan|add|check|list (see the header comment)');
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  process.exit(2);
}
