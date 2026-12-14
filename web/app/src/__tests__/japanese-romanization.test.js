// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  japaneseRomanization,
  japaneseRomanizationRange,
  kanaToRomaji,
} from "../js/japanese-romanization";
import { renderCardRow } from "../components/card";
import { renderExplanations, renderSource } from "../components/phrase-breakdown";

describe("japanese-romanization", () => {
  it("converts hiragana, katakana, digraphs, sokuon, macrons, syllabic n, and particles", () => {
    expect(kanaToRomaji("それを")).toBe("sore o");
    expect(kanaToRomaji("それを", { capitalize: true })).toBe("Sore o");
    expect(kanaToRomaji("ふたつ")).toBe("futatsu");
    expect(kanaToRomaji("おねがいします。")).toBe("onegaishimasu.");
    expect(kanaToRomaji("ビーガン")).toBe("bīgan");
    expect(kanaToRomaji("まっちゃ")).toBe("matcha");
    expect(kanaToRomaji("きっぷ")).toBe("kippu");
    expect(kanaToRomaji("きんえん")).toBe("kin'en");
    expect(kanaToRomaji("しんよう")).toBe("shin'you");
    expect(kanaToRomaji("はい")).toBe("hai");
    expect(kanaToRomaji("これは")).toBe("kore wa");
    expect(kanaToRomaji("えきへ")).toBe("eki e");
    expect(kanaToRomaji("パーティー")).toBe("pātī");
  });

  it("romanizes reading-aligned slices and preserves kanji reading semantics", () => {
    const screenshotSnapshot = {
      lang: "ja",
      text: "それを2つ お願いします。",
      translation: "I'll take two of those, please.",
      reading: [
        ["それを", null],
        ["2つ", "ふたつ"],
        [" お", null],
        ["願", "ねが"],
        ["いします。", null],
      ],
      romanization: "Sore o futatsu onegai shimasu.",
    };
    expect(japaneseRomanizationRange(screenshotSnapshot, 0, 3, { capitalize: true })).toBe("Sore o");
    expect(japaneseRomanizationRange(screenshotSnapshot, 0, 3)).toBe("sore o");
    expect(japaneseRomanizationRange(screenshotSnapshot, 3, 5)).toBe("futatsu");
    expect(japaneseRomanizationRange(screenshotSnapshot, 6, 13)).toBe("onegaishimasu.");

    // Kanji reading for 母 (はは) must stay haha rather than turning final は into wa.
    const mother = { lang: "ja", text: "母", translation: "mother", reading: [["母", "はは"]] };
    expect(japaneseRomanization(mother)).toBe("haha");

    // Cutting across a multi-character kanji reading token returns undefined instead of leaking ruby.
    const cut = { lang: "ja", text: "肉も魚", translation: "meat and fish", reading: [["肉も", "にくも"], ["魚", "さかな"]] };
    expect(japaneseRomanizationRange(cut, 0, 1)).toBeUndefined();
    expect(japaneseRomanizationRange(cut, 2, 3)).toBe("sakana");

    // Unannotated kanji returns undefined.
    const unannotated = { lang: "ja", text: "肉も", translation: "meat too" };
    expect(japaneseRomanizationRange(unannotated, 0, 2)).toBeUndefined();
  });
});

describe("Japanese romanization in breakdown and saved chunks", () => {
  const snapshot = {
    lang: "ja",
    text: "それを2つ お願いします。",
    translation: "I'll take two of those, please.",
    reading: [
      ["それを", null],
      ["2つ", "ふたつ"],
      [" お", null],
      ["願", "ねが"],
      ["いします。", null],
    ],
    romanization: "Sore o futatsu onegai shimasu.",
  };

  const chunks = [
    {
      start: 0,
      end: 3,
      text: "それを",
      gloss: "that (object)",
      role: "direct object marker",
      explanation: "Marks what is requested.",
      words: [
        {
          card: {
            type: "word",
            lang: "ja",
            text: "それ",
            translation: "that",
            partOfSpeech: "pronoun",
            senseKey: "that",
            reading: [["それ", null]],
            romanization: "sore",
          },
        },
        {
          card: {
            type: "word",
            lang: "ja",
            text: "を",
            translation: "object marker",
            partOfSpeech: "particle",
            senseKey: "object-marker",
            reading: [["を", null]],
            romanization: "o",
          },
        },
      ],
      target: {
        kind: "chunk",
        card: {
          type: "chunk",
          lang: "ja",
          text: "それを",
          translation: "that (object)",
          role: "direct object marker",
          explanation: "Marks what is requested.",
          source: { snapshot, span: { start: 0, end: 3 } },
        },
      },
      examples: [
        {
          text: "お茶をください。",
          translation: "Tea, please.",
          reading: [["お茶", "おちゃ"], ["をください。", null]],
          romanization: "Ocha o kudasai.",
        },
      ],
    },
    {
      start: 3,
      end: 5,
      text: "2つ",
      gloss: "two",
      role: "counter",
      explanation: "Counts two items.",
      words: [],
      target: {
        kind: "chunk",
        card: {
          type: "chunk",
          lang: "ja",
          text: "2つ",
          translation: "two",
          role: "counter",
          explanation: "Counts two items.",
          source: { snapshot, span: { start: 3, end: 5 } },
        },
      },
    },
    {
      start: 6,
      end: 13,
      text: "お願いします。",
      gloss: "please",
      role: "polite request",
      explanation: "Polite request formula.",
      words: [],
      target: {
        kind: "chunk",
        card: {
          type: "chunk",
          lang: "ja",
          text: "お願いします。",
          translation: "please",
          role: "polite request",
          explanation: "Polite request formula.",
          source: { snapshot, span: { start: 6, end: 13 } },
        },
      },
    },
  ];

  it("replaces Japanese script with romaji across source phrase, chunk target, words, and examples in romanization mode", () => {
    const baseSlice = {
      entry: { key: "k1", cardId: "c1", card: { type: "phrase", ...snapshot }, sources: [] },
      deck: null,
      showEnglish: true,
      showReadings: true,
      readingDisplay: "romanization",
      selectedIndex: 0,
      targets: {},
    };

    const loadingEl = document.createElement("div");
    loadingEl.innerHTML = renderSource({ ...baseSlice, status: "loading", breakdown: null, error: null });
    expect(loadingEl.querySelector(".card-term-target").textContent).toBe("Sore o futatsu onegai shimasu.");
    expect(loadingEl.querySelectorAll(".card-term-reading")).toHaveLength(0);

    const readySlice = { ...baseSlice, status: "ready", breakdown: { chunks }, error: null };
    const readyEl = document.createElement("div");
    readyEl.innerHTML = renderSource(readySlice) + renderExplanations(readySlice, [chunks[0]]);

    const parts = [...readyEl.querySelectorAll(".details-phrase-part")].map((el) => el.textContent);
    expect(parts).toEqual(["Sore o", "futatsu", "onegaishimasu."]);
    expect(readyEl.querySelector(".details-source-card .card-term-target").textContent)
      .toBe("Sore o futatsu onegaishimasu.");
    expect(readyEl.querySelectorAll(".card-term-reading")).toHaveLength(0);

    const cardTargets = [...readyEl.querySelectorAll(".card-term-target")].map((el) => el.textContent);
    expect(cardTargets).toEqual([
      "Sore o futatsu onegaishimasu.",
      "sore o",
      "sore",
      "o",
      "Ocha o kudasai.",
    ]);
  });

  it("keeps Japanese script and ruby in native reading mode", () => {
    const readySlice = {
      status: "ready",
      entry: { key: "k1", cardId: "c1", card: { type: "phrase", ...snapshot }, sources: [] },
      deck: null,
      showEnglish: true,
      showReadings: true,
      readingDisplay: "reading",
      selectedIndex: 0,
      breakdown: { chunks },
      targets: {},
    };
    const el = document.createElement("div");
    el.innerHTML = renderSource(readySlice) + renderExplanations(readySlice, [chunks[0]]);
    expect(el.querySelector(".details-chunk-target .card-term-target").textContent).toBe("それを");
    expect(el.querySelector(".details-source-card ruby rt").textContent).toBe("ふたつ");
  });

  it("renders a saved Japanese Chunk card in romaji when readingDisplay is romanization", () => {
    const chunkEntry = {
      key: "ja-chunk-1",
      cardId: "ja-chunk-card-1",
      card: chunks[0].target.card,
      sources: [],
    };
    const el = document.createElement("div");
    el.innerHTML = renderCardRow(chunkEntry, "romanization");
    expect(el.querySelector(".source-context").textContent).toBe("Sore o futatsu onegaishimasu.");
    expect(el.querySelector(".source-context mark").textContent).toBe("Sore o");
    expect(el.querySelectorAll(".card-term-reading")).toHaveLength(0);
  });
});
