'use strict';

// Keeps the memory probe (api/scripts/memory-probe.js) measuring what it claims: its image request is
// valid for the route, and its valid stub sheet runs the whole image pipeline at the pixel bound.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { parseRouteInput } = require('../protection/policy');
const { BODY_LIMITS } = require('../protection/body');
const { performPhrasebookImage } = require('../phrasebook-image');
const { SHEET_WIDTH, SHEET_HEIGHT, sheetPng, sheetReply, imageRequest, bodyOfSize } = require('../../scripts/memory-probe-stubs');
const { parseArgs, scenarios } = require('../../scripts/memory-probe');

test('the probe sends a valid /phrasebook-image request', () => {
  assert.equal(parseRouteInput('/phrasebook-image', imageRequest()).error, undefined);
});

test('the probe body at the limit is exactly the route limit and valid JSON', () => {
  const limit = BODY_LIMITS['/phrase-breakdown'];
  const body = bodyOfSize(limit);
  assert.equal(Buffer.byteLength(body), limit);
  assert.equal(typeof JSON.parse(body).seed, 'string');
});

test('the valid stub sheet is at the pixel bound and runs the whole image pipeline', async t => {
  const original = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test-only';
  t.after(() => { if (original === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = original; });
  const png = await sheetPng('valid');
  const { width, height } = await sharp(png).metadata();
  assert.deepEqual([width, height], [SHEET_WIDTH, SHEET_HEIGHT]);
  assert.ok(width * height <= 4_000_000);
  const reply = sheetReply(png);
  const result = await performPhrasebookImage(imageRequest(), { fetchImpl: async () => new Response(reply, { status: 200 }) });
  assert.equal(result.artwork.layout.stamps.length, 8);
});

test('probe options and scenarios', () => {
  assert.deepEqual(parseArgs([]), { memory: '512m', cpus: '1', stubs: ['valid', 'noisy'], quick: false, keepImage: false });
  assert.deepEqual(parseArgs(['--memory', '1g', '--stubs', 'valid', '--quick']).stubs, ['valid']);
  assert.throws(() => parseArgs(['--memory', 'lots']), /Docker size/);
  assert.throws(() => parseArgs(['--stubs', 'flux']), /valid, noisy/);
  assert.throws(() => parseArgs(['--bogus']), /Unknown option/);
  const full = scenarios({ quick: false });
  assert.ok(full.some(s => s.kind === 'mixed' && s.count === 4 && s.held === 1000));
  assert.equal(full.filter(s => s.kind === 'image' && s.count === 4).length, 6);
  assert.ok(scenarios({ quick: true }).every(s => s.kind === 'mixed' || s.count <= 250));
});
