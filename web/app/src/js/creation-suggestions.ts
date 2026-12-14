import type { Lang } from "@catchphrase/card-schema";

const DEFAULT_SUGGESTION_LANGUAGE: Lang = "ja";

const SUGGESTIONS_BY_LANGUAGE: Readonly<Record<Lang, readonly string[]>> = {
  ja: [
    "Vegan dining in Tokyo",
    "Salsa dancing in Tokyo",
    "Help with a medical issue",
    "Hiking in the Japanese Alps",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Tokyo",
    "Checking into a hotel",
  ],
  zh: [
    "Vegan dining in Taipei",
    "Salsa dancing in Taipei",
    "Help with a medical issue",
    "Hiking in Taroko Gorge",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Taipei",
    "Checking into a hotel",
  ],
  fr: [
    "Vegan dining in Paris",
    "Salsa dancing in Paris",
    "Help with a medical issue",
    "Surf vacation in Biarritz",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Paris",
    "Checking into a hotel",
  ],
  "es-ES": [
    "Vegan dining in Madrid",
    "Salsa dancing in Madrid",
    "Help with a medical issue",
    "Surf vacation in San Sebastián",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Barcelona",
    "Checking into a hotel",
  ],
  "es-419": [
    "Vegan dining in Mexico City",
    "Salsa dancing in Mexico City",
    "Help with a medical issue",
    "Surf vacation in Costa Rica",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Oaxaca",
    "Checking into a hotel",
  ],
  es: [
    "Vegan dining in Mexico City",
    "Salsa dancing in Mexico City",
    "Help with a medical issue",
    "Surf vacation in Costa Rica",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Oaxaca",
    "Checking into a hotel",
  ],
  cs: [
    "Vegan dining in Prague",
    "Salsa dancing in Prague",
    "Help with a medical issue",
    "Hiking in Bohemian Switzerland",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Prague",
    "Checking into a hotel",
  ],
  uk: [
    "Vegan dining in Kyiv",
    "Salsa dancing in Kyiv",
    "Help with a medical issue",
    "Hiking in the Carpathians",
    "Ticketing and seating for a performance",
    "Dinner with the in-laws",
    "Shopping at a street market in Lviv",
    "Checking into a hotel",
  ],
};

export function suggestionsForLanguage(lang?: Lang): readonly string[] {
  return SUGGESTIONS_BY_LANGUAGE[lang ?? DEFAULT_SUGGESTION_LANGUAGE];
}

export const CREATION_SUGGESTIONS: readonly string[] = suggestionsForLanguage(DEFAULT_SUGGESTION_LANGUAGE);
