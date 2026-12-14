import type { Lang } from "@catchphrase/card-schema";

export const LANG_FLAGS = {
  zh: "🇨🇳",
  ja: "🇯🇵",
  ko: "🇰🇷",
  es: "🇪🇸",
  "es-ES": "🇪🇸",
  "es-419": "🌎",
  cs: "🇨🇿",
  uk: "🇺🇦",
  fr: "🇫🇷",
  de: "🇩🇪",
  pt: "🇵🇹",
  it: "🇮🇹",
  ru: "🇷🇺",
} as const;

export const LANG_NAMES = {
  zh: "Chinese",
  ja: "Japanese",
  ko: "Korean",
  es: "Spanish",
  "es-ES": "Spanish (Spain)",
  "es-419": "Spanish (Latin America)",
  cs: "Czech",
  uk: "Ukrainian",
  fr: "French",
  de: "German",
  pt: "Portuguese",
  it: "Italian",
  ru: "Russian",
} as const satisfies Record<keyof typeof LANG_FLAGS, string>;

export type LanguageCode = keyof typeof LANG_FLAGS;

/** Languages accepted by the v2 content schema (including legacy `es`). */
export const CONTENT_LANGUAGES = ["zh", "ja", "es", "es-ES", "es-419", "cs", "uk", "fr"] as const satisfies readonly Lang[];

const ACTIVE_PICKER_LANGUAGES = ["zh", "ja", "es-ES", "es-419", "cs", "uk", "fr"] as const satisfies readonly Lang[];

/** Active languages offered in the creation language picker, sorted by display name. */
export const PICKER_LANGUAGES: readonly Lang[] = [...ACTIVE_PICKER_LANGUAGES]
  .sort((a, b) => LANG_NAMES[a].localeCompare(LANG_NAMES[b]));

export function isContentLanguage(value: unknown): value is Lang {
  return typeof value === "string" && CONTENT_LANGUAGES.some((lang) => lang === value);
}

export function isPickerLanguage(value: unknown): value is Lang {
  return typeof value === "string" && PICKER_LANGUAGES.some((lang) => lang === value);
}
