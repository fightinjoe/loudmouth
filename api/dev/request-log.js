'use strict';

// Local development only: the request view of `npm run dev` (api/src/dev.js). It receives every log event with its
// detail (`setDevelopmentSink` in api/src/log.js), appends the events to api/tmp/api.log, saves each POST's request and
// response under api/tmp/ and prints one readable block per request. This file is outside api/src on purpose, like
// local-protection.js: no deployed artifact contains code that handles provider replies or learner text this way.
const fs = require('node:fs');
const path = require('node:path');

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
// Captures and request folders start with their UTC time. Nothing else in api/tmp (release state, acceptance
// results, scratch files) matches, so pruning never touches it.
const CAPTURE_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-/;
const LOG_FILE = 'api.log';
const VALUE_LENGTH = 40;
const MESSAGE_LENGTH = 200;
const FINISHED_LIMIT = 200;
const COLORS = { red: 31, green: 32, yellow: 33, dim: 2 };

/** Removes captures older than seven days and api.log events older than seven days. */
function pruneCaptures(directory, now = Date.now()) {
  let names;
  try {
    names = fs.readdirSync(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const name of names) {
    const file = path.join(directory, name);
    if (CAPTURE_NAME.test(name) && now - fs.statSync(file).mtimeMs > RETENTION_MS) {
      fs.rmSync(file, { recursive: true, force: true });
    }
  }
  const logFile = path.join(directory, LOG_FILE);
  if (!names.includes(LOG_FILE)) return;
  const kept = fs.readFileSync(logFile, 'utf8').split('\n').filter((line) => {
    try {
      return now - Date.parse(JSON.parse(line).time) <= RETENTION_MS;
    } catch {
      return false;
    }
  });
  fs.writeFileSync(logFile, kept.length ? `${kept.join('\n')}\n` : '', { mode: 0o600 });
}

const clock = ms => new Date(ms).toTimeString().slice(0, 8);
const firstLine = text => String(text).split('\n')[0];
const shorten = (text, length) => {
  const characters = Array.from(text);
  return characters.length > length ? `${characters.slice(0, length - 1).join('')}…` : text;
};

function formatValue(value) {
  if (typeof value === 'string') return JSON.stringify(shorten(value, VALUE_LENGTH));
  if (Array.isArray(value)) return `[${value.length}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).length}}`;
  return String(value);
}

/** `key=value` pairs of an object's top-level fields: strings shortened, arrays and objects as their sizes. */
function formatValues(object, skip = []) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) return '';
  return Object.entries(object).filter(([key]) => !skip.includes(key))
    .map(([key, value]) => `${key}=${formatValue(value)}`).join(' ');
}

/** Where an event happened: its route or name, topic, attempt and call outcome. */
function where(event) {
  return [
    event.route ?? event.event,
    event.topicIndex === undefined ? null : `topic ${event.topicIndex}`,
    event.attempt === undefined ? null : `attempt ${event.attempt}`,
    event.event === 'llm_call' ? `(${event.outcome})` : null,
    event.event === 'admission_outcome' ? `admission ${event.code}` : null,
  ].filter(Boolean).join(' ');
}

const errorName = error => (error instanceof Error ? error.name : typeof error);
const errorMessage = error => (error instanceof Error ? error.message : String(error));

/** One line per error: name and first message line, then each cause; plus the top stack frame of a crash. */
function describe(detail, withFrame) {
  const { error, event } = detail;
  if (error === undefined) {
    return `${event.errorKind ?? event.event}${event.sections ? ` (${event.sections.join(', ')})` : ''}`;
  }
  const parts = [];
  for (let current = error, depth = 0; current !== undefined && depth < 5; current = current?.cause, depth++) {
    parts.push(`${errorName(current)}: ${shorten(firstLine(errorMessage(current)), MESSAGE_LENGTH)}`);
  }
  const frame = withFrame && error instanceof Error ? (error.stack || '').split('\n').find(line => /^\s+at /.test(line)) : undefined;
  return `${parts.join(' ← ')}${frame ? `\n      ${frame.trim()}` : ''}`;
}

function errorText(error, depth = 0) {
  if (!(error instanceof Error)) return String(error);
  const text = error.stack || `${error.name}: ${error.message}`;
  return error.cause !== undefined && depth < 5 ? `${text}\nCaused by: ${errorText(error.cause, depth + 1)}` : text;
}

const slug = text => text.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'root';

function createRequestLog({
  directory,
  raw = false,
  color = false,
  out = text => process.stdout.write(text),
  now = () => Date.now(),
}) {
  const repositoryRoot = path.resolve(directory, '..', '..');
  const pending = new Map(); // requestId -> { events, details }, until the response closes
  const finished = new Set();
  let lastCaptureTime = 0;
  const paint = (name, text) => (color ? `\x1b[${COLORS[name]}m${text}\x1b[0m` : text);
  const display = file => path.relative(repositoryRoot, file) || file;

  function save(file, text) {
    fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
  }

  /** The `setDevelopmentSink` callback: every event, with the content it may not carry. */
  function sink(event, detail) {
    const record = { time: new Date(now()).toISOString(), ...event };
    const line = JSON.stringify(record);
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.appendFileSync(path.join(directory, LOG_FILE), `${line}\n`, { mode: 0o600 });
    } catch (error) {
      process.stderr.write(`Unable to append to ${display(path.join(directory, LOG_FILE))}: ${error.message}\n`);
    }
    if (raw) out(`${line}\n`);
    const id = event.requestId;
    if (id !== undefined && !finished.has(id)) {
      let entry = pending.get(id);
      if (!entry) pending.set(id, entry = { events: [], details: [] });
      entry.events.push(record);
      if (detail && (detail.error !== undefined || typeof detail.raw === 'string')) {
        entry.details.push({ event: record, error: detail.error, raw: detail.raw });
      }
    } else if (!raw && event.severity !== 'INFO') {
      // Outside a request (a crash in the server) or after its response: print it on its own.
      const error = detail?.error;
      const text = `${clock(now())} ${event.severity} ${event.event}${error === undefined ? '' : `: ${describe({ event: record, error }, true)}`}`;
      out(`${paint(event.severity === 'ERROR' ? 'red' : 'yellow', text)}\n`);
    }
  }

  function remember(id) {
    finished.add(id);
    if (finished.size > FINISHED_LIMIT) finished.delete(finished.values().next().value);
  }

  function render({ req, status, response, entry, startedAt, finishedAt, folder }) {
    const failed = status === null || status >= 400;
    const usage = entry.events.filter(event => event.event === 'usage');
    const cost = usage.reduce((sum, event) => sum + (Number.isFinite(event.costUsd) ? event.costUsd : 0), 0);
    const llm = usage.find(event => event.llm)?.llm;
    const header = [
      `${clock(startedAt)} ${failed ? paint('red', '✗') : paint('green', '✓')} ${req.path} ${status ?? 'closed'}`,
      `${((finishedAt - startedAt) / 1000).toFixed(1)}s`,
      ...(usage.length ? [`$${cost.toFixed(4)}`] : []),
      ...(llm ? [paint('dim', llm)] : []),
    ].join(' · ');
    const lines = [header];
    const inputs = formatValues(req.body, ['schemaVersion']);
    if (inputs) lines.push(`  ${inputs}`);
    if (failed) {
      const body = response.body && typeof response.body === 'object' ? response.body : {};
      const headline = status === null ? 'No response: the client disconnected.' : `${body.error ?? 'No error message'}${body.code ? ` (${body.code})` : ''}`;
      lines.push(`  ${paint('red', headline)}`);
    } else {
      const shown = response.body && typeof response.body === 'object' ? response.body : {};
      const extras = entry.events.filter(event => event.event.endsWith('_ok')).flatMap(event => Object.entries(event)
        .filter(([key, value]) => Number.isFinite(value) && !['failureLevel', 'seedLength'].includes(key) && !(key in shown))
        .map(([key, value]) => `${key}=${value}`));
      const result = [formatValues(shown, ['schemaVersion', 'usage']), ...extras].filter(Boolean).join(' ');
      if (result) lines.push(`  → ${result}`);
    }
    // Events with detail get their own line below; the rest are counted.
    const detailed = new Set(entry.details.map(detail => detail.event));
    const counts = new Map();
    for (const event of entry.events) {
      if (event.severity === 'INFO' || detailed.has(event)) continue;
      const label = event.event === 'phrasebook_flag' ? event.code : event.event;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    if (counts.size) lines.push(`  ${paint('yellow', `⚠ ${[...counts].map(([label, count]) => `${label}×${count}`).join(' · ')}`)}`);
    const located = entry.details.filter(detail => detail.event.event !== 'request_failed');
    for (const detail of located.length ? located : entry.details) {
      const crash = status === 500 || detail.event.event === 'unhandled_error';
      lines.push(`  ${paint(failed ? 'red' : 'yellow', `${where(detail.event)}: ${describe(detail, crash)}`)}`);
    }
    if (folder) lines.push(`  details: ${display(folder)}/`);
    return lines;
  }

  function nextCaptureTime() {
    // Distinct names even when two responses finish in the same millisecond.
    lastCaptureTime = Math.max(now(), lastCaptureTime + 1);
    return lastCaptureTime;
  }

  function finish(req, res, response, startedAt) {
    const finishedAt = now();
    const id = res.getHeader('X-Request-Id');
    const entry = pending.get(id) ?? { events: [], details: [] };
    pending.delete(id);
    if (id !== undefined) remember(id);
    const status = res.writableFinished ? res.statusCode : null;
    const failed = status === null || status >= 400;
    const captureTime = nextCaptureTime();
    const name = `${new Date(captureTime).toISOString().replace(/:/g, '-')}-${slug(req.path || '/')}`;
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    let folder;
    if (failed || entry.details.length) {
      folder = path.join(directory, `${name}-${String(id ?? 'unknown').slice(0, 8)}`);
      fs.mkdirSync(folder, { mode: 0o700 });
      save(path.join(folder, 'request.json'), `${JSON.stringify(req.body ?? null, null, 2)}\n`);
      save(path.join(folder, 'response.json'), `${JSON.stringify({ status, body: response.body }, null, 2)}\n`);
      save(path.join(folder, 'events.jsonl'), entry.events.map(event => `${JSON.stringify(event)}\n`).join(''));
      const errors = [];
      entry.details.forEach((detail, index) => {
        let replyFile;
        if (typeof detail.raw === 'string') {
          let text = detail.raw;
          let extension = 'txt';
          try {
            text = `${JSON.stringify(JSON.parse(detail.raw), null, 2)}\n`;
            extension = 'json';
          } catch { /* Not JSON: keep the reply exactly as received. */ }
          replyFile = `reply-${index + 1}-${slug(where(detail.event))}.${extension}`;
          save(path.join(folder, replyFile), text);
        }
        errors.push([
          `## ${index + 1}. ${detail.event.event}: ${where(detail.event)}`,
          ...(replyFile ? [`Reply: ${replyFile}`] : []),
          detail.error === undefined ? describe(detail, false) : errorText(detail.error),
        ].join('\n'));
      });
      const summary = render({ req, status, response, entry, startedAt, finishedAt, folder: null });
      save(path.join(folder, 'summary.txt'), [
        `Request ${id ?? 'without an ID'}`,
        ...summary,
        '',
        'Files: request.json (request body), response.json, events.jsonl (this request\'s log events), reply-* (provider replies).',
        ...(errors.length ? ['', ...errors] : []),
        '',
      ].join('\n').replace(/\x1b\[\d+m/g, ''));
    } else {
      save(path.join(directory, `${name}.json`), `${JSON.stringify({
        timestamp: new Date(finishedAt).toISOString(),
        requestId: id,
        method: req.method,
        path: req.path || '/',
        status,
        durationMs: finishedAt - startedAt,
        request: req.body,
        body: response.body,
      }, null, 2)}\n`);
    }
    if (!raw) out(`${render({ req, status, response, entry, startedAt, finishedAt, folder }).join('\n')}\n`);
  }

  /** Wraps the router: records each POST's response body and reports the request when its response closes. */
  function wrap(handler) {
    return (req, res) => {
      if (req.method !== 'POST') return handler(req, res);
      const startedAt = now();
      const response = {};
      for (const method of ['json', 'send']) {
        const original = res[method];
        res[method] = function capture(body) {
          if (!('body' in response)) response.body = body;
          return original.call(this, body);
        };
      }
      if (!raw) out(`${paint('dim', `${clock(startedAt)} → ${req.path}`)}\n`);
      res.once('close', () => {
        try {
          finish(req, res, response, startedAt);
        } catch (error) {
          process.stderr.write(`Unable to record the API request: ${error.message}\n`);
        }
      });
      return handler(req, res);
    };
  }

  return { sink, wrap };
}

module.exports = { createRequestLog, pruneCaptures };
