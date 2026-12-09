// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { ARTWORK_PALETTE } from "@catchphrase/card-schema";
import { renderStampEmblem, renderStampTile } from "../components/stamp-art";
import { renderBook } from "../components/book";
import { STAMP_ARTWORK } from "../stories/support/stamp-artwork";

const art = { requestId: "11111111-2222-4333-8444-555555555555", color: "green", artwork: STAMP_ARTWORK };
const { stamps, lattice: { cellWidth, cellHeight } } = STAMP_ARTWORK.layout;

function mount(html) {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

/** Instances in the pattern tile as { index, x, y } in sprite pixels. */
function instances(host) {
  return [...host.querySelectorAll("pattern use")].map((use) => ({
    index: Number(use.getAttribute("href").replace(/^.*-s/, "")),
    x: Number(use.getAttribute("x")),
    y: Number(use.getAttribute("y")),
  }));
}

describe("stamp lattice tile", () => {
  it("repeats every eight cells at the 100 px tallest-stamp scale", () => {
    const pattern = mount(renderStampTile(art)).querySelector("pattern");
    expect(Number(pattern.getAttribute("width"))).toBe(cellWidth * 8);
    expect(Number(pattern.getAttribute("height"))).toBe(cellHeight * 8);
    const transform = pattern.getAttribute("patternTransform") ?? pattern.getAttribute("patterntransform");
    expect(Number(transform.match(/^scale\(([\d.]+)\)$/)[1])).toBeCloseTo(100 / Math.max(...stamps.map((stamp) => stamp.height)), 10);
  });

  it("centres stamp (3r + c) mod 8 in each cell and shifts odd rows half a cell", () => {
    const placed = instances(mount(renderStampTile(art)));
    for (const [row, column] of [[0, 0], [0, 5], [1, 0], [1, 2], [3, 7], [6, 4]]) {
      const index = (row * 3 + column) % 8;
      const stamp = stamps[index];
      expect(placed).toContainEqual({
        index,
        x: column * cellWidth + (row % 2 ? cellWidth / 2 : 0) + (cellWidth - stamp.width) / 2,
        y: row * cellHeight + (cellHeight - stamp.height) / 2,
      });
    }
  });

  it("draws every stamp crossing a tile edge again on the opposite edge, so the repeat has no seams", () => {
    const width = cellWidth * 8;
    const height = cellHeight * 8;
    const placed = instances(mount(renderStampTile(art)));
    const has = (index, x, y) => placed.some((other) => other.index === index && other.x === x && other.y === y);
    for (const { index, x, y } of placed) {
      const stamp = stamps[index];
      if (x < 0) expect(has(index, x + width, y)).toBe(true);
      if (x + stamp.width > width) expect(has(index, x - width, y)).toBe(true);
      if (y < 0) expect(has(index, x, y + height)).toBe(true);
      if (y + stamp.height > height) expect(has(index, x, y - height)).toBe(true);
    }
  });

  it("inks each base with the palette colour shifted by the stamp's tint, and accents only where the layout has them", () => {
    const host = mount(renderStampTile({ ...art, color: "purple" }));
    const { base, accent } = ARTWORK_PALETTE.purple;
    stamps.forEach((stamp, index) => {
      const inks = [...host.querySelector(`g[id$="-s${index}"]`).querySelectorAll("rect")].map((rect) => rect.getAttribute("style"));
      expect(inks[0]).toBe(`fill:oklch(${(base.l + stamp.tint.lightness).toFixed(4)} ${base.c.toFixed(4)} ${(base.h + stamp.tint.hue).toFixed(2)})`);
      expect(inks.slice(1)).toEqual(stamp.accent ? [`fill:oklch(${accent.l.toFixed(4)} ${accent.c.toFixed(4)} ${accent.h.toFixed(2)})`] : []);
    });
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
