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

export const LANGUAGE_STARRED_CATEGORIES: readonly { key: CategoryKey; title: string; empty: string }[] = [
  { key: "words", title: "Words", empty: "No starred words." },
  { key: "phrases", title: "Phrases", empty: "No starred phrases." },
  { key: "exchanges", title: "Exchanges", empty: "No starred exchanges." },
  { key: "conversation", title: "Conversations", empty: "No starred conversations." },
];

export interface TopicExchange {
  id: string;
  title: string;
  starredAt: string | null;
  turns: LibraryEntry[][];
}
export interface TopicWordFamily { id: string; title: string; entries: LibraryEntry[] }

/** One Group's content; topics are identified by Group ID, never their possibly duplicated titles. */
export interface Topic {
  groupId: string;
  deckId: string;
  title: string;
  conversationStarredAt: string | null;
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
  | {
    kind: "conversation";
    key: string;
    title: string;
    groupId: string;
    deckId: string;
    starredAt: string | null;
    entries: LibraryEntry[];
    region?: string;
  }
  | {
    kind: "exchange";
    key: string;
    title: string;
    groupId: string;
    exchangeId: string;
    deckId: string;
    starredAt: string | null;
    turns: LibraryEntry[][];
  };

export interface DeckTab {
  key: TabKey;
  title: string;
  empty: string;
  sections: TabSection[];
}

function buildTopics(
  entries: readonly LibraryEntry[],
  orderedGroups: readonly Group[],
): Topic[] {
  const phrases = entries.filter((entry) => entry.card.type === "phrase");
  return orderedGroups.map((group) => ({
    groupId: group.id,
    deckId: group.deckId,
    title: group.title,
    conversationStarredAt: group.conversationStarredAt ?? null,
    thingsToSay: phrases.filter((entry) =>
      entry.occurrence?.groupId === group.id && entry.occurrence.section === "thingsToSay"),
    likelyExchanges: [...group.exchanges]
      .sort((left, right) => left.position - right.position)
      .map((exchange) => {
        const exchangeEntries = phrases.filter((entry) =>
          entry.occurrence?.groupId === group.id && entry.occurrence.exchangeId === exchange.id);
        const turnIndexes = [...new Set(exchangeEntries.map((entry) => entry.occurrence!.turnIndex!))]
          .sort((left, right) => left - right);
        return {
          id: exchange.id,
          title: exchange.title,
          starredAt: exchange.starredAt ?? null,
          turns: turnIndexes.map((turnIndex) =>
            exchangeEntries.filter((entry) => entry.occurrence!.turnIndex === turnIndex)),
        };
      }),
    words: [...group.wordFamilies]
      .sort((left, right) => left.position - right.position)
      .map((family) => ({
        id: family.id,
        title: family.title,
        entries: entries.filter((entry) =>
          entry.wordPlacement?.groupId === group.id && entry.wordPlacement.familyId === family.id),
      })),
    exampleConversation: phrases.filter((entry) =>
      entry.occurrence?.groupId === group.id && entry.occurrence.section === "exampleConversation"),
  }));
}

/** Topics in stored Group order, each with its four sections. */
export function getTopics(entries: readonly LibraryEntry[] = [], groups: readonly Group[] = []): Topic[] {
  const ordered = [...groups]
    .sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
  return buildTopics(entries, ordered);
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

/** Number of starred items (individual cards + starred exchanges + starred conversations) in a Starred tab. */
export function starredTabCount(tab: DeckTab | undefined): number {
  if (!tab) return 0;
  return tab.sections.reduce(
    (sum, section) => sum + (section.kind === "exchange" || section.kind === "conversation" ? 1 : section.entries.length),
    0,
  );
}

/** Whether a Starred tab has individual starred cards eligible for flashcard Review. */
export function hasReviewableStarred(tab: DeckTab | undefined): boolean {
  if (!tab) return false;
  return tab.sections.some((section) => section.kind === "list" && section.entries.length > 0);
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
      kind: "exchange",
      key: `exchange:${exchange.id}`,
      title: exchange.title,
      groupId: topic.groupId,
      exchangeId: exchange.id,
      deckId: topic.deckId,
      starredAt: exchange.starredAt,
      turns: exchange.turns,
    }))),
    conversation: topics.map((topic): TabSection => ({
      kind: "conversation",
      key: `conversation:${topic.groupId}`,
      title: topic.title,
      groupId: topic.groupId,
      deckId: topic.deckId,
      starredAt: topic.conversationStarredAt,
      entries: topic.exampleConversation,
      region: `exampleConversation:${topic.groupId}`,
    })),
  };
  const tabs: DeckTab[] = CATEGORIES.map(({ key, title, empty }) => ({
    key, title, empty,
    sections: sections[key].filter((section) => section.kind === "exchange" ? section.turns.length : section.entries.length),
  }));
  const starred = starredEntries(entries);
  const starredExchanges: TabSection[] = topics.flatMap((topic) =>
    topic.likelyExchanges
      .filter((exchange) => exchange.starredAt != null && exchange.turns.length > 0)
      .map((exchange): TabSection => ({
        kind: "exchange",
        key: `starred:exchange:${exchange.id}`,
        title: exchange.title,
        groupId: topic.groupId,
        exchangeId: exchange.id,
        deckId: topic.deckId,
        starredAt: exchange.starredAt,
        turns: exchange.turns,
      })));
  const starredConversations: TabSection[] = topics
    .filter((topic) => topic.conversationStarredAt != null && topic.exampleConversation.length > 0)
    .map((topic): TabSection => ({
      kind: "conversation",
      key: `starred:conversation:${topic.groupId}`,
      title: topic.title,
      groupId: topic.groupId,
      deckId: topic.deckId,
      starredAt: topic.conversationStarredAt,
      entries: topic.exampleConversation,
    }));
  const starredSections: TabSection[] = [
    ...[
      { kind: "list" as const, key: "starred:words", title: "Words", entries: starred.filter((entry) => entry.card.type === "word") },
      { kind: "list" as const, key: "starred:phrases", title: "Phrases", entries: starred.filter((entry) => entry.card.type !== "word") },
    ].filter((section) => section.entries.length > 0),
    ...starredExchanges,
    ...starredConversations,
  ];
  if (starredSections.length || keepStarred) {
    tabs.push({
      key: "starred", title: "Starred", empty: "No starred cards.",
      sections: starredSections,
    });
  }
  return tabs;
}

/**
 * Language-wide Starred cards view: four category tabs (Words, Phrases, Exchanges, Conversations)
 * showing only items starred in that language. Groups retain incoming deck-recency order.
 */
export function getLanguageStarredTabs(
  entries: readonly LibraryEntry[] = [],
  groups: readonly Group[] = [],
): DeckTab[] {
  const topics = buildTopics(entries, groups);
  const seenCardIds = new Set<string>();
  const uniqueStarred = entries.filter((entry) => {
    if (entry.membership?.starredAt == null) return false;
    if (seenCardIds.has(entry.cardId)) return false;
    seenCardIds.add(entry.cardId);
    return true;
  });

  const starredWords = uniqueStarred.filter((entry) => entry.card.type === "word");
  const starredChunks = uniqueStarred.filter((entry) => entry.card.type === "chunk");
  const starredPhrases = uniqueStarred.filter((entry) => entry.card.type === "phrase");
  const placedWordIds = new Set<string>();
  const placedPhraseIds = new Set<string>();

  const wordSections: TabSection[] = [
    ...topics.flatMap((topic) => topic.words.map((family): TabSection => {
      const familyStarred = starredWords.filter((entry) =>
        entry.wordPlacement?.groupId === topic.groupId && entry.wordPlacement.familyId === family.id);
      for (const entry of familyStarred) placedWordIds.add(entry.cardId);
      return { kind: "list", key: `family:${family.id}`, title: family.title, entries: familyStarred };
    })),
    {
      kind: "list",
      key: "words",
      title: "Saved words",
      entries: starredWords.filter((entry) => !placedWordIds.has(entry.cardId)),
    },
    { kind: "list", key: "chunks", title: "Saved chunks", entries: starredChunks },
  ];

  const phraseSections: TabSection[] = [
    ...topics.map((topic): TabSection => {
      const topicStarred = starredPhrases.filter((entry) => entry.occurrence?.groupId === topic.groupId);
      for (const entry of topicStarred) placedPhraseIds.add(entry.cardId);
      return { kind: "list", key: `topic:${topic.groupId}`, title: topic.title, entries: topicStarred };
    }),
    {
      kind: "list",
      key: "translations",
      title: "Translations",
      entries: starredPhrases.filter((entry) => !placedPhraseIds.has(entry.cardId)),
    },
  ];

  const exchangeSections: TabSection[] = topics.flatMap((topic) =>
    topic.likelyExchanges
      .filter((exchange) => exchange.starredAt != null)
      .map((exchange): TabSection => ({
        kind: "exchange",
        key: `exchange:${exchange.id}`,
        title: exchange.title,
        groupId: topic.groupId,
        exchangeId: exchange.id,
        deckId: topic.deckId,
        starredAt: exchange.starredAt,
        turns: exchange.turns,
      })));

  const conversationSections: TabSection[] = topics
    .filter((topic) => topic.conversationStarredAt != null)
    .map((topic): TabSection => ({
      kind: "conversation",
      key: `conversation:${topic.groupId}`,
      title: topic.title,
      groupId: topic.groupId,
      deckId: topic.deckId,
      starredAt: topic.conversationStarredAt,
      entries: topic.exampleConversation,
    }));

  const sections: Record<CategoryKey, TabSection[]> = {
    words: wordSections,
    phrases: phraseSections,
    exchanges: exchangeSections,
    conversation: conversationSections,
  };

  return LANGUAGE_STARRED_CATEGORIES.map(({ key, title, empty }) => ({
    key,
    title,
    empty,
    sections: sections[key].filter((section) =>
      section.kind === "exchange" ? section.turns.length : section.entries.length),
  }));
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
