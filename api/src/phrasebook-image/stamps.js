'use strict';

// Cuts a generated stamp sheet (two rows of four prints, black base ink and red accent ink on white
// paper) into a sprite of rotated base and accent masks with a tiling layout. Used by /phrasebook-image
// and by api/evals/scripts/stamp-preview.js. See docs/api/phrasebook-image.md.

const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { packDiagonalTile } = require('./tile');

const ROWS = 2;
const COLUMNS = 4;
const SPRITE_PADDING = 8;
// Per stamp, never per instance (owner, 2026-12-07): a slight rotation and a small shift of the base colour.
const MAX_ROTATION = 8;
const STAMP_HUE_SPREAD = 0.05 * 360;
const STAMP_LIGHTNESS_SPREAD = 0.05;
// Staggered-rows lattice. The first preview used cells of 1.15 × 1.05 the largest stamp; the owner asked for
// 25% less whitespace than that (2026-12-07), so only 75% of its whitespace around the mean stamp remains.
const FIRST_CELL = { width: 1.15, height: 1.05 };
const WHITESPACE = 0.75;
// A stamp whose accent ink is below this share of its ink has no accent mask (JPEG fringes, stray red).
const MIN_ACCENT_SHARE = 0.005;
// Sheets are cut at most this many pixels wide or tall (the model returns about 1376×768), which keeps the
// sprite well inside the 4-megapixel artwork bound.
const MAX_SHEET_SIDE = 1600;

// The seed of a sheet is a hash of its file bytes, so the same sheet always gets the same rotations and
// tints, in the API and in the preview.
const sheetSeed = bytes => createHash('sha256').update(bytes).digest('hex');

// Deterministic per seed, so a stamp keeps its rotation and colour shift everywhere.
function seededRandom(text) {
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.codePointAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = value => Math.min(1, Math.max(0, value));
const ramp = value => clamp01((value - 0.15) / 0.65);

function percentile(histogram, total, fraction) {
  let seen = 0;
  for (let value = 0; value < 256; value++) {
    seen += histogram[value];
    if (seen >= total * fraction) return value;
  }
  return 255;
}

// Decodes an image into 8-bit sRGB pixels on white paper, fitted inside MAX_SHEET_SIDE. `options` are sharp
// input options, such as decoding bounds.
async function readSheet(input, options = {}) {
  const { data, info } = await sharp(input, options).flatten({ background: '#ffffff' }).toColourspace('srgb')
    .resize({ width: MAX_SHEET_SIDE, height: MAX_SHEET_SIDE, fit: 'inside', withoutEnlargement: true })
    .raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// Paper brightness varies across a generated sheet, so estimate it per block from paper-like pixels and
// interpolate; the black point is global.
function inkLevels({ data, width, height }) {
  const pixels = width * height;
  const minimum = new Uint8Array(pixels);
  const darkHistogram = new Uint32Array(256);
  const lightHistogram = new Uint32Array(256);
  for (let i = 0, p = 0; p < pixels; i += 3, p++) {
    const low = Math.min(data[i], data[i + 1], data[i + 2]);
    minimum[p] = low;
    lightHistogram[low]++;
    darkHistogram[Math.max(data[i], data[i + 1], data[i + 2])]++;
  }
  const globalPaper = percentile(lightHistogram, pixels, 0.5);
  const black = Math.min(80, percentile(darkHistogram, pixels, 0.03));

  const block = 48;
  const blocksX = Math.ceil(width / block);
  const blocksY = Math.ceil(height / block);
  const estimates = new Float32Array(blocksX * blocksY);
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      const histogram = new Uint32Array(256);
      let count = 0;
      let all = 0;
      for (let y = by * block; y < Math.min(height, (by + 1) * block); y++) {
        for (let x = bx * block; x < Math.min(width, (bx + 1) * block); x++) {
          all++;
          const low = minimum[y * width + x];
          if (low >= globalPaper - 35) { histogram[low]++; count++; }
        }
      }
      estimates[by * blocksX + bx] = count >= all * 0.25 ? percentile(histogram, count, 0.5) : globalPaper;
    }
  }
  const paper = new Float32Array(pixels);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(blocksY - 1, Math.max(0, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(blocksY - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(blocksX - 1, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(blocksX - 1, x0 + 1);
      const tx = fx - x0;
      const top = estimates[y0 * blocksX + x0] * (1 - tx) + estimates[y0 * blocksX + x1] * tx;
      const bottom = estimates[y1 * blocksX + x0] * (1 - tx) + estimates[y1 * blocksX + x1] * tx;
      paper[y * width + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return { paper, black, globalPaper };
}

// Linear separation of a black + red print on white: base = 1 − R, accent = R − G, after levels.
function separateInks(sheet) {
  const { data, width, height } = sheet;
  const { paper, black, globalPaper } = inkLevels(sheet);
  const base = new Float32Array(width * height);
  const accent = new Float32Array(width * height);
  const inked = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < base.length; p++, i += 3) {
    const range = Math.max(1, paper[p] - black);
    const red = clamp01((data[i] - black) / range);
    const green = clamp01((data[i + 1] - black) / range);
    base[p] = ramp(1 - red);
    accent[p] = ramp(red - green);
    inked[p] = Math.max(base[p], accent[p]) >= 0.5 ? 1 : 0;
  }
  return { base, accent, inked, black, globalPaper };
}

// Ink bands along one axis, separated by empty runs. Bands holding a sliver of ink (stray specks) are
// dropped, then the closest bands merge until the expected count remains.
function bands(profile, expected) {
  const found = [];
  for (let i = 0; i < profile.length; i++) {
    if (!profile[i]) continue;
    const last = found.at(-1);
    if (last && last.end === i - 1) { last.end = i; last.mass += profile[i]; }
    else found.push({ start: i, end: i, mass: profile[i] });
  }
  const biggest = Math.max(0, ...found.map(band => band.mass));
  const kept = found.filter(band => band.mass >= biggest * 0.02);
  const specks = found.length - kept.length;
  while (kept.length > expected) {
    let closest = 0;
    for (let i = 1; i < kept.length - 1; i++) {
      if (kept[i + 1].start - kept[i].end < kept[closest + 1].start - kept[closest].end) closest = i;
    }
    const [left, right] = kept.splice(closest, 2);
    kept.splice(closest, 0, { start: left.start, end: right.end, mass: left.mass + right.mass });
  }
  return { bands: kept, specks };
}

function components(inked, width, box) {
  const boxWidth = box.x1 - box.x0 + 1;
  const boxHeight = box.y1 - box.y0 + 1;
  const labels = new Int32Array(boxWidth * boxHeight);
  const found = [];
  const stack = [];
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] || !inked[(box.y0 + Math.floor(start / boxWidth)) * width + box.x0 + (start % boxWidth)]) continue;
    const component = { label: found.length + 1, area: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
    found.push(component);
    labels[start] = component.label;
    stack.push(start);
    while (stack.length) {
      const index = stack.pop();
      const x = index % boxWidth;
      const y = Math.floor(index / boxWidth);
      component.area++;
      component.x0 = Math.min(component.x0, x); component.x1 = Math.max(component.x1, x);
      component.y0 = Math.min(component.y0, y); component.y1 = Math.max(component.y1, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= boxWidth || ny >= boxHeight) continue;
          const next = ny * boxWidth + nx;
          if (labels[next] || !inked[(box.y0 + ny) * width + box.x0 + nx]) continue;
          labels[next] = component.label;
          stack.push(next);
        }
      }
    }
  }
  return { labels, found, boxWidth, boxHeight };
}

// Keeps the stamp's large shapes and the small marks inside their bounds; marks outside are stray specks.
function cutStamp(inks, width, box, index) {
  const { labels, found, boxWidth, boxHeight } = components(inks.inked, width, box);
  let largest = 0;
  for (const component of found) {
    if (component.area > largest) largest = component.area;
  }
  const big = found.filter(component => component.area >= largest * 0.02);
  const bounds = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
  for (const component of big) {
    if (component.x0 < bounds.x0) bounds.x0 = component.x0;
    if (component.y0 < bounds.y0) bounds.y0 = component.y0;
    if (component.x1 > bounds.x1) bounds.x1 = component.x1;
    if (component.y1 > bounds.y1) bounds.y1 = component.y1;
  }
  const dropped = new Set(found.filter(component => component.area < largest * 0.02 && (
    (component.x0 + component.x1) / 2 < bounds.x0 || (component.x0 + component.x1) / 2 > bounds.x1 ||
    (component.y0 + component.y1) / 2 < bounds.y0 || (component.y0 + component.y1) / 2 > bounds.y1)).map(c => c.label));

  const drop = new Uint8Array(boxWidth * boxHeight);
  for (let i = 0; i < labels.length; i++) {
    if (!dropped.has(labels[i])) continue;
    const x = i % boxWidth;
    const y = Math.floor(i / boxWidth);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < boxWidth && ny < boxHeight && !(labels[ny * boxWidth + nx] && !dropped.has(labels[ny * boxWidth + nx]))) drop[ny * boxWidth + nx] = 1;
    }
  }

  const pad = 4;
  const crop = {
    x0: box.x0 + Math.max(0, bounds.x0 - pad), y0: box.y0 + Math.max(0, bounds.y0 - pad),
    x1: box.x0 + Math.min(boxWidth - 1, bounds.x1 + pad), y1: box.y0 + Math.min(boxHeight - 1, bounds.y1 + pad),
  };
  const cropWidth = crop.x1 - crop.x0 + 1;
  const cropHeight = crop.y1 - crop.y0 + 1;
  const base = new Uint8Array(cropWidth * cropHeight);
  const accent = new Uint8Array(cropWidth * cropHeight);
  let baseInk = 0;
  let accentInk = 0;
  for (let y = 0; y < cropHeight; y++) {
    for (let x = 0; x < cropWidth; x++) {
      const sheetIndex = (crop.y0 + y) * width + crop.x0 + x;
      if (drop[(crop.y0 - box.y0 + y) * boxWidth + crop.x0 - box.x0 + x]) continue;
      base[y * cropWidth + x] = Math.round(inks.base[sheetIndex] * 255);
      accent[y * cropWidth + x] = Math.round(inks.accent[sheetIndex] * 255);
      baseInk += inks.base[sheetIndex];
      accentInk += inks.accent[sheetIndex];
    }
  }
  return {
    index, crop, width: cropWidth, height: cropHeight, base, accent,
    accentShare: accentInk / Math.max(1, baseInk + accentInk),
    specks: dropped.size, droppedMask: drop, box, boxWidth,
  };
}

// Finds the two rows of four prints and cuts each one. `problems` is empty only when the sheet cut into
// exactly ROWS × COLUMNS stamps.
function cutSheet(sheet) {
  const inks = separateInks(sheet);
  const rowProfile = new Uint32Array(sheet.height);
  for (let y = 0; y < sheet.height; y++) for (let x = 0; x < sheet.width; x++) rowProfile[y] += inks.inked[y * sheet.width + x];
  const rows = bands(rowProfile, ROWS);
  const problems = rows.bands.length === ROWS ? [] : [`found ${rows.bands.length} rows, expected ${ROWS}`];
  let bandSpecks = rows.specks;
  const stamps = [];
  for (const [rowIndex, row] of rows.bands.entries()) {
    const columnProfile = new Uint32Array(sheet.width);
    for (let y = row.start; y <= row.end; y++) for (let x = 0; x < sheet.width; x++) columnProfile[x] += inks.inked[y * sheet.width + x];
    const columns = bands(columnProfile, COLUMNS);
    bandSpecks += columns.specks;
    if (columns.bands.length !== COLUMNS) problems.push(`row ${rowIndex + 1}: found ${columns.bands.length} stamps, expected ${COLUMNS}`);
    for (const column of columns.bands) {
      stamps.push(cutStamp(inks, sheet.width, { x0: column.start, x1: column.end, y0: row.start, y1: row.end }, stamps.length + 1));
    }
  }
  return { stamps, problems, paper: inks.globalPaper, black: inks.black,
    specks: bandSpecks + stamps.reduce((sum, stamp) => sum + stamp.specks, 0) };
}

// Rotates a mask clockwise about its centre with bilinear sampling, growing the canvas to fit.
function rotateMask(mask, width, height, degrees) {
  const angle = degrees * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const outWidth = Math.ceil(Math.abs(width * cos) + Math.abs(height * sin));
  const outHeight = Math.ceil(Math.abs(width * sin) + Math.abs(height * cos));
  const out = new Uint8Array(outWidth * outHeight);
  const sample = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : mask[y * width + x]);
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      const dx = x - (outWidth - 1) / 2;
      const dy = y - (outHeight - 1) / 2;
      const sx = cos * dx + sin * dy + (width - 1) / 2;
      const sy = -sin * dx + cos * dy + (height - 1) / 2;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const tx = sx - x0;
      const ty = sy - y0;
      out[y * outWidth + x] = Math.round(
        (sample(x0, y0) * (1 - tx) + sample(x0 + 1, y0) * tx) * (1 - ty) + (sample(x0, y0 + 1) * (1 - tx) + sample(x0 + 1, y0 + 1) * tx) * ty);
    }
  }
  return { mask: out, width: outWidth, height: outHeight };
}

// Gives each cut stamp its seeded rotation and tint and rotates its masks.
function placeStamps(cuts, seed) {
  const random = seededRandom(seed);
  return cuts.map(stamp => {
    const rotation = Math.round((random() * 2 - 1) * MAX_ROTATION * 10) / 10;
    const tint = { hue: Math.round((random() * 2 - 1) * STAMP_HUE_SPREAD * 10) / 10, lightness: Math.round((random() * 2 - 1) * STAMP_LIGHTNESS_SPREAD * 1000) / 1000 };
    const base = rotateMask(stamp.base, stamp.width, stamp.height, rotation);
    const accent = stamp.accentShare >= MIN_ACCENT_SHARE ? rotateMask(stamp.accent, stamp.width, stamp.height, rotation).mask : null;
    return { index: stamp.index, width: base.width, height: base.height, rotation, tint, baseMask: base.mask, accentMask: accent };
  });
}

// One sprite: rotated base masks in the first row, accent masks below their base at the same x. The
// pixels are grey + alpha, grey 0 and alpha the ink coverage.
function packSprite(placed) {
  const rowHeight = Math.max(...placed.map(stamp => stamp.height));
  const hasAccent = placed.some(stamp => stamp.accentMask);
  let x = SPRITE_PADDING;
  const slots = placed.map(stamp => {
    const slot = { base: { x, y: SPRITE_PADDING }, accent: stamp.accentMask ? { x, y: SPRITE_PADDING * 2 + rowHeight } : null };
    x += stamp.width + SPRITE_PADDING;
    return slot;
  });
  const width = x;
  const height = SPRITE_PADDING + rowHeight + SPRITE_PADDING + (hasAccent ? rowHeight + SPRITE_PADDING : 0);
  if (width * height > 4_000_000) throw new Error('Sprite exceeds maximum pixel bound');
  const pixels = Buffer.alloc(width * height * 2);
  const place = (mask, slot, stamp) => {
    for (let y = 0; y < stamp.height; y++) {
      for (let column = 0; column < stamp.width; column++) pixels[((slot.y + y) * width + slot.x + column) * 2 + 1] = mask[y * stamp.width + column];
    }
  };
  placed.forEach((stamp, index) => {
    place(stamp.baseMask, slots[index].base, stamp);
    if (stamp.accentMask) place(stamp.accentMask, slots[index].accent, stamp);
  });
  return { width, height, pixels, slots };
}

function lattice(stamps) {
  const cell = (key, factor) => {
    const mean = stamps.reduce((sum, stamp) => sum + stamp[key], 0) / stamps.length;
    return Math.round(mean + WHITESPACE * (Math.max(...stamps.map(stamp => stamp[key])) * factor - mean));
  };
  return { kind: 'staggered-rows', cellWidth: cell('width', FIRST_CELL.width), cellHeight: cell('height', FIRST_CELL.height) };
}

// The sprite PNG and per-stamp placements (sprite pixels) for cut stamps, seeded by `seed`.
async function stampSprite(cuts, seed) {
  const placed = placeStamps(cuts, seed);
  const sprite = packSprite(placed);
  const png = await sharp(sprite.pixels, { raw: { width: sprite.width, height: sprite.height, channels: 2 } })
    .png({ compressionLevel: 9 }).toBuffer();
  const stamps = placed.map(({ index, width, height, rotation, tint }, i) => ({
    index, width, height, rotation, base: sprite.slots[i].base, accent: sprite.slots[i].accent, tint }));
  const tile = packDiagonalTile(placed, seed);
  return { sprite: { width: sprite.width, height: sprite.height, png }, lattice: lattice(placed), tile, stamps };
}

module.exports = { sheetSeed, readSheet, cutSheet, stampSprite };
