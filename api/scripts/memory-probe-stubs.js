'use strict';

// Shared by the memory probe (`memory-probe.js`), its container server (`memory-probe-server.js`) and
// `src/test/memory-probe.test.js`: the requests the probe sends and the image replies its stub returns.
const path = require('node:path');
const { createRequire } = require('node:module');

const sharp = createRequire(path.join(__dirname, '../src/package.json'))('sharp');

// The most pixels the image route accepts (`MAX_PIXELS` in src/phrasebook-image/index.js), at 16:9.
const SHEET_WIDTH = 2664;
const SHEET_HEIGHT = 1498;

// Two rows of four black prints on white with one red accent, the layout of
// src/test/phrasebook-image.test.js, drawn at the pixel bound so the whole pipeline runs.
const PRINTS = [
  [{ rect: [120, 170] }, { rect: [150, 150], red: 40 }, { circle: 60 }, { rect: [80, 90] }],
  [{ circle: 75 }, { rect: [160, 110] }, { rect: [110, 140] }, { circle: 45 }],
];

function sheetSvg() {
  const shapes = PRINTS.flatMap((row, r) => row.map((shape, c) => {
    const [x, y] = [120 + c * 240, 135 + r * 270];
    const ink = shape.circle ? `<circle cx="${x}" cy="${y}" r="${shape.circle}"/>`
      : `<rect x="${x - shape.rect[0] / 2}" y="${y - shape.rect[1] / 2}" width="${shape.rect[0]}" height="${shape.rect[1]}"/>`;
    return ink + (shape.red ? `<circle cx="${x}" cy="${y}" r="${shape.red}" fill="#ff0000"/>` : '');
  }));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_WIDTH}" height="${SHEET_HEIGHT}" viewBox="0 0 960 540">`
    + `<rect width="960" height="540" fill="#fff"/><g fill="#000">${shapes.join('')}</g></svg>`);
}

// `valid`: a sheet that cuts into eight stamps (a small PNG). `noisy`: random colour in the top rows,
// about 5.8 MB near `MAX_FILE_BYTES`; it decodes and separates in full, then fails the cut (502).
async function sheetPng(kind = 'valid', { noisyRows = 720 } = {}) {
  if (kind === 'valid') return sharp(sheetSvg()).png().toBuffer();
  if (kind !== 'noisy') throw new Error(`Unknown stub: ${kind}`);
  const raw = Buffer.alloc(SHEET_WIDTH * SHEET_HEIGHT * 3, 255);
  for (let i = 0; i < SHEET_WIDTH * 3 * noisyRows; i++) raw[i] = (Math.random() * 256) | 0;
  return sharp(raw, { raw: { width: SHEET_WIDTH, height: SHEET_HEIGHT, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer();
}

// The OpenRouter chat-completions reply that src/phrasebook-image/index.js reads.
function sheetReply(png) {
  const url = `data:image/png;base64,${png.toString('base64')}`;
  return JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', images: [{ type: 'image_url', image_url: { url } }] } }],
    usage: { cost: 0.0337 } });
}

const SUBJECTS = ['a surfboard', 'a scarlet macaw', 'a curling wave', 'a coconut', 'a sloth on a branch', 'a sea turtle', 'a hibiscus flower', 'a gecko'];

// A valid /phrasebook-image body: eight stamps, one with an accent.
function imageRequest() {
  return { stamps: SUBJECTS.map((subject, i) => ({ subject, size: 'large', ...(i === 1 ? { accent: 'the feathers' } : {}) })) };
}

// A JSON object of exactly `bytes` bytes, for a body at a route's limit.
function bodyOfSize(bytes) {
  const head = '{"seed":"';
  const tail = '"}';
  return head + 'x'.repeat(bytes - head.length - tail.length) + tail;
}

module.exports = { SHEET_WIDTH, SHEET_HEIGHT, sheetPng, sheetReply, imageRequest, bodyOfSize };
