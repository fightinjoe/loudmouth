'use strict';

// Runs inside the memory probe's container (`api/config/memory-probe.Dockerfile`); started by
// `memory-probe.js`, not by hand. The real server and router with three stand-ins: identity always
// passes; the ledger refuses every route with 429 except /phrasebook-image, which it admits; and the
// image provider returns the stub sheet chosen by STUB (`valid` or `noisy`). Port 8080 serves the API;
// port 8081 reports memory: GET /reset clears the peaks, GET / returns them.
const http = require('node:http');
const { createServer } = require('../src/server');
const { createTranslate } = require('../src/index');
const { sheetPng, sheetReply } = require('./memory-probe-stubs');

process.env.OPENROUTER_API_KEY = 'memory-probe-not-a-key';

function refused() {
  return Object.assign(new Error('Probe quota'), { status: 429, code: 'CALLER_QUOTA', retryAfterSeconds: 60 });
}

async function main() {
  const stub = process.env.STUB || 'valid';
  const png = await sheetPng(stub);
  const reply = sheetReply(png);
  const translate = createTranslate({
    config: { origins: ['https://probe.invalid'], projectId: 'demo-memory-probe' },
    verifyIdentity: async () => ({ uid: 'probe', platform: 'web' }),
    buildWorkPlan: () => ({ weight: 8, reserveMicros: 1, maxAttempts: 1, deadlineMs: 120000, image: true, imageBoundMicros: 1 }),
    fetchImpl: async () => new Response(reply, { status: 200, headers: { 'content-type': 'application/json' } }),
    ledger: {
      reserve: async ({ path }) => {
        if (path !== '/phrasebook-image') throw refused();
        return { reservationId: 'probe', createdAt: Date.now() };
      },
      settle: async () => {},
    },
  });

  const keys = ['rss', 'heapUsed', 'external'];
  let peak;
  let inflight = 0;
  let peakInflight = 0;
  const sample = () => {
    const now = process.memoryUsage();
    for (const key of keys) peak[key] = Math.max(peak[key], now[key]);
  };
  const reset = () => { global.gc?.(); peak = Object.fromEntries(keys.map(key => [key, 0])); peakInflight = inflight; sample(); };
  reset();
  setInterval(sample, 10).unref();

  createServer((req, res) => {
    inflight++;
    peakInflight = Math.max(peakInflight, inflight);
    res.once('close', () => { inflight--; });
    return translate(req, res);
  }).listen(8080);
  http.createServer((req, res) => {
    if (req.url === '/reset') reset();
    sample();
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ stub, pngBytes: png.length, node: process.version, now: process.memoryUsage(), peak, peakInflight }));
  }).listen(8081);
  global.gc?.();
  console.log(`memory probe ready: ${stub} sheet, ${png.length} bytes, Node ${process.version}`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
