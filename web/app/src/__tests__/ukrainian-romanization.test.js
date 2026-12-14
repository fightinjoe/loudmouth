// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { ukrainianRomanization, ukrainianRomanizationRange } from "../js/ukrainian-romanization";
import { renderExplanations, renderSource } from "../components/phrase-breakdown";

describe("ukrainianRomanization (CMU 2010)", () => {
  it("transliterates word-initial vs non-initial positional letters", () => {
    expect(ukrainianRomanization("Євген")).toBe("Yevhen");
    expect(ukrainianRomanization("досьє")).toBe("dosie");
    expect(ukrainianRomanization("Їжак")).toBe("Yizhak");
    expect(ukrainianRomanization("Київ")).toBe("Kyiv");
    expect(ukrainianRomanization("Йосип")).toBe("Yosyp");
    expect(ukrainianRomanization("чай")).toBe("chai");
    expect(ukrainianRomanization("Юрій")).toBe("Yurii");
    expect(ukrainianRomanization("дякую")).toBe("diakuiu");
    expect(ukrainianRomanization("Ярослав")).toBe("Yaroslav");
    expect(ukrainianRomanization("м'ясо")).toBe("miaso");
  });

  it("handles Зг/зг, soft signs, apostrophes, uppercase, and non-Cyrillic preservation", () => {
    expect(ukrainianRomanization("Згорани")).toBe("Zghorany");
    expect(ukrainianRomanization("Розгін")).toBe("Rozghin");
    expect(ukrainianRomanization("ЗГОРАНИ")).toBe("ZGHORANY");
    expect(ukrainianRomanization("Чай, будь ласка.")).toBe("Chai, bud laska.");
    expect(ukrainianRomanization("сім’я і зʼїсти")).toBe("simia i zisty");
    expect(ukrainianRomanization("Нью-Йорк")).toBe("Niu-York");
    expect(ukrainianRomanization("Щиро дякую! 100 грн")).toBe("Shchyro diakuiu! 100 hrn");
    expect(ukrainianRomanization("КИЇВ")).toBe("KYIV");
    expect(ukrainianRomanization("Я люблю чай.")).toBe("Ya liubliu chai.");
  });

  it("returns undefined when no Cyrillic characters are present", () => {
    expect(ukrainianRomanization("Hello, world! 123")).toBeUndefined();
    expect(ukrainianRomanization("")).toBeUndefined();
  });

  it("transliterates UTF-16 slices while preserving surrounding word context", () => {
    const sentence = "Учора вода була теплою.";
    expect(ukrainianRomanizationRange(sentence, 0, 16)).toBe("Uchora voda bula ");
    expect(ukrainianRomanizationRange(sentence, 16, 23)).toBe("teploiu.");
    // Mid-word slice keeps non-initial transliteration for 'я' -> 'ia' rather than 'ya'.
    expect(ukrainianRomanizationRange("м'ясо", 2, 5)).toBe("iaso");
  });
});

describe("phrase-breakdown Ukrainian romanization display", () => {
  it("replaces Cyrillic with romanized text across source, chunk target, word, and example cards", () => {
    const phraseCard = {
      type: "phrase",
      lang: "uk",
      text: "Учора вода була теплою.",
      translation: "The water was warm yesterday.",
      romanization: "Uchora voda bula teploiu.",
    };
    const wordCard = {
      type: "word",
      lang: "uk",
      text: "теплий",
      translation: "warm",
      partOfSpeech: "adjective",
      senseKey: "warm",
      romanization: "teplyi",
    };
    const chunk = {
      start: 16,
      end: 23,
      text: "теплою.",
      gloss: "warm",
      role: "instrumental adjective complement",
      explanation: "Describes the past state of the water.",
      words: [{ card: wordCard }],
      target: {
        kind: "chunk",
        card: {
          type: "chunk",
          lang: "uk",
          text: "теплою.",
          translation: "warm",
          role: "instrumental adjective complement",
          explanation: "Describes the past state of the water.",
          source: {
            snapshot: { lang: "uk", text: phraseCard.text, translation: phraseCard.translation },
            span: { start: 16, end: 23 },
          },
        },
      },
      examples: [
        { text: "Кава була гарячою.", translation: "The coffee was hot." },
      ],
    };
    const slice = {
      status: "ready",
      entry: { key: "k1", cardId: "c1", card: phraseCard, sources: [] },
      deck: null,
      showEnglish: true,
      showReadings: true,
      readingDisplay: "romanization",
      selectedIndex: 0,
      breakdown: { chunks: [chunk] },
      targets: {},
    };

    const container = document.createElement("div");
    container.innerHTML = renderSource(slice) + renderExplanations(slice, [chunk]);
    // Every target card replaces Cyrillic with romanization and shows no duplicate reading line.
    const targets = [...container.querySelectorAll(".card-term-target")].map((el) => el.textContent);
    expect(targets).toEqual([
      "Uchora voda bula teploiu.",
      "teploiu.",
      "teplyi",
      "Kava bula hariachoiu.",
    ]);
    expect(container.querySelector(".details-phrase-part").textContent).toBe("teploiu.");
    expect(container.querySelectorAll(".card-term-reading")).toHaveLength(0);
  });

  it("keeps Cyrillic when readingDisplay is reading", () => {
    const phraseCard = {
      type: "phrase",
      lang: "uk",
      text: "Чай, будь ласка.",
      translation: "Tea, please.",
    };
    const wordCard = {
      type: "word",
      lang: "uk",
      text: "чай",
      translation: "tea",
      partOfSpeech: "noun",
      senseKey: "tea",
    };
    const chunk = {
      start: 0,
      end: 3,
      text: "Чай",
      gloss: "tea",
      role: "Noun",
      explanation: "The drink requested.",
      words: [{ card: wordCard }],
      target: { kind: "word", index: 0 },
      examples: [
        { text: "Щиро дякую!", translation: "Thank you very much!" },
      ],
    };
    const slice = {
      status: "ready",
      entry: { key: "k1", cardId: "c1", card: phraseCard, sources: [] },
      deck: null,
      showEnglish: true,
      showReadings: true,
      readingDisplay: "reading",
      selectedIndex: 0,
      breakdown: { chunks: [chunk] },
      targets: {},
    };

    const container = document.createElement("div");
    container.innerHTML = renderSource(slice) + renderExplanations(slice, [chunk]);
    const targets = [...container.querySelectorAll(".card-term-target")].map((el) => el.textContent);
    expect(targets).toEqual(["Чай, будь ласка.", "чай", "Щиро дякую!"]);
    expect(container.querySelectorAll(".card-term-reading")).toHaveLength(0);
  });
});
