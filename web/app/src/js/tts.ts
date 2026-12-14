import type { Lang, ReadingToken } from "@catchphrase/card-schema";

export const ttsAvailable = typeof window !== "undefined" && "speechSynthesis" in window;

const LANG_MAP: Partial<Record<Lang, string>> = {
  zh: "zh-CN",
  ja: "ja-JP",
  uk: "uk-UA",
  fr: "fr-FR",
  "es-ES": "es-ES",
  "es-419": "es-MX",
};

/**
 * Replaces any active speech with these utterances, in order. The browser
 * queues them natively, so a conversation plays line by line.
 */
export function speakAll(texts: readonly string[], lang: Lang): void {
  if (!ttsAvailable) return;
  cancel();
  for (const text of texts) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = LANG_MAP[lang] ?? lang;
    window.speechSynthesis.speak(utterance);
  }
}

/** Speaks text with the browser Web Speech API when it is available. */
export function speak(text: string, lang: Lang): void {
  speakAll([text], lang);
}

/** Returns the text that should be spoken for target-language content. */
export function ttsText(
  { lang, text, reading }: { lang: Lang; text: string; reading?: readonly ReadingToken[] },
): string {
  if (lang === "ja" && reading) {
    return reading.map(([base, annotation]) => annotation || base).join("");
  }
  return text;
}

/** Cancels the active browser utterance when present. */
export function cancel(): void {
  if (ttsAvailable) window.speechSynthesis.cancel();
}
