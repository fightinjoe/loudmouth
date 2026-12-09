// Shared by the library compatibility test (`../library-compat.test.js`) and
// the fixture capture (`capture.fixture.js`).
//
// A fixture holds the raw IndexedDB rows and preferences that one frozen
// build wrote, plus `expected`: what that build read back from them. The
// compatibility test loads the rows exactly as the frozen build stored them,
// opens them with the current code and compares the current reads with
// `expected`.
//
// Never edit a committed fixture. When the read API changes shape, change
// `summarizeLibrary` so that it still produces the same summary for the same
// stored library; a different summary means a saved library no longer opens
// as it was saved.
import {
  getCards,
  getCardsByLang,
  getDecks,
  getGroups,
  getLangs,
  getReviewCards,
} from "../../js/db";
import {
  getLastAbility,
  getLastCreationLanguage,
  getLastDeckId,
} from "../../js/preferences";
import { LIBRARY_SNAPSHOT_FORMAT, writeSnapshot } from "../../js/library-snapshot";

/** A fixture is a library snapshot plus `build` and `expected`. */
export const FIXTURE_FORMAT = LIBRARY_SNAPSHOT_FORMAT;

/** Language codes whose remembered ability the summary reads. */
const PREFERENCE_LANGS = ["zh", "ja", "es", "cs", "uk"];

/**
 * Recreates the frozen build's storage in `indexedDB` and `storage`
 * (`localStorage`), as a learner's browser would hold it.
 */
export async function loadFixture(fixture, { indexedDB, IDBKeyRange, storage }) {
  await writeSnapshot(fixture, { indexedDB, IDBKeyRange, storage });
}

function compareDecks(left, right) {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

/** The cover as stored: a watercolor image or a stamp sheet, with its request and state. */
function summarizeIllustration(illustration) {
  return illustration ? structuredClone(illustration) : null;
}

function summarizeEntry(entry) {
  const { occurrence, wordPlacement, membership } = entry;
  return {
    key: entry.key,
    cardId: entry.cardId,
    card: entry.card,
    membership: membership
      ? { position: membership.position, starredAt: membership.starredAt, createdAt: membership.createdAt }
      : null,
    occurrence: occurrence
      ? {
        id: occurrence.id,
        groupId: occurrence.groupId ?? null,
        section: occurrence.section ?? null,
        position: occurrence.position,
        translation: occurrence.translation,
        speaker: occurrence.speaker ?? null,
        exchangeId: occurrence.exchangeId ?? null,
        turnIndex: occurrence.turnIndex ?? null,
      }
      : null,
    wordPlacement: wordPlacement
      ? {
        id: wordPlacement.id,
        groupId: wordPlacement.groupId,
        familyId: wordPlacement.familyId,
        position: wordPlacement.position,
      }
      : null,
    sources: entry.sources,
  };
}

/** What a learner sees of the library, read through the app's own read API. */
export async function summarizeLibrary(store) {
  const decks = (await getDecks(null, store)).sort(compareDecks);
  const langs = [...await getLangs(store)].sort();
  const summary = { langs, decks: [], cardsByLang: {} };
  for (const deck of decks) {
    summary.decks.push({
      id: deck.id,
      name: deck.name,
      lang: deck.lang,
      createdAt: deck.createdAt,
      lastAccessedAt: deck.lastAccessedAt ?? null,
      mode: deck.mode,
      order: deck.order,
      readingDisplay: deck.readingDisplay,
      generation: deck.generation ?? null,
      illustration: summarizeIllustration(deck.illustration),
      groups: (await getGroups(deck.id, store)).map((group) => ({
        id: group.id,
        title: group.title,
        position: group.position,
        exchanges: group.exchanges,
        wordFamilies: group.wordFamilies,
      })),
      entries: (await getCards(deck.id, store)).map(summarizeEntry),
      starred: (await getReviewCards(deck.id, store)).map((entry) => entry.key),
    });
  }
  for (const lang of langs) {
    summary.cardsByLang[lang] = (await getCardsByLang(lang, store))
      .map((entry) => entry.cardId)
      .sort();
  }
  return summary;
}

/** The remembered preferences, read through the app's own preference API. */
export function readPreferences() {
  return {
    lastDeckId: getLastDeckId(),
    creationLanguage: getLastCreationLanguage() ?? null,
    abilities: Object.fromEntries(PREFERENCE_LANGS
      .map((lang) => [lang, getLastAbility(lang) ?? null])
      .filter(([, ability]) => ability !== null)),
  };
}
