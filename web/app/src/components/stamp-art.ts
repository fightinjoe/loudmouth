import { ARTWORK_PALETTE } from "@catchphrase/card-schema";
import type { ArtworkColor, OklchColor, SpriteSlot, StampArtwork, StampPlacement } from "@catchphrase/card-schema";
import { escapeHTML } from "../js/utils";

/** Displayed height of the tallest stamp, in CSS px; every stamp shares the one scale. */
export const STAMP_DISPLAY_HEIGHT = 78;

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

/** A ready stamp illustration's rendering inputs. */
export interface StampArt {
  requestId: string;
  color: ArtworkColor;
  artwork: StampArtwork;
}

const decimal = (value: number): string => String(Math.round(value * 100) / 100);
const oklch = ({ l, c, h }: OklchColor): string => `oklch(${l.toFixed(4)} ${c.toFixed(4)} ${h.toFixed(2)})`;

/** The stamp's base ink, shifted by its own tint, and the palette's shared accent ink. */
export function stampInks(color: ArtworkColor, stamp: StampPlacement): { base: string; accent: string } {
  const { base, accent } = ARTWORK_PALETTE[color];
  return {
    base: oklch({ l: base.l + stamp.tint.lightness, c: base.c, h: base.h + stamp.tint.hue }),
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
function stampInk(id: string, color: ArtworkColor, stamp: StampPlacement, index: number): string {
  const inks = stampInks(color, stamp);
  const ink = (name: string, fill: string): string =>
    `<rect width="${stamp.width}" height="${stamp.height}" mask="url(#${id}-${name}${index})" style="fill:${fill}"/>`;
  return ink("b", inks.base) + (stamp.accent ? ink("a", inks.accent) : "");
}

/**
 * The staggered stamp lattice as one SVG pattern: odd rows shift by STAMP_ROW_STAGGER of a cell,
 * each cell gets deterministic subtle optical jitter wrapped mod n, and the stamp in row r,
 * column c is stamps[(3r + c) mod n], so the pattern repeats every n cells across and n rows down.
 * The browser repeats the tile, so it fills any size at a fixed cost.
 */
export function renderStampTile({ requestId, color, artwork }: StampArt): string {
  const id = svgId("stamp-tile", requestId);
  const { stamps, lattice: { cellWidth, cellHeight } } = artwork.layout;
  const count = stamps.length;
  const width = cellWidth * count;
  const height = cellHeight * count;
  const tallest = Math.max(...stamps.map((stamp) => stamp.height));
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
  const symbols = stamps.map((stamp, index) => `<g id="${id}-s${index}">${stampInk(id, color, stamp, index)}</g>`).join("");
  return `<svg class="stamp-tile" aria-hidden="true" focusable="false"><defs>${stampDefs(id, artwork, stamps.map((_, index) => index))}${symbols}`
    + `<pattern id="${id}-tile" patternUnits="userSpaceOnUse" width="${width}" height="${height}" patternTransform="scale(${STAMP_DISPLAY_HEIGHT / tallest})">${uses.join("")}</pattern>`
    + `</defs><rect width="100%" height="100%" fill="url(#${id}-tile)"/></svg>`;
}

/** The emblem stamp alone, fitted and centred in whatever box the owner gives the SVG. */
export function renderStampEmblem({ requestId, color, artwork }: StampArt): string {
  const id = svgId("stamp-emblem", requestId);
  const index = artwork.layout.emblem;
  const stamp = artwork.layout.stamps[index];
  return `<svg class="stamp-emblem" viewBox="0 0 ${stamp.width} ${stamp.height}" aria-hidden="true" focusable="false">`
    + `<defs>${stampDefs(id, artwork, [index])}</defs>${stampInk(id, color, stamp, index)}</svg>`;
}
