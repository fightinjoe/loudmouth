import type { Group, LibraryEntry } from "./library-types";

/**
 * Phrasebook view model. The page is organized by category tabs; each tab
 * lists every topic's content for that category as sections. Unplaced
 * collections join the Words and Phrases tabs, and Starred is a tab of its own
 * while anything is starred.
 */
export type CategoryKey = "words" | "phrases" | "exchanges" | "conversation";
export type TabKey = CategoryKey | "starred";

export const CATEGORIES: readonly { key: CategoryKey; title: string; empty: string }[] = [
  { key: "words", title: "Words", empty: "No words in this phrasebook." },
  { key: "phrases", title: "Phrases", empty: "No phrases in this phrasebook." },
  { key: "exchanges", title: "Exchanges", empty: "No exchanges in this phrasebook." },
  { key: "conversation", title: "Conversation", empty: "No conversation in this phrasebook." },
];

export interface TopicExchange { id: string; title: string; turns: LibraryEntry[][] }
export interface TopicWordFamily { id: string; title: string; entries: LibraryEntry[] }

/** One Group's content; topics are identified by Group ID, never their possibly duplicated titles. */
export interface Topic {
  groupId: string;
  title: string;
  thingsToSay: LibraryEntry[];
  likelyExchanges: TopicExchange[];
  words: TopicWordFamily[];
  exampleConversation: LibraryEntry[];
}

/**
 * A titled run of cards under one sticky heading. `region` is the reorder
 * bucket; exchanges reorder per turn instead, and Starred does not reorder.
 */
export type TabSection =
  | { kind: "list"; key: string; title: string; entries: LibraryEntry[]; region?: string }
  | { kind: "conversation"; key: string; title: string; entries: LibraryEntry[]; region: string }
  | { kind: "exchange"; key: string; title: string; exchangeId: string; turns: LibraryEntry[][] };

export interface DeckTab {
  key: TabKey;
  title: string;
  empty: string;
  sections: TabSection[];
}

/** Topics in stored Group order, each with its four sections. */
export function getTopics(entries: readonly LibraryEntry[] = [], groups: readonly Group[] = []): Topic[] {
  const phrases = entries.filter((entry) => entry.card.type === "phrase");
  return [...groups]
    .sort((left, right) => left.position - right.position || left.id.localeCompare(right.id))
    .map((group) => ({
      groupId: group.id,
      title: group.title,
      thingsToSay: phrases.filter((entry) =>
        entry.occurrence?.groupId === group.id && entry.occurrence.section === "thingsToSay"),
      likelyExchanges: [...group.exchanges]
        .sort((left, right) => left.position - right.position)
        .map((exchange) => {
          const exchangeEntries = phrases.filter((entry) =>
            entry.occurrence?.groupId === group.id && entry.occurrence.exchangeId === exchange.id);
          const turnIndexes = [...new Set(exchangeEntries.map((entry) => entry.occurrence!.turnIndex!))]
            .sort((left, right) => left - right);
          return { id: exchange.id, title: exchange.title,
            turns: turnIndexes.map((turnIndex) =>
              exchangeEntries.filter((entry) => entry.occurrence!.turnIndex === turnIndex)) };
        }),
      words: [...group.wordFamilies]
        .sort((left, right) => left.position - right.position)
        .map((family) => ({ id: family.id, title: family.title,
          entries: entries.filter((entry) =>
            entry.wordPlacement?.groupId === group.id && entry.wordPlacement.familyId === family.id) })),
      exampleConversation: phrases.filter((entry) =>
        entry.occurrence?.groupId === group.id && entry.occurrence.section === "exampleConversation"),
    }));
}

/** Each starred membership once, in saved entry order: the same set and order as Review. */
export function starredEntries(entries: readonly LibraryEntry[]): LibraryEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const membership = entry.membership;
    if (membership?.starredAt == null) return false;
    const key = `${membership.deckId}\u0000${membership.cardId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The four category tabs (always, possibly empty), then Starred while anything
 * is starred. `keepStarred` keeps an open Starred tab after its last star goes,
 * so the page does not vanish under the reader. Empty sections are omitted.
 */
export function getDeckTabs(
  entries: readonly LibraryEntry[] = [],
  groups: readonly Group[] = [],
  { keepStarred = false }: { keepStarred?: boolean } = {},
): DeckTab[] {
  const topics = getTopics(entries, groups);
  const unplaced = {
    translations: entries.filter((entry) => entry.card.type === "phrase" && entry.occurrence?.groupId === undefined),
    words: entries.filter((entry) => entry.card.type === "word" && !entry.wordPlacement),
    chunks: entries.filter((entry) => entry.card.type === "chunk"),
  };
  const sections: Record<CategoryKey, TabSection[]> = {
    words: [
      ...topics.flatMap((topic) => topic.words.map((family): TabSection => ({
        kind: "list", key: `family:${family.id}`, title: family.title, entries: family.entries, region: `family:${family.id}`,
      }))),
      { kind: "list", key: "words", title: "Saved words", entries: unplaced.words, region: "words" },
      { kind: "list", key: "chunks", title: "Saved chunks", entries: unplaced.chunks, region: "chunks" },
    ],
    phrases: [
      ...topics.map((topic): TabSection => ({
        kind: "list", key: `topic:${topic.groupId}`, title: topic.title, entries: topic.thingsToSay, region: `thingsToSay:${topic.groupId}`,
      })),
      { kind: "list", key: "translations", title: "Translations", entries: unplaced.translations, region: "translations" },
    ],
    exchanges: topics.flatMap((topic) => topic.likelyExchanges.map((exchange): TabSection => ({
      kind: "exchange", key: `exchange:${exchange.id}`, title: exchange.title, exchangeId: exchange.id, turns: exchange.turns,
    }))),
    conversation: topics.map((topic): TabSection => ({
      kind: "conversation", key: `conversation:${topic.groupId}`, title: topic.title,
      entries: topic.exampleConversation, region: `exampleConversation:${topic.groupId}`,
    })),
  };
  const tabs: DeckTab[] = CATEGORIES.map(({ key, title, empty }) => ({
    key, title, empty,
    sections: sections[key].filter((section) => section.kind === "exchange" ? section.turns.length : section.entries.length),
  }));
  const starred = starredEntries(entries);
  if (starred.length || keepStarred) {
    tabs.push({
      key: "starred", title: "Starred", empty: "No starred cards.",
      sections: [
        { kind: "list" as const, key: "starred:words", title: "Words", entries: starred.filter((entry) => entry.card.type === "word") },
        { kind: "list" as const, key: "starred:phrases", title: "Phrases", entries: starred.filter((entry) => entry.card.type !== "word") },
      ].filter((section) => section.entries.length),
    });
  }
  return tabs;
}

/** The requested tab while this phrasebook has it; Starred falls back to Words once its last star goes. */
export function resolveTab(tabs: readonly DeckTab[], requested: TabKey): TabKey {
  return tabs.some((tab) => tab.key === requested) ? requested : "words";
}

/** The category tab that shows an entry in context. */
export function entryTab(entry: LibraryEntry): CategoryKey {
  if (entry.wordPlacement || entry.card.type !== "phrase") return "words";
  const section = entry.occurrence?.section;
  return section === "likelyExchanges" ? "exchanges" : section === "exampleConversation" ? "conversation" : "phrases";
}

/** Topic and word-family label for a starred entry, e.g. "Ordering drinks · Drinks". */
export function entryContextLabel(entry: LibraryEntry, topics: readonly Topic[]): string {
  const groupId = entry.wordPlacement?.groupId ?? entry.occurrence?.groupId;
  const topic = topics.find((candidate) => candidate.groupId === groupId);
  if (!topic) {
    return entry.card.type === "chunk" ? "Saved chunks" : entry.card.type === "word" ? "Saved words" : "Translations";
  }
  const family = entry.wordPlacement
    ? topic.words.find((candidate) => candidate.id === entry.wordPlacement!.familyId)?.title
    : undefined;
  return family ? `${topic.title} · ${family}` : topic.title;
}
