'use strict';

// The development request view (api/dev/request-log.js): what a failed request leaves behind, and what pruning keeps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const log = require('../log');
const { createServer } = require('../server');
const { createRequestLog, pruneCaptures } = require('../../dev/request-log');

const DAY = 24 * 60 * 60 * 1000;

function tempDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'request-log-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

async function post(server, body) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/phrasebook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await response.text();
    // The report is written when the response closes, just after the client has it.
    await new Promise(resolve => setTimeout(resolve, 50));
    return response;
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function serve(t, directory, handler) {
  const lines = [];
  const requestLog = createRequestLog({ directory, out: text => lines.push(text) });
  log.setDevelopmentSink(requestLog.sink);
  t.after(() => log.setDevelopmentSink(null));
  const server = createServer(requestLog.wrap((req, res) => {
    res.setHeader('X-Request-Id', 'a4c399dc-f87c-44c5-a7f3-590a299dd547');
    return log.withRequest({ requestId: 'a4c399dc-f87c-44c5-a7f3-590a299dd547' }, async () => {
      let body = '';
      for await (const chunk of req) body += chunk;
      req.body = JSON.parse(body);
      return handler(req, res);
    });
  }));
  return { server, output: () => lines.join('') };
}

test('a failed request leaves a folder with its request, the rejected reply and the error, and says where', async (t) => {
  const directory = tempDirectory(t);
  const reply = '{"phrases":["s0|Hola"],"words":[]}';
  const { server, output } = serve(t, directory, (req, res) => {
    const error = new Error('likelyExchanges[0].lines[2] has no usable translation');
    log.error({ event: 'validation_error', route: 'phrasebook:translate', topicIndex: 0, attempt: 1, errorKind: 'schema' }, { raw: reply, error });
    log.error({ event: 'request_failed', route: 'phrasebook', status: 502 }, { error: new Error('Invalid response from LLM', { cause: error }) });
    log.info({ event: 'usage', route: 'phrasebook:failed', costUsd: 0.0497 });
    return res.status(502).json({ error: 'Invalid response from LLM' });
  });
  const seed = 'vegan food in Tokyo where nobody speaks English and I have allergies';
  const response = await post(server, { seed, language: 'ja', checklist: ['a', 'b'] });
  assert.equal(response.status, 502);

  const [folder] = fs.readdirSync(directory).filter(name => name.endsWith('-phrasebook-a4c399dc'));
  assert.ok(folder, 'the failure has a folder named by time, route and request ID');
  const files = fs.readdirSync(path.join(directory, folder)).sort();
  assert.deepEqual(files, ['events.jsonl', 'reply-1-phrasebook-translate-topic-0-attempt-1.json', 'request.json', 'response.json', 'summary.txt']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, folder, 'request.json'), 'utf8')).seed, seed);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, folder, 'reply-1-phrasebook-translate-topic-0-attempt-1.json'), 'utf8')), JSON.parse(reply));
  const summary = fs.readFileSync(path.join(directory, folder, 'summary.txt'), 'utf8');
  assert.match(summary, /Error: likelyExchanges\[0\]\.lines\[2\] has no usable translation\n\s+at /, 'the summary keeps the full stack');

  const printed = output();
  assert.match(printed, /✗ \/phrasebook 502 · [\d.]+s · \$0\.0497/);
  assert.match(printed, /seed="vegan food in Tokyo where nobody speaks…" language="ja" checklist=\[2\]/);
  assert.match(printed, /phrasebook:translate topic 0 attempt 1: Error: likelyExchanges\[0\]\.lines\[2\] has no usable translation/);
  assert.doesNotMatch(printed, /request_failed|Invalid response from LLM ←/, 'the located cause replaces the generic failure');
  assert.ok(printed.includes(`details: ${path.relative(path.resolve(directory, '..', '..'), path.join(directory, folder))}/`));
  const logged = fs.readFileSync(path.join(directory, 'api.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(logged.map(event => event.event), ['validation_error', 'request_failed', 'usage']);
  assert.equal(JSON.stringify(logged).includes('Hola'), false, 'api.log holds the content-free events only');
});

test('a clean success is one capture file with its request and response', async (t) => {
  const directory = tempDirectory(t);
  const { server, output } = serve(t, directory, (req, res) => {
    log.info({ event: 'phrasebook_ok', groups: 6, cards: 235, seedLength: 21, failureLevel: 0 });
    return res.status(200).json({ schemaVersion: 4, title: 'Tokyo', groups: [1, 2, 3, 4, 5, 6] });
  });
  await post(server, { seed: 'Tokyo' });
  const files = fs.readdirSync(directory).filter(name => name !== 'api.log');
  assert.equal(files.length, 1);
  assert.match(files[0], /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-phrasebook\.json$/);
  const capture = JSON.parse(fs.readFileSync(path.join(directory, files[0]), 'utf8'));
  assert.deepEqual([capture.requestId, capture.status, capture.request, capture.body.title], ['a4c399dc-f87c-44c5-a7f3-590a299dd547', 200, { seed: 'Tokyo' }, 'Tokyo']);
  assert.match(output(), /✓ \/phrasebook 200 .*\n {2}seed="Tokyo"\n {2}→ title="Tokyo" groups=\[6\] cards=235\n/);
});

test('pruning removes week-old captures and api.log events, and nothing else in api/tmp', (t) => {
  const directory = tempDirectory(t);
  const now = Date.now();
  const age = (file, days) => { const time = new Date(now - days * DAY); fs.utimesSync(file, time, time); };
  const make = (name, days, folder = false) => {
    const file = path.join(directory, name);
    if (folder) fs.mkdirSync(file); else fs.writeFileSync(file, '{}');
    age(file, days);
  };
  make('2026-11-01T10-00-00.000Z-context.json', 8);
  make('2026-11-01T10-00-01.000Z-phrasebook-a4c399dc', 8, true);
  make('2026-12-08T10-00-00.000Z-context.json', 1);
  make('releases', 30, true);
  make('acceptance', 30, true);
  make('probe.js', 30);
  fs.writeFileSync(path.join(directory, 'api.log'), [
    { time: new Date(now - 8 * DAY).toISOString(), event: 'usage' },
    { time: new Date(now - DAY).toISOString(), event: 'usage' },
  ].map(event => JSON.stringify(event)).join('\n') + '\n');

  pruneCaptures(directory, now);

  assert.deepEqual(fs.readdirSync(directory).sort(), ['2026-12-08T10-00-00.000Z-context.json', 'acceptance', 'api.log', 'probe.js', 'releases']);
  const kept = fs.readFileSync(path.join(directory, 'api.log'), 'utf8').trim().split('\n');
  assert.equal(kept.length, 1);
  assert.equal(JSON.parse(kept[0]).time, new Date(now - DAY).toISOString());
});
