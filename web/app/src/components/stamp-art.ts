import {
  ARTWORK_PALETTE,
  STAMP_BASE_HUE_SWING_DEG,
  STAMP_BASE_LIGHTNESS_SPREAD,
  STAMP_PALETTE,
} from "@catchphrase/card-schema";
import type {
  ArtworkColor,
  ArtworkPaletteEntry,
  OklchColor,
  SpriteSlot,
  StampArtwork,
  StampPaletteColor,
  StampPlacement,
  StampTile,
} from "@catchphrase/card-schema";
import { escapeHTML } from "../js/utils";

/** Displayed height of the tallest stamp, in CSS px; every stamp shares the one scale. */
export const STAMP_DISPLAY_HEIGHT = 88;

/** Fraction of a lattice cell width that odd rows shift horizontally. */
export const STAMP_ROW_STAGGER = 0.29;

/** Deterministic per-cell optical jitter wrapped mod `count` so tile seams match cleanly. */
export function stampCellJitter(row: number, column: number, count: number): { dx: number; dy: number; rot: number } {
  const mRow = ((row % count) + count) % count;
  const mCol = ((column % count) + count) % count;
  let h = Math.imul(mRow + 37, 374761393) ^ Math.imul(mCol + 91, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const u1 = ((h >>> 0) % 1000) / 1000 * 2 - 1;
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  const u2 = ((h >>> 0) % 1000) / 1000 * 2 - 1;
  h = Math.imul(h ^ (h >>> 16), 3266489917);
  const u3 = ((h >>> 0) % 1000) / 1000 * 2 - 1;
  return { dx: u1 * 0.04, dy: u2 * 0.04, rot: u3 * 4.5 };
}

/** Any wire `ArtworkColor` or expanded editorial `StampPaletteColor`. */
export type StampColor = ArtworkColor | StampPaletteColor;

/** A ready stamp illustration's rendering inputs. */
export interface StampArt {
  requestId: string;
  color: StampColor;
  artwork: StampArtwork;
}

/** Original server tint bounds from `api/src/phrasebook-image/stamps.js`, normalized to `[-1, 1]`. */
const SERVER_TINT_HUE_MAX = 18;
const SERVER_TINT_LIGHTNESS_MAX = 0.05;

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const decimal = (value: number): string => String(Math.round(value * 100) / 100);
const oklch = ({ l, c, h }: OklchColor): string => `oklch(${l.toFixed(4)} ${c.toFixed(4)} ${(((h % 360) + 360) % 360).toFixed(2)})`;

function inSrgbGamut({ l, c, h }: OklchColor): boolean {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);
  const lc = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mc = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const sc = (l - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const r = 4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc;
  const g = -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc;
  const bl = -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc;
  return r >= -1e-4 && r <= 1 + 1e-4 && g >= -1e-4 && g <= 1 + 1e-4 && bl >= -1e-4 && bl <= 1 + 1e-4;
}

/** Lowers chroma by binary search until the color fits sRGB, keeping lightness and hue intact. */
export function fitSrgbGamut(color: OklchColor): OklchColor {
  if (inSrgbGamut(color)) return color;
  let lo = 0;
  let hi = color.c;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inSrgbGamut({ l: color.l, c: mid, h: color.h })) lo = mid;
    else hi = mid;
  }
  return { l: color.l, c: lo, h: color.h };
}

/** Resolves any wire `ArtworkColor` or expanded `StampPaletteColor` to its OKLCH print-ink entry. */
export function resolveStampPalette(color: StampColor): ArtworkPaletteEntry {
  return Object.hasOwn(STAMP_PALETTE, color)
    ? STAMP_PALETTE[color as StampPaletteColor]
    : ARTWORK_PALETTE[color as ArtworkColor];
}

/**
 * Computes one stamp's print-ink base OKLCH color: normalizes the server's seeded tint to `[-1, 1]`,
 * applies the expanded lightness depth (±0.14) and hue swing (±8% / ±28.8°) with inverse ink-density
 * chroma coupling (lighter washes soften chroma, darker anchors enrich slightly), and fits into sRGB.
 */
export function stampBaseOklch(color: StampColor, stamp: StampPlacement): OklchColor {
  const { base } = resolveStampPalette(color);
  const normH = clamp(stamp.tint.hue / SERVER_TINT_HUE_MAX, -1, 1);
  const normL = clamp(stamp.tint.lightness / SERVER_TINT_LIGHTNESS_MAX, -1, 1);
  const dh = normH * STAMP_BASE_HUE_SWING_DEG;
  const dl = normL * STAMP_BASE_LIGHTNESS_SPREAD;
  const chromaScale = clamp(1 - dl * 0.9, 0.74, 1.2);
  return fitSrgbGamut({
    l: clamp(base.l + dl, 0.3, 0.91),
    c: clamp(base.c * chromaScale, 0, 0.22),
    h: (((base.h + dh) % 360) + 360) % 360,
  });
}

/** The stamp's print-ink base, shifted by its own depth & swing, and the palette's shared accent ink. */
export function stampInks(color: StampColor, stamp: StampPlacement): { base: string; accent: string } {
  const { accent } = resolveStampPalette(color);
  return {
    base: oklch(stampBaseOklch(color, stamp)),
    accent: oklch(accent),
  };
}

/** Document-unique SVG ids per surface and request; every character outside [A-Za-z0-9-] is escaped. */
function svgId(surface: string, requestId: string): string {
  return `${surface}-${requestId.replace(/[^A-Za-z0-9-]/g, (character) => `_${character.charCodeAt(0).toString(16)}_`)}`;
}

/** The sprite once, and an alpha mask per ink slot cut from it. */
function stampDefs(id: string, { sprite, layout }: StampArtwork, indexes: readonly number[]): string {
  const mask = (slot: SpriteSlot | null, name: string): string => slot
    ? `<mask id="${id}-${name}" style="mask-type:alpha"><use href="#${id}-sprite" x="${-slot.x}" y="${-slot.y}"/></mask>`
    : "";
  return `<image id="${id}-sprite" href="${escapeHTML(sprite.dataUrl)}" width="${sprite.width}" height="${sprite.height}"/>${indexes
    .map((index) => mask(layout.stamps[index].base, `b${index}`) + mask(layout.stamps[index].accent, `a${index}`)).join("")}`;
}

/** One stamp at the origin, in sprite pixels: the base ink, then the accent ink over it. */
function stampInk(id: string, color: StampColor, stamp: StampPlacement, index: number): string {
  const inks = stampInks(color, stamp);
  const ink = (name: string, fill: string): string =>
    `<rect width="${stamp.width}" height="${stamp.height}" mask="url(#${id}-${name}${index})" style="fill:${fill}"/>`;
  return ink("b", inks.base) + (stamp.accent ? ink("a", inks.accent) : "");
}

/**
 * One 1× diagonally tessellated stamp tile: each stamp appears once per period and wraps across all
 * nine toroidal offsets so overhangs meet seamlessly at every edge and corner.
 */
function diagonalTilePattern(id: string, stamps: readonly StampPlacement[], tile: StampTile, scale: number): string {
  const { width, height, angle, placements } = tile;
  const uses: string[] = [];
  for (const placement of placements) {
    const stamp = stamps[placement.stamp];
    const rad = (Math.abs(placement.rotation) * Math.PI) / 180;
    const halfW = (stamp.width * Math.cos(rad) + stamp.height * Math.sin(rad)) / 2;
    const halfH = (stamp.width * Math.sin(rad) + stamp.height * Math.cos(rad)) / 2;
    for (const oy of [-height, 0, height]) {
      const py = placement.y + oy;
      if (py - halfH >= height || py + halfH <= 0) continue;
      for (const ox of [-width, 0, width]) {
        const px = placement.x + ox;
        if (px - halfW >= width || px + halfW <= 0) continue;
        const x = px - stamp.width / 2;
        const y = py - stamp.height / 2;
        const transform = placement.rotation
          ? ` transform="rotate(${decimal(placement.rotation)} ${decimal(px)} ${decimal(py)})"`
          : "";
        uses.push(`<use href="#${id}-s${placement.stamp}" x="${decimal(x)}" y="${decimal(y)}"${transform}/>`);
      }
    }
  }
  const rotate = angle ? `rotate(${decimal(angle)}) ` : "";
  return `<pattern id="${id}-tile" patternUnits="userSpaceOnUse" width="${decimal(width)}" height="${decimal(height)}" patternTransform="${rotate}scale(${scale})">${uses.join("")}</pattern>`;
}

/**
 * Legacy staggered-rows lattice fallback for saved phrasebooks that predate `layout.tile`: odd rows
 * shift by STAMP_ROW_STAGGER of a cell, each cell gets deterministic optical jitter wrapped mod n,
 * and row r, column c holds stamps[(3r + c) mod n].
 */
function latticeTilePattern(id: string, artwork: StampArtwork, scale: number): string {
  const { stamps, lattice: { cellWidth, cellHeight } } = artwork.layout;
  const count = stamps.length;
  const width = cellWidth * count;
  const height = cellHeight * count;
  // Stamps may overhang their cells (including jitter & tilt); neighbouring repeats draw the overhang across the seams.
  const maxDiag = Math.max(...stamps.map((stamp) => Math.hypot(stamp.width, stamp.height)));
  const reachX = Math.min(2, Math.ceil(maxDiag / cellWidth));
  const reachY = Math.min(2, Math.ceil(maxDiag / cellHeight));
  const uses: string[] = [];
  for (let row = -reachY; row < count + reachY; row++) {
    const rowShift = row & 1 ? cellWidth * STAMP_ROW_STAGGER : 0;
    for (let column = -reachX - 1; column < count + reachX; column++) {
      const index = (((row * 3 + column) % count) + count) % count;
      const stamp = stamps[index];
      const jitter = stampCellJitter(row, column, count);
      const cx = column * cellWidth + rowShift + cellWidth / 2 + jitter.dx * cellWidth;
      const cy = row * cellHeight + cellHeight / 2 + jitter.dy * cellHeight;
      const x = cx - stamp.width / 2;
      const y = cy - stamp.height / 2;
      const rad = (Math.abs(jitter.rot) * Math.PI) / 180;
      const halfW = (stamp.width * Math.cos(rad) + stamp.height * Math.sin(rad)) / 2;
      const halfH = (stamp.width * Math.sin(rad) + stamp.height * Math.cos(rad)) / 2;
      if (cx - halfW < width && cx + halfW > 0 && cy - halfH < height && cy + halfH > 0) {
        const transform = jitter.rot ? ` transform="rotate(${decimal(jitter.rot)} ${decimal(cx)} ${decimal(cy)})"` : "";
        uses.push(`<use href="#${id}-s${index}" x="${decimal(x)}" y="${decimal(y)}"${transform}/>`);
      }
    }
  }
  return `<pattern id="${id}-tile" patternUnits="userSpaceOnUse" width="${width}" height="${height}" patternTransform="scale(${scale})">${uses.join("")}</pattern>`;
}

/**
 * The tiled stamp pattern as one SVG `<pattern>` so the browser repeats it at a fixed cost.
 * Uses the packed diagonal tile when present and falls back to the staggered-rows lattice otherwise.
 */
export function renderStampTile({ requestId, color, artwork }: StampArt): string {
  const id = svgId("stamp-tile", requestId);
  const { stamps, tile } = artwork.layout;
  const tallest = Math.max(...stamps.map((stamp) => stamp.height));
  const scale = STAMP_DISPLAY_HEIGHT / tallest;
  const symbols = stamps.map((stamp, index) => `<g id="${id}-s${index}">${stampInk(id, color, stamp, index)}</g>`).join("");
  const pattern = tile ? diagonalTilePattern(id, stamps, tile, scale) : latticeTilePattern(id, artwork, scale);
  return `<svg class="stamp-tile" aria-hidden="true" focusable="false"><defs>${stampDefs(id, artwork, stamps.map((_, index) => index))}${symbols}`
    + `${pattern}</defs><rect width="100%" height="100%" fill="url(#${id}-tile)"/></svg>`;
}

/** The emblem stamp alone, fitted and centred in whatever box the owner gives the SVG. */
export function renderStampEmblem({ requestId, color, artwork }: StampArt): string {
  const id = svgId("stamp-emblem", requestId);
  const index = artwork.layout.emblem;
  const stamp = artwork.layout.stamps[index];
  return `<svg class="stamp-emblem" viewBox="0 0 ${stamp.width} ${stamp.height}" aria-hidden="true" focusable="false">`
    + `<defs>${stampDefs(id, artwork, [index])}</defs>${stampInk(id, color, stamp, index)}</svg>`;
}
