import { db, getCards, getGroups, getStarredByLang } from "../js/db";
import { isContentLanguage } from "../js/lang";
import { DEFAULT_MODE } from "../js/modes";
import type { ContentLoadResult, SystemLanguageDeck } from "./content-pane";

/**
 * Loads a durable phrasebook or synthesizes the read-only language Starred cards
 * view. Entry order is already authoritative in the persistence queries.
 */
export async function loadDeckData(deckId: string | null): Promise<ContentLoadResult> {
  if (!deckId) return { deck: null, cards: [], groups: [] };

  if (deckId.startsWith("lang:")) {
    const lang = deckId.slice("lang:".length);
    if (!isContentLanguage(lang)) return { deck: null, cards: [], groups: [] };
    const { entries, groups } = await getStarredByLang(lang);
    const deck: SystemLanguageDeck = {
      id: `lang:${lang}`,
      name: "Starred cards",
      lang,
      mode: DEFAULT_MODE,
      order: "default",
      readingDisplay: "reading",
      system: true,
    };
    return { deck, cards: entries, groups };
  }

  const deck = await db.decks.get(deckId);
  if (!deck) return { deck: null, cards: [], groups: [] };
  const [cards, groups] = await Promise.all([
    getCards(deckId),
    getGroups(deckId),
  ]);
  return { deck, cards, groups };
}
