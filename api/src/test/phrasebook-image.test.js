'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const sharp = require('sharp');
const { performPhrasebookImage, handlePhrasebookImage, parsePhrasebookImageRequest } = require('../phrasebook-image');
const { signArtworkToken, verifyArtworkToken } = require('../phrasebook-image/token');
const { validatePhrasebookImageResponse } = require('../schema');

const stamps = [
  { subject: 'a surfboard', size: 'large' },
  { subject: 'a scarlet macaw', size: 'large', accent: "the macaw's feathers" },
  { subject: 'a curling wave', size: 'medium' },
  { subject: 'a coconut', size: 'small' },
  { subject: 'a sloth on a branch', size: 'large' },
  { subject: 'a sea turtle', size: 'medium' },
  { subject: 'a hibiscus flower', size: 'medium', accent: 'the petals' },
  { subject: 'a gecko', size: 'small' },
];
const request = { stamps };
const originalKey = process.env.OPENROUTER_API_KEY;

// Two rows of four black prints on white, centred in 240 × 270 cells. The second print has a red part.
const SHAPES = [
  [{ rect: [120, 170] }, { rect: [150, 150], red: 40 }, { circle: 60 }, { rect: [80, 90] }],
  [{ circle: 75 }, { rect: [160, 110] }, { rect: [110, 140] }, { circle: 45 }],
];
function sheetSvg(rows, { speck = true } = {}) {
  const shapes = rows.flatMap((row, r) => row.map((shape, c) => {
    const [x, y] = [120 + c * 240, 135 + r * 270];
    const ink = shape.circle ? `<circle cx="${x}" cy="${y}" r="${shape.circle}"/>`
      : `<rect x="${x - shape.rect[0] / 2}" y="${y - shape.rect[1] / 2}" width="${shape.rect[0]}" height="${shape.rect[1]}"/>`;
    return ink + (shape.red ? `<circle cx="${x}" cy="${y}" r="${shape.red}" fill="#ff0000"/>` : '');
  }));
  // A stray speck in the gap between the rows.
  if (speck) shapes.push('<rect x="478" y="268" width="4" height="4"/>');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="#fff"/><g fill="#000">${shapes.join('')}</g></svg>`);
}

let sheet;
let jpegSheet;
let sevenStamps;
let oneRow;
let blank;
before(async () => {
  process.env.OPENROUTER_API_KEY = 'test-openrouter-private';
  sheet = await sharp(sheetSvg(SHAPES)).png().toBuffer();
  jpegSheet = await sharp(sheetSvg(SHAPES)).jpeg({ quality: 90 }).toBuffer();
  sevenStamps = await sharp(sheetSvg([SHAPES[0], SHAPES[1].slice(0, 3)])).png().toBuffer();
  oneRow = await sharp(sheetSvg([SHAPES[0]])).png().toBuffer();
  blank = await sharp(sheetSvg([], { speck: false })).png().toBuffer();
});
after(() => {
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalKey;
});

const dataUrl = (bytes, type = 'png') => `data:image/${type};base64,${bytes.toString('base64')}`;
const reply = (url, usage = { cost: 0.0337 }) => ({ choices: [{ message: { role: 'assistant', content: '', images: [{ type: 'image_url', image_url: { url } }] } }], usage });

function transport(url = dataUrl(sheet), usage) {
  const calls = [];
  const fetchImpl = async (target, options) => {
    calls.push({ url: target, ...options, body: JSON.parse(options.body) });
    return Response.json(reply(url, usage));
  };
  return { calls, fetchImpl };
}

function response() {
  return Object.assign(new EventEmitter(), {
    writableEnded: false,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; this.writableEnded = true; return this; },
  });
}

async function alpha(spriteUrl) {
  const { data, info } = await sharp(Buffer.from(spriteUrl.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true });
  return { data, info, at: (x, y) => data[(y * info.width + x) * info.channels + info.channels - 1] };
}
function maxIn(sprite, slot, stamp) {
  let max = 0;
  for (let y = slot.y; y < slot.y + stamp.height; y++) for (let x = slot.x; x < slot.x + stamp.width; x++) max = Math.max(max, sprite.at(x, y));
  return max;
}

test('accepts exactly eight planned stamps and nothing else', () => {
  assert.deepEqual(parsePhrasebookImageRequest(request), request);
  for (const body of [null, [], {}, { prompt: 'Watercolor dancing shoes', output_format: 'png' },
    { stamps: stamps.slice(0, 7) }, { stamps: [...stamps, stamps[0]] }, { ...request, model: 'other' },
    { stamps: stamps.map((stamp, i) => (i === 0 ? { ...stamp, subject: ' padded ' } : stamp)) },
    { stamps: stamps.map(stamp => ({ ...stamp, accent: 'everything' })) },
    { stamps: stamps.map((stamp, i) => (i === 0 ? { ...stamp, size: 'huge' } : stamp)) },
    { stamps: stamps.map((stamp, i) => (i === 0 ? { ...stamp, url: 'https://evil.example' } : stamp)) }]) {
    assert.throws(() => parsePhrasebookImageRequest(body), { status: 400 });
  }
});

test('asks the pinned image model for one 16:9 sheet drawn from the planned stamps', async () => {
  const fake = transport();
  await performPhrasebookImage(request, fake);
  assert.equal(fake.calls.length, 1);
  const [{ url, body, redirect }] = fake.calls;
  assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(redirect, 'error');
  assert.equal(body.model, 'google/gemini-3.1-flash-lite-image');
  assert.deepEqual(body.modalities, ['image', 'text']);
  assert.deepEqual(body.image_config, { aspect_ratio: '16:9' });
  assert.equal(body.max_tokens, 2048);
  assert.deepEqual(body.reasoning, { effort: 'minimal' });
  assert.deepEqual(body.provider, { only: ['google-vertex/global'], allow_fallbacks: false, data_collection: 'deny', max_price: { prompt: 0.25, completion: 1.5 } });
  const prompt = body.messages[0].content;
  assert.match(prompt, /1\. large: a surfboard\n/);
  assert.match(prompt, /2\. large: a scarlet macaw \(ACCENT: the macaw's feathers\)/);
  assert.match(prompt, /Bottom row, left to right:\n5\. large: a sloth on a branch/);
});

test('artwork HMAC tokens verify matching stamps and reject tampering or expiry', () => {
  const now = Date.UTC(2026, 11, 10, 12, 0, 0);
  const token = signArtworkToken(stamps, { now });
  assert.equal(verifyArtworkToken(token, stamps, { now: now + 60_000 }), true);
  assert.equal(verifyArtworkToken(token, stamps, { now: now + 16 * 60_000 }), false);
  const tampered = stamps.map((s, i) => (i === 0 ? { ...s, subject: 'a different stamp' } : s));
  assert.equal(verifyArtworkToken(token, tampered, { now: now + 1000 }), false);
  assert.equal(verifyArtworkToken('invalid', stamps, { now }), false);
});

test('cuts the sheet into a sprite of eight stamps with a valid, seeded layout', async () => {
  const result = validatePhrasebookImageResponse(await performPhrasebookImage(request, transport()));
  const { sprite, layout } = result.artwork;
  assert.equal(layout.emblem, 0);
  assert.equal(layout.stamps.length, 8);
  assert.equal(layout.tile.kind, 'diagonal');
  assert.equal(layout.tile.angle, 16);
  assert.ok(layout.tile.width > 0 && layout.tile.height > 0);
  assert.deepEqual(layout.tile.placements.map(p => p.stamp), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const placement of layout.tile.placements) {
    assert.ok(placement.x >= 0 && placement.x <= layout.tile.width);
    assert.ok(placement.y >= 0 && placement.y <= layout.tile.height);
    const visualTilt = placement.rotation + layout.stamps[placement.stamp].rotation + layout.tile.angle;
    assert.ok(Math.abs(visualTilt) <= 20.05, `visual tilt ${visualTilt} exceeds ±20°`);
  }
  // Only the print with red ink has an accent mask; the stray speck is not a stamp.
  assert.deepEqual(layout.stamps.map(stamp => stamp.accent !== null), [false, true, false, false, false, false, false, false]);
  for (const stamp of layout.stamps) {
    assert.ok(Math.abs(stamp.rotation) <= 8, String(stamp.rotation));
    assert.ok(Math.abs(stamp.tint.hue) <= 18 && Math.abs(stamp.tint.lightness) <= 0.05, JSON.stringify(stamp.tint));
  }
  // Larger prints cut into larger stamps: the 120 × 170 rectangle is taller than the 80 × 90 one.
  assert.ok(layout.stamps[0].height > layout.stamps[3].height + 60);

  const pixels = await alpha(sprite.dataUrl);
  assert.equal(pixels.info.width, sprite.width);
  assert.equal(pixels.info.height, sprite.height);
  // Alpha is the ink; the colour channels are empty.
  for (let p = 0; p < pixels.info.width * pixels.info.height; p += 97) assert.equal(pixels.data[p * pixels.info.channels], 0);
  for (const stamp of layout.stamps) assert.ok(maxIn(pixels, stamp.base, stamp) > 200);
  const macaw = layout.stamps[1];
  assert.ok(maxIn(pixels, macaw.accent, macaw) > 200);

  assert.deepEqual(result.usage.stages.map(stage => [stage.provider, stage.model, stage.costUsd]),
    [['openrouter', 'google/gemini-3.1-flash-lite-image', 0.0337]]);
  assert.equal(result.usage.costUsd, 0.0337);
});

test('the same sheet always gets the same artwork; JPEG sheets are accepted', async () => {
  const first = await performPhrasebookImage(request, transport());
  const second = await performPhrasebookImage(request, transport());
  assert.deepEqual(second.artwork, first.artwork);
  const jpeg = validatePhrasebookImageResponse(await performPhrasebookImage(request, transport(dataUrl(jpegSheet, 'jpeg'))));
  assert.equal(jpeg.artwork.layout.stamps.length, 8);
  assert.deepEqual(jpeg.artwork.layout.stamps.map(stamp => stamp.accent !== null), [false, true, false, false, false, false, false, false]);
  assert.notDeepEqual(jpeg.artwork.layout.stamps.map(stamp => stamp.rotation), first.artwork.layout.stamps.map(stamp => stamp.rotation));
  assert.notDeepEqual(jpeg.artwork.layout.tile.placements, first.artwork.layout.tile.placements);
});

test('missing or invalid provider cost stays unknown rather than becoming free', async () => {
  for (const usage of [null, {}, { cost: null }, { cost: -1 }, { cost: '0.03' }]) {
    const result = validatePhrasebookImageResponse(await performPhrasebookImage(request, transport(dataUrl(sheet), usage)));
    assert.equal(result.usage.costUsd, null);
    assert.equal(result.usage.stages[0].costUsd, null);
  }
});

test('a sheet that does not cut into two rows of four is a controlled failure without retry', async () => {
  for (const bytes of [sevenStamps, oneRow, blank]) {
    const fake = transport(dataUrl(bytes));
    await assert.rejects(performPhrasebookImage(request, fake), { status: 502, message: 'Phrasebook illustration failed', failureStep: 'cut' });
    assert.equal(fake.calls.length, 1);
  }
});

test('rejects malformed provider envelopes, foreign or corrupt images and remote URLs', async () => {
  const image = { type: 'image_url', image_url: { url: dataUrl(sheet) } };
  const gif = await sharp(sheet).gif().toBuffer();
  for (const output of [
    {},
    { choices: [] },
    { choices: [{ message: { content: 'I cannot draw that.' } }] },
    { choices: [{ message: { images: [image, image] } }] },
    { choices: [{ message: { images: [image] } }, { message: { images: [image] } }] },
    reply('https://attacker.example/sheet.png'),
    reply(dataUrl(gif, 'gif')),
    reply(dataUrl(sheet, 'jpeg')),
    reply(`${dataUrl(sheet)} `),
    reply(dataUrl(sheet.subarray(0, 200))),
    reply(dataUrl(Buffer.from('not an image'))),
  ]) {
    let calls = 0;
    await assert.rejects(performPhrasebookImage(request, { fetchImpl: async () => { calls++; return Response.json(output); } }),
      error => error.status === 502 && ['envelope', 'decode'].includes(error.failureStep));
    assert.equal(calls, 1);
  }
});

test('rejects oversized replies, encodings and images', async () => {
  const huge = await sharp({ create: { width: 2700, height: 1500, channels: 3, background: '#ffffff' } }).png().toBuffer();
  for (const output of [reply(`data:image/png;base64,${'a'.repeat(8 * 1024 * 1024 + 4)}`), reply(dataUrl(huge))]) {
    await assert.rejects(performPhrasebookImage(request, { fetchImpl: async () => Response.json(output) }), { status: 502 });
  }
  await assert.rejects(performPhrasebookImage(request, { fetchImpl: async () => new Response('{}', { headers: { 'content-length': 20 * 1024 * 1024 } }) }), { status: 502 });
});

test('provider failures do not retry or leak private upstream errors', async () => {
  let calls = 0;
  await assert.rejects(performPhrasebookImage(request, { fetchImpl: async () => {
    calls++;
    return new Response('test-openrouter-private', { status: 503 });
  } }), (error) => error.status === 502 && error.message === 'Phrasebook illustration failed');
  assert.equal(calls, 1);
});

test('missing credentials fail before dispatch', async () => {
  const key = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const fake = transport();
    await assert.rejects(performPhrasebookImage(request, fake), { status: 502 });
    assert.equal(fake.calls.length, 0);
  } finally { process.env.OPENROUTER_API_KEY = key; }
});

test('cancellation aborts stalled generation without awaiting the transport', async () => {
  const controller = new AbortController();
  let stageSignal;
  const pending = performPhrasebookImage(request, { signal: controller.signal, fetchImpl: async (url, { signal }) => {
    stageSignal = signal;
    return new Promise(() => {});
  } });
  controller.abort();
  await assert.rejects(pending, { status: 502 });
  assert.equal(stageSignal.aborted, true);
  const fake = transport();
  await assert.rejects(performPhrasebookImage(request, { ...fake, signal: controller.signal }), { status: 502 });
  assert.equal(fake.calls.length, 0);
});

test('operation deadline aborts even an uncooperative transport', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let stageSignal;
  const pending = performPhrasebookImage(request, { fetchImpl: async (url, { signal }) => {
    stageSignal = signal;
    return new Promise(() => {});
  } });
  const rejection = assert.rejects(pending, { status: 502 });
  t.mock.timers.tick(120_000);
  await rejection;
  assert.equal(stageSignal.aborted, true);
});

test('handler rejects invalid input and disconnect cancels pending work', async (t) => {
  const bad = response();
  await handlePhrasebookImage({ body: { ...request, model: 'client' } }, bad);
  assert.equal(bad.statusCode, 400);
  let stageSignal;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    stageSignal = signal;
    return new Promise(() => {});
  });
  const req = Object.assign(new EventEmitter(), { body: request });
  const res = response();
  const pending = handlePhrasebookImage(req, res);
  res.emit('close');
  await pending;
  assert.equal(stageSignal.aborted, true);
  assert.equal(res.statusCode, undefined);
  assert.equal(req.listenerCount('aborted'), 0);
  assert.equal(res.listenerCount('close'), 0);
});

test('handler returns the cut artwork or a sanitized upstream failure', async (t) => {
  const fake = transport();
  t.mock.method(globalThis, 'fetch', fake.fetchImpl);
  const res = response();
  await handlePhrasebookImage({ body: request }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body), ['artwork', 'usage']);
  validatePhrasebookImageResponse(res.body);
  globalThis.fetch.mock.mockImplementation(async () => { throw new Error('test-openrouter-private'); });
  const failure = response();
  await handlePhrasebookImage({ body: request }, failure);
  assert.equal(failure.statusCode, 502);
  assert.deepEqual(failure.body, { error: 'Phrasebook illustration failed' });
});

test('router deadline returns a controlled failure to a still-connected image client', async () => {
  const controller = new AbortController();
  const req = Object.assign(new EventEmitter(), { body: request });
  const res = response();
  const pending = handlePhrasebookImage(req, res, {
    signal: controller.signal,
    fetchImpl: async () => new Promise(() => {}),
  });
  controller.abort(new Error('Request deadline exceeded'));
  await pending;
  assert.equal(res.statusCode, 502);
  assert.equal(res.writableEnded, true);
});
