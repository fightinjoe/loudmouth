#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { createRequire } = require('node:module');

const sharp = createRequire(path.resolve(__dirname, '../../src/package.json'))('sharp');
const { readSheet, cutSheet, stampSprite, sheetSeed } = require('../../src/phrasebook-image/stamps');

const EVALS = path.resolve(__dirname, '..');
const PAPER = '#f7f2e8';
// Largest stamp in CSS px: the owner judged 100 px right on a phone and 60 px too small (2026-12-07).
const DISPLAY_SIZE = 100;

// Palettes in OKLCH. Every base takes the lightness and chroma of the green the owner approved; every
// accent takes the lightness and chroma of the approved yellow accent, with the hue 16% of the circle above
// or below its base. Hues and lightness are percentages of the full circle and range.
const REFERENCE_BASE = '#2f6b4a';
const REFERENCE_ACCENT = '#c9a43a';
const ACCENT_HUE_SHIFT = 0.16 * 360;
const BASE_HUES = [['red', 'Red', 27], ['orange', 'Orange', 55], ['yellow', 'Yellow', 100], ['green', 'Green', null], ['blue', 'Blue', 255], ['purple', 'Purple', 305]];

const HELP = `Cut stamp sheets (two rows of four, black base ink, red accent ink) into a sprite of base and
accent masks with a JSON config (rotation and colour shift per stamp, lattice), and write an HTML preview:
the stamps with the largest at ${DISPLAY_SIZE} CSS px and a staggered tile, in six base colours with two
accents each. No model calls.

From the repository root:
  node api/evals/scripts/stamp-preview.js SHEET [SHEET...]

Options:
  --out=DIR   New preview directory (default: evals/artifacts/stamp-previews/<timestamp>)
  --help      Show this help
`;

const srgbToLinear = value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const linearToSrgb = value => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);

function hexToOklch(hex) {
  const [r, g, b] = [1, 3, 5].map(i => srgbToLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return { l: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, c: Math.hypot(a, bb), h: (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360 };
}

function oklchToLinear({ l, c, h }) {
  const a = c * Math.cos(h * Math.PI / 180);
  const b = c * Math.sin(h * Math.PI / 180);
  const lc = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mc = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const sc = (l - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc, -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc,
    -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc];
}

const inGamut = color => oklchToLinear(color).every(value => value >= -1e-4 && value <= 1 + 1e-4);

// Lowers chroma until the colour fits sRGB, keeping lightness and hue.
function fitGamut(color) {
  if (inGamut(color)) return color;
  let low = 0;
  let high = color.c;
  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2;
    if (inGamut({ ...color, c: middle })) low = middle; else high = middle;
  }
  return { ...color, c: low };
}

const toHex = color => `#${oklchToLinear(color).map(value => Math.round(clamp01(linearToSrgb(clamp01(value))) * 255).toString(16).padStart(2, '0')).join('')}`;

function palettes() {
  const base = hexToOklch(REFERENCE_BASE);
  const accent = hexToOklch(REFERENCE_ACCENT);
  return BASE_HUES.map(([id, name, hue]) => {
    const color = fitGamut({ l: base.l, c: base.c, h: hue ?? base.h });
    const accentAt = shift => fitGamut({ l: accent.l, c: accent.c, h: (color.h + shift + 360) % 360 });
    const up = accentAt(ACCENT_HUE_SHIFT);
    const down = accentAt(-ACCENT_HUE_SHIFT);
    return { id, name, base: color, baseHex: toHex(color), up, upHex: toHex(up), down, downHex: toHex(down) };
  });
}

const clamp01 = value => Math.min(1, Math.max(0, value));

async function writeOverlay(sheet, stamps, file) {
  const { width, height } = sheet;
  const data = Buffer.from(sheet.data);
  for (const stamp of stamps) {
    for (let i = 0; i < stamp.droppedMask.length; i++) {
      if (!stamp.droppedMask[i]) continue;
      const p = ((stamp.box.y0 + Math.floor(i / stamp.boxWidth)) * width + stamp.box.x0 + (i % stamp.boxWidth)) * 3;
      data[p] = 0; data[p + 1] = 190; data[p + 2] = 255;
    }
    const { x0, y0, x1, y1 } = stamp.crop;
    for (let t = 0; t < 2; t++) {
      for (let x = x0; x <= x1; x++) for (const y of [y0 + t, y1 - t]) { const p = (y * width + x) * 3; data[p] = 0; data[p + 1] = 170; data[p + 2] = 60; }
      for (let y = y0; y <= y1; y++) for (const x of [x0 + t, x1 - t]) { const p = (y * width + x) * 3; data[p] = 0; data[p + 1] = 170; data[p + 2] = 60; }
    }
  }
  await sharp(data, { raw: { width, height, channels: 3 } }).jpeg({ quality: 82 }).toFile(file);
}

async function processSheet(file, outDir, slug) {
  const bytes = fs.readFileSync(file);
  const sheet = await readSheet(bytes);
  const cut = cutSheet(sheet);
  const dir = path.join(outDir, slug);
  fs.mkdirSync(dir);
  const sheetFile = `sheet${path.extname(file)}`;
  fs.copyFileSync(file, path.join(dir, sheetFile));
  await writeOverlay(sheet, cut.stamps, path.join(dir, 'overlay.jpg'));

  // The same seed and cut as /phrasebook-image, so a preview shows what the API would return for this sheet.
  const artwork = await stampSprite(cut.stamps, sheetSeed(bytes));
  fs.writeFileSync(path.join(dir, 'sprite.png'), artwork.sprite.png);
  const config = {
    version: 1,
    sprite: { file: 'sprite.png', width: artwork.sprite.width, height: artwork.sprite.height },
    lattice: artwork.lattice,
    stamps: artwork.stamps,
  };
  fs.writeFileSync(path.join(dir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  return { file, slug, sheetFile, width: sheet.width, height: sheet.height, paper: cut.paper, black: cut.black,
    cuts: cut.stamps, config, problems: cut.problems, specks: cut.specks };
}

const escape = text => String(text).replace(/[&<>"]/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

function stampElement(stamp, scale, style = '') {
  const layer = (slot, ink) => slot ? `<i class="ink ${ink}" style="--x:${(-slot.x * scale).toFixed(2)}px;--y:${(-slot.y * scale).toFixed(2)}px"></i>` : '';
  return `<div class="stamp" style="width:${(stamp.width * scale).toFixed(2)}px;height:${(stamp.height * scale).toFixed(2)}px;--dh:${stamp.tint.hue};--dl:${stamp.tint.lightness};${style}">${layer(stamp.base, 'base')}${layer(stamp.accent, 'accent')}</div>`;
}

// The lattice repeats exactly; odd rows shift by half a cell so the repeat's seams do not line up.
function tile({ stamps, lattice: { cellWidth, cellHeight } }, scale) {
  const width = 420;
  const height = 520;
  const items = [];
  for (let row = -1; row * cellHeight * scale < height; row++) {
    for (let column = -1; column * cellWidth * scale < width + cellWidth * scale; column++) {
      const stamp = stamps[(((row * 3 + column) % stamps.length) + stamps.length * 4) % stamps.length];
      const left = (column * cellWidth + (row % 2 ? cellWidth / 2 : 0) + (cellWidth - stamp.width) / 2) * scale;
      const top = (row * cellHeight + (cellHeight - stamp.height) / 2) * scale;
      items.push(stampElement(stamp, scale, `position:absolute;left:${left.toFixed(1)}px;top:${top.toFixed(1)}px`));
    }
  }
  return `<div class="tile" style="width:${width}px;height:${height}px">${items.join('')}</div>`;
}

const oklchCss = color => `${color.l.toFixed(4)} ${color.c.toFixed(4)} ${color.h.toFixed(2)}`;

function page(results, colours) {
  const radio = (name, id, checked, label) => `<label><input type="radio" name="${name}" id="${id}"${checked ? ' checked' : ''}>${label}</label>`;
  const bases = colours.map(colour => radio('base', `base-${colour.id}`, colour.id === 'green',
    `<span class="swatch" style="background:${colour.baseHex}"></span>${colour.name}`)).join('');
  const shift = `${(ACCENT_HUE_SHIFT).toFixed(1)}°`;
  const accents = radio('accent', 'accent-down', true, `hue −${shift}`) + radio('accent', 'accent-up', false, `hue +${shift}`);
  const rules = colours.flatMap(colour => [
    `body:has(#base-${colour.id}:checked){--l:${colour.base.l.toFixed(4)};--c:${colour.base.c.toFixed(4)};--h:${colour.base.h.toFixed(2)}}`,
    `body:has(#base-${colour.id}:checked):has(#accent-up:checked){--accent:${colour.upHex}}`,
    `body:has(#base-${colour.id}:checked):has(#accent-down:checked){--accent:${colour.downHex}}`,
  ]).join('\n');
  const paletteRows = colours.map(colour => `<tr><td>${colour.name}</td>${[[colour.base, colour.baseHex], [colour.down, colour.downHex], [colour.up, colour.upHex]]
    .map(([color, hex]) => `<td><span class="swatch" style="background:${hex}"></span> ${hex} <small>oklch(${oklchCss(color)})</small></td>`).join('')}</tr>`).join('');
  const sections = results.map(result => {
    const { config } = result;
    const scale = DISPLAY_SIZE / Math.max(...config.stamps.map(stamp => stamp.height));
    const rows = config.stamps.map((stamp, index) => `<tr><td>${stamp.index}</td><td>${stamp.width}×${stamp.height}</td><td>${stamp.rotation}°</td><td>${stamp.tint.hue}° / ${stamp.tint.lightness}</td><td>${(result.cuts[index].accentShare * 100).toFixed(1)}%</td><td>${result.cuts[index].specks}</td></tr>`).join('');
    const spriteStyle = `--sprite:url('${result.slug}/sprite.png');--sw:${(config.sprite.width * scale).toFixed(2)}px;--sh:${(config.sprite.height * scale).toFixed(2)}px`;
    return `<section style="${spriteStyle}"><h2>${escape(path.basename(result.file))}</h2>
<p class="meta">${escape(result.file)} · ${result.width}×${result.height} · paper ${result.paper}, black ${result.black} · ${result.specks} stray specks removed${result.problems.length ? ` · <strong>${escape(result.problems.join('; '))}</strong>` : ''}</p>
<details><summary>Sheet, cut boxes and sprite</summary><img src="${result.slug}/${result.sheetFile}" alt="Generated sheet"><img src="${result.slug}/overlay.jpg" alt="Cut boxes in green, removed specks in blue"><img class="sprite" src="${result.slug}/sprite.png" alt="Sprite: base masks above, accent masks below">
<p><a href="${result.slug}/config.json">config.json</a> · sprite ${config.sprite.width}×${config.sprite.height} · lattice cell ${config.lattice.cellWidth}×${config.lattice.cellHeight}</p>
<table><tr><th>#</th><th>Pixels</th><th>Rotation</th><th>Base shift (hue / lightness)</th><th>Accent</th><th>Specks removed</th></tr>${rows}</table></details>
<h3>Stamps, largest ${DISPLAY_SIZE} CSS px</h3><div class="strip">${config.stamps.map(stamp => stampElement(stamp, scale)).join('')}</div>
<h3>Tile, largest stamp ${DISPLAY_SIZE} CSS px</h3>${tile(config, scale)}</section>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stamp preview</title>
<style>
body{margin:0;font:14px/1.4 -apple-system,system-ui,sans-serif;color:#222;background:#fff;--paper:${PAPER}}
${rules}
body:not(:has(#vary:checked)) .stamp{--dh:0!important;--dl:0!important}
header{position:sticky;top:0;z-index:2;background:#fff;border-bottom:1px solid #ddd;padding:6px 12px;display:flex;flex-direction:column;gap:3px}
header div{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:center}
header label{display:flex;align-items:center;gap:3px;white-space:nowrap}
.swatch{display:inline-block;width:12px;height:12px;border-radius:2px;vertical-align:middle}
section{padding:8px 12px 24px;border-bottom:1px solid #ddd}
h2{font-size:16px;margin:8px 0 2px}h3{font-size:13px;font-weight:600;margin:14px 0 6px;color:#555}
.meta{margin:0;color:#666;font-size:12px}
details img{display:block;max-width:100%;margin:6px 0}details img.sprite{background:#ccc}
table{border-collapse:collapse;font-size:12px}td,th{padding:2px 8px;border-bottom:1px solid #eee;text-align:left}
.strip{display:flex;flex-wrap:wrap;align-items:flex-end;gap:14px;padding:12px;background:var(--paper)}
.stamp{position:relative;flex:none}
.ink{position:absolute;inset:0;-webkit-mask-image:var(--sprite);mask-image:var(--sprite);-webkit-mask-size:var(--sw) var(--sh);mask-size:var(--sw) var(--sh);-webkit-mask-position:var(--x) var(--y);mask-position:var(--x) var(--y);-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat}
.base{background:oklch(calc(var(--l) + var(--dl)) var(--c) calc(var(--h) + var(--dh)))}.accent{background:var(--accent)}
.tile{position:relative;overflow:hidden;max-width:100%;background:var(--paper)}
</style></head>
<body><header><div><b>Base</b>${bases}</div><div><b>Accent</b>${accents}<span class="swatch" style="background:var(--accent)"></span>
<label><input type="checkbox" id="vary" checked>Per-stamp base shift</label></div></header>
<section><details><summary>Palette</summary><table><tr><th></th><th>Base</th><th>Accent −${shift}</th><th>Accent +${shift}</th></tr>${paletteRows}</table></details></section>
${sections}
</body></html>
`;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help || !positionals.length) return void console.log(HELP);
  const outDir = path.resolve(values.out ?? path.join(EVALS, 'artifacts', 'stamp-previews', new Date().toISOString().replace(/[:.]/gu, '-')));
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new Error(`${outDir} is not empty; never overwrite a preview`);
  fs.mkdirSync(outDir, { recursive: true });

  const results = [];
  for (const [index, file] of positionals.entries()) {
    const slug = `${index + 1}-${path.basename(file, path.extname(file)).replace(/[^a-z0-9-]+/giu, '-')}`;
    const result = await processSheet(path.resolve(file), outDir, slug);
    results.push(result);
    console.log(`${path.basename(file)}: ${result.cuts.length} stamps, ${result.specks} specks removed, accent ${result.cuts.map(stamp => `${(stamp.accentShare * 100).toFixed(0)}%`).join(' ')}, sprite ${result.config.sprite.width}×${result.config.sprite.height}${result.problems.length ? ` | ${result.problems.join('; ')}` : ''}`);
  }
  const colours = palettes();
  for (const colour of colours) console.log(`${colour.name.padEnd(7)} base ${colour.baseHex}  accent −${ACCENT_HUE_SHIFT.toFixed(1)}° ${colour.downHex}  +${ACCENT_HUE_SHIFT.toFixed(1)}° ${colour.upHex}`);
  fs.writeFileSync(path.join(outDir, 'index.html'), page(results, colours));
  console.log(`Preview: ${path.relative(process.cwd(), path.join(outDir, 'index.html'))}`);
}

main().catch(error => {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
});
