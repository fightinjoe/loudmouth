// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { ARTWORK_PALETTE, STAMP_PALETTE, STAMP_PALETTE_COLORS } from "@catchphrase/card-schema";
import {
  STAMP_DISPLAY_HEIGHT,
  STAMP_ROW_STAGGER,
  renderStampEmblem,
  renderStampTile,
  stampBaseOklch,
  stampCellJitter,
  stampInks,
} from "../components/stamp-art";
import { renderBook } from "../components/book";
import { STAMP_ARTWORK } from "../stories/support/stamp-artwork";

const art = { requestId: "11111111-2222-4333-8444-555555555555", color: "green", artwork: STAMP_ARTWORK };
const { stamps, lattice: { cellWidth, cellHeight }, tile } = STAMP_ARTWORK.layout;
const legacyArt = {
  ...art,
  artwork: {
    ...STAMP_ARTWORK,
    layout: {
      version: STAMP_ARTWORK.layout.version,
      emblem: STAMP_ARTWORK.layout.emblem,
      lattice: STAMP_ARTWORK.layout.lattice,
      stamps: STAMP_ARTWORK.layout.stamps,
    },
  },
};

function mount(html) {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

const round2 = (value) => Math.round(value * 100) / 100;

/** Instances in the pattern tile as { index, x, y, rot } in sprite pixels. */
function instances(host) {
  return [...host.querySelectorAll("pattern use")].map((use) => {
    const transform = use.getAttribute("transform") ?? "";
    const match = transform.match(/^rotate\(([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\)$/);
    return {
      index: Number(use.getAttribute("href").replace(/^.*-s/, "")),
      x: Number(use.getAttribute("x")),
      y: Number(use.getAttribute("y")),
      rot: match ? Number(match[1]) : 0,
      cx: match ? Number(match[2]) : null,
      cy: match ? Number(match[3]) : null,
    };
  });
}

describe("stamp diagonal tile", () => {
  it("renders the packed 1× diagonal tile at 88 px tallest-stamp scale with a 16° pattern rotation", () => {
    expect(STAMP_DISPLAY_HEIGHT).toBe(88);
    const pattern = mount(renderStampTile(art)).querySelector("pattern");
    expect(Number(pattern.getAttribute("width"))).toBe(tile.width);
    expect(Number(pattern.getAttribute("height"))).toBe(tile.height);
    const transform = pattern.getAttribute("patternTransform") ?? pattern.getAttribute("patterntransform");
    const match = transform.match(/^rotate\(([-\d.]+)\) scale\(([\d.]+)\)$/);
    expect(match).not.toBeNull();
    expect(Number(match[1])).toBe(16);
    expect(Number(match[2])).toBeCloseTo(88 / Math.max(...stamps.map((stamp) => stamp.height)), 10);
  });

  it("places every stamp once per period and wraps edge overhangs seamlessly onto the opposite edge", () => {
    const placed = instances(mount(renderStampTile(art)));
    for (const entry of tile.placements) {
      const stamp = stamps[entry.stamp];
      expect(placed).toContainEqual({
        index: entry.stamp,
        x: round2(entry.x - stamp.width / 2),
        y: round2(entry.y - stamp.height / 2),
        rot: entry.rotation ? round2(entry.rotation) : 0,
        cx: entry.rotation ? round2(entry.x) : null,
        cy: entry.rotation ? round2(entry.y) : null,
      });
    }
    const has = (index, x, y, rot) => placed.some(
      (other) => other.index === index && Math.abs(other.x - x) < 0.02 && Math.abs(other.y - y) < 0.02 && other.rot === rot,
    );
    for (const { index, x, y, rot } of placed) {
      const stamp = stamps[index];
      const rad = (Math.abs(rot) * Math.PI) / 180;
      const halfW = (stamp.width * Math.cos(rad) + stamp.height * Math.sin(rad)) / 2;
      const halfH = (stamp.width * Math.sin(rad) + stamp.height * Math.cos(rad)) / 2;
      const cx = x + stamp.width / 2;
      const cy = y + stamp.height / 2;
      if (cx - halfW < 0) expect(has(index, x + tile.width, y, rot)).toBe(true);
      if (cx + halfW > tile.width) expect(has(index, x - tile.width, y, rot)).toBe(true);
      if (cy - halfH < 0) expect(has(index, x, y + tile.height, rot)).toBe(true);
      if (cy + halfH > tile.height) expect(has(index, x, y - tile.height, rot)).toBe(true);
    }
  });
});

describe("stamp lattice tile (legacy fallback)", () => {
  it("repeats every eight cells at the 88 px tallest-stamp scale when layout.tile is absent", () => {
    expect(STAMP_DISPLAY_HEIGHT).toBe(88);
    expect(STAMP_ROW_STAGGER).toBe(0.29);
    const pattern = mount(renderStampTile(legacyArt)).querySelector("pattern");
    expect(Number(pattern.getAttribute("width"))).toBe(cellWidth * 8);
    expect(Number(pattern.getAttribute("height"))).toBe(cellHeight * 8);
    const transform = pattern.getAttribute("patternTransform") ?? pattern.getAttribute("patterntransform");
    expect(Number(transform.match(/^scale\(([\d.]+)\)$/)[1])).toBeCloseTo(88 / Math.max(...stamps.map((stamp) => stamp.height)), 10);
  });

  it("places stamp (3r + c) mod 8 with 29% odd-row stagger and deterministic subtle optical jitter", () => {
    const placed = instances(mount(renderStampTile(legacyArt)));
    for (const [row, column] of [[0, 0], [0, 5], [1, 0], [1, 2], [3, 7], [6, 4]]) {
      const index = (row * 3 + column) % 8;
      const stamp = stamps[index];
      const jitter = stampCellJitter(row, column, 8);
      expect(Math.abs(jitter.dx)).toBeLessThanOrEqual(0.04);
      expect(Math.abs(jitter.dy)).toBeLessThanOrEqual(0.04);
      expect(Math.abs(jitter.rot)).toBeLessThanOrEqual(4.5);
      const cx = column * cellWidth + (row % 2 ? cellWidth * STAMP_ROW_STAGGER : 0) + cellWidth / 2 + jitter.dx * cellWidth;
      const cy = row * cellHeight + cellHeight / 2 + jitter.dy * cellHeight;
      expect(placed).toContainEqual({
        index,
        x: round2(cx - stamp.width / 2),
        y: round2(cy - stamp.height / 2),
        rot: jitter.rot ? round2(jitter.rot) : 0,
        cx: jitter.rot ? round2(cx) : null,
        cy: jitter.rot ? round2(cy) : null,
      });
    }
  });

  it("wraps cell jitter mod stamp count so opposite tile edges get identical offsets and tilts", () => {
    for (const [row, column] of [[-1, -2], [0, 7], [3, 5]]) {
      expect(stampCellJitter(row, column, 8)).toEqual(stampCellJitter(row + 8, column, 8));
      expect(stampCellJitter(row, column, 8)).toEqual(stampCellJitter(row, column + 8, 8));
      expect(stampCellJitter(row, column, 8)).toEqual(stampCellJitter(row - 8, column - 8, 8));
    }
  });

  it("draws every stamp crossing a tile edge again on the opposite edge, so the repeat has no seams", () => {
    const width = cellWidth * 8;
    const height = cellHeight * 8;
    const placed = instances(mount(renderStampTile(legacyArt)));
    const has = (index, x, y, rot) => placed.some(
      (other) => other.index === index && Math.abs(other.x - x) < 0.02 && Math.abs(other.y - y) < 0.02 && other.rot === rot,
    );
    for (const { index, x, y, rot } of placed) {
      const stamp = stamps[index];
      const rad = (Math.abs(rot) * Math.PI) / 180;
      const halfW = (stamp.width * Math.cos(rad) + stamp.height * Math.sin(rad)) / 2;
      const halfH = (stamp.width * Math.sin(rad) + stamp.height * Math.cos(rad)) / 2;
      const cx = x + stamp.width / 2;
      const cy = y + stamp.height / 2;
      if (cx - halfW < 0) expect(has(index, x + width, y, rot)).toBe(true);
      if (cx + halfW > width) expect(has(index, x - width, y, rot)).toBe(true);
      if (cy - halfH < 0) expect(has(index, x, y + height, rot)).toBe(true);
      if (cy + halfH > height) expect(has(index, x, y - height, rot)).toBe(true);
    }
  });

  it("inks each base with print-ink lightness depth, hue swing, and gamut fit, and accents only where the layout has them", () => {
    const host = mount(renderStampTile({ ...art, color: "purple" }));
    const { accent } = ARTWORK_PALETTE.purple;
    const baseLightnesses = [];
    stamps.forEach((stamp, index) => {
      const inks = [...host.querySelector(`g[id$="-s${index}"]`).querySelectorAll("rect")].map((rect) => rect.getAttribute("style"));
      const expected = stampInks("purple", stamp);
      expect(inks[0]).toBe(`fill:${expected.base}`);
      expect(inks.slice(1)).toEqual(stamp.accent ? [`fill:oklch(${accent.l.toFixed(4)} ${accent.c.toFixed(4)} ${accent.h.toFixed(2)})`] : []);
      baseLightnesses.push(stampBaseOklch("purple", stamp).l);
    });
    // Expanded lightness spread creates clear separation between airy and anchor stamps (> 0.15 across the sheet).
    expect(Math.max(...baseLightnesses) - Math.min(...baseLightnesses)).toBeGreaterThan(0.15);
  });

  it("supports every Expanded (9) editorial palette color with valid sRGB-fitted OKLCH inks", () => {
    for (const color of STAMP_PALETTE_COLORS) {
      const host = mount(renderStampTile({ ...art, color }));
      const { accent } = STAMP_PALETTE[color];
      const inks = [...host.querySelector('g[id$="-s1"]').querySelectorAll("rect")].map((rect) => rect.getAttribute("style"));
      expect(inks[0]).toMatch(/^fill:oklch\(0\.\d{4} 0\.\d{4} \d+\.\d{2}\)$/);
      expect(inks[1]).toBe(`fill:oklch(${accent.l.toFixed(4)} ${accent.c.toFixed(4)} ${accent.h.toFixed(2)})`);
    }
  });

  it("cuts every mask from the one sprite at its slot", () => {
    const host = mount(renderStampTile(art));
    expect(host.querySelectorAll("image")).toHaveLength(1);
    stamps.forEach((stamp, index) => {
      const offset = (name) => {
        const use = host.querySelector(`mask[id$="-${name}${index}"] use`);
        return use && { x: -Number(use.getAttribute("x")), y: -Number(use.getAttribute("y")) };
      };
      expect(offset("b")).toEqual(stamp.base);
      expect(offset("a")).toEqual(stamp.accent);
    });
  });

  it("keeps ids unique per surface and safe for any stored request id", () => {
    const hostile = mount(renderStampTile({ ...art, requestId: 'a") url(#x' }) + renderStampEmblem({ ...art, requestId: 'a") url(#x' }));
    const ids = [...hostile.querySelectorAll("[id]")].map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^[A-Za-z0-9_-]+$/.test(id))).toBe(true);
  });
});

describe("library thumbnail", () => {
  const deck = { id: "d1", name: "Surf trip", lang: "es" };
  const thumbnail = (illustration) => mount(renderBook({ deck: { ...deck, illustration }, subtitle: "" })).querySelector(".nav-book-thumbnail");
  const request = { kind: "stamps", requestId: art.requestId, color: "green", stamps: [] };

  it("shows only the emblem stamp, fitted by its own view box, for ready stamp artwork", () => {
    const emblem = STAMP_ARTWORK.layout.stamps[STAMP_ARTWORK.layout.emblem];
    const box = thumbnail({ ...request, state: "ready", artwork: STAMP_ARTWORK });
    expect(box.dataset.artwork).toBe("stamps");
    expect(box.querySelector("img")).toBeNull();
    const svg = box.querySelector("svg.stamp-emblem");
    expect(svg.getAttribute("viewBox") ?? svg.getAttribute("viewbox")).toBe(`0 0 ${emblem.width} ${emblem.height}`);
    expect(svg.querySelectorAll("mask")).toHaveLength(emblem.accent ? 2 : 1);
    const other = thumbnail({ ...request, state: "ready", artwork: { ...STAMP_ARTWORK, layout: { ...STAMP_ARTWORK.layout, emblem: 1 } } });
    expect(other.querySelectorAll("mask")).toHaveLength(2);
    expect(other.querySelector("svg").getAttribute("viewBox") ?? other.querySelector("svg").getAttribute("viewbox"))
      .toBe(`0 0 ${stamps[1].width} ${stamps[1].height}`);
  });

  it("keeps the frog fallback while stamp artwork is pending or failed, and the image for a saved watercolor", () => {
    for (const state of ["pending", "failed"]) {
      const box = thumbnail({ ...request, state });
      expect(box.dataset.artwork).toBeUndefined();
      expect(box.children).toHaveLength(0);
    }
    const watercolor = thumbnail({ requestId: "w", prompt: "A watercolor.", state: "ready", image: { dataUrl: "data:image/png;base64,aGVsbG8=" } });
    expect(watercolor.dataset.artwork).toBeUndefined();
    expect(watercolor.querySelector("img.nav-book-art").getAttribute("src")).toBe("data:image/png;base64,aGVsbG8=");
  });
});
