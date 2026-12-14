import type { Lang } from "@catchphrase/card-schema";

export const SCRIPT_READING_OPTIONS = ["Yes", "No"] as const;

const SCRIPT_READING_QUESTIONS: Partial<Record<Lang, string>> = {
  ja: "Can you read Hiragana and Katakana?",
  uk: "Can you read Cyrillic?",
};

const SCRIPT_READING_LABELS = new Set<string>(Object.values(SCRIPT_READING_QUESTIONS));

export function scriptReadingQuestionFor(lang: Lang): string | undefined {
  return SCRIPT_READING_QUESTIONS[lang];
}

export function isScriptReadingQuestion(label: string): boolean {
  return SCRIPT_READING_LABELS.has(label);
}
