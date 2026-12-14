import Dexie, {
  type DexieOptions,
  type Table,
  type Transaction,
} from "dexie";
import {
  ARTWORK_COLORS,
  PHRASEBOOK_MAX_TOPICS,
  cardIdentity,
  evidenceIdentity,
  validateCandidate,
  validateCard,
  validateEvidence,
  validatePhrasebookImage,
  validateStampArtwork,
  validateStampSubjects,
  validatePhrasebookGroup,
  type Candidate,
  type Card,
  type Evidence,
  type Lang,
  type Phrase,
  type PhrasebookPhrase,
  type PhrasebookConversationLine,
} from "@catchphrase/card-schema";
import type {
  CardRecord,
  CommitPhrasebookInput,
  Deck,
  DeckMode,
  DeckIllustration,
  DeckOrder,
  Generation,
  Group,
  LibraryBackup,
  LibraryEntry,
  Membership,
  Occurrence,
  PhrasebookDraftGroup,
  Provenance,
  ReadingDisplay,
  TopicWordPlacement,
} from "./library-types";

import { LIBRARY_SCHEMA_VERSION } from "./library-types";
import { uuid } from "./utils";
import { ABILITIES } from "./ability";
import { CONTENT_LANGUAGES } from "./lang";

import { DATABASE_NAME } from "./storage-config";
const MODES: readonly DeckMode[] = ["study", "review", "reverse"];
const ORDERS: readonly DeckOrder[] = ["default", "random", "reverse"];
const READING_DISPLAYS: readonly ReadingDisplay[] = ["reading", "romanization"];
const SECTION_ORDER: Record<NonNullable<Occurrence["section"]>, number> = {
  thingsToSay: 0, likelyExchanges: 1, exampleConversation: 2,
};
const MAX_CONTENT_LENGTH = 2_000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export class LibraryDb extends Dexie {
  cards!: Table<CardRecord, string>;
  decks!: Table<Deck, string>;
  groups!: Table<Group, string>;
  memberships!: Table<Membership, [string, string]>;
  occurrences!: Table<Occurrence, string>;
  provenance!: Table<Provenance, string>;
  topicWords!: Table<TopicWordPlacement, string>;

  constructor(options: DexieOptions = {}) {
    super(DATABASE_NAME, options);
    this.version(1).stores({
      cards: "id, &identityKey, lang, type, createdAt",
      decks: "id, lang, createdAt, lastAccessedAt",
      groups: "id, deckId, [deckId+position]",
      memberships: "[deckId+cardId], deckId, cardId, [deckId+position]",
      occurrences: "id, deckId, groupId, cardId, [groupId+position]",
      provenance: "id, cardId, deckId, &[cardId+deckId+sourceKey]",
      topicWords: "id, deckId, groupId, cardId, [deckId+groupId]",
    });
  }
}

export function createDb(options: DexieOptions = {}): LibraryDb {
  return new LibraryDb(options);
}

export const db = createDb();


function isoNow(): string {
  return new Date().toISOString();
}

function objectValue(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${path} must be an object`);
  }
  return value as Record<string, unknown>;
}

function assertExactFields(
  value: Record<string, unknown>,
  accepted: readonly string[],
  path: string,
): void {
  const fields = new Set(accepted);
  for (const field of Object.keys(value)) {
    if (!fields.has(field)) throw new Error(`${path}.${field} is not allowed`);
  }
}

function requiredString(value: unknown, path: string, maximum = MAX_CONTENT_LENGTH): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${path} must be a nonblank string`);
  }
  if (value.length > maximum) {
    throw new Error(`${path} must be at most ${maximum} UTF-16 code units`);
  }
  return value;
}
function uuidString(value: unknown, path: string): string {
  const id = requiredString(value, path);
  if (!UUID_PATTERN.test(id)) throw new Error(`${path} must be a UUID`);
  return id;
}


function enumValue<const T extends string>(
  value: unknown,
  accepted: readonly T[],
  path: string,
): T {
  if (typeof value !== "string" || !accepted.some((item) => item === value)) {
    throw new Error(`${path} must be one of ${accepted.join(", ")}`);
  }
  return value as T;
}

function nonnegativeInteger(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${path} must be a nonnegative integer`);
  }
  return value;
}

function isoTimestamp(value: unknown, path: string): string {
  if (typeof value !== "string") throw new Error(`${path} must be an ISO timestamp`);
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new Error(`${path} must be an ISO timestamp`);
  }
  return value;
}


function assertAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("The operation was aborted", "AbortError");
}

export async function initializeLibrary(store: LibraryDb = db): Promise<void> {
  await store.open();
  await store.transaction("rw", store.decks, async () => {
    await store.decks.filter((deck) => deck.illustration?.state === "pending")
      .modify((deck) => {
        if (deck.illustration?.state === "pending") {
          deck.illustration = { ...deck.illustration, state: "failed" };
        }
      });
  });
}

function validateDeckIllustration(value: unknown, path: string): DeckIllustration {
  const illustration = objectValue(value, path);
  const state = enumValue(illustration.state, ["pending", "failed", "ready"], `${path}.state`);
  if (Object.hasOwn(illustration, "kind")) {
    const kind = enumValue(illustration.kind, ["stamps"], `${path}.kind`);
    assertExactFields(illustration, state === "ready"
      ? ["kind", "requestId", "color", "stamps", "state", "artwork"]
      : ["kind", "requestId", "color", "stamps", "state"], path);
    const requestId = requiredString(illustration.requestId, `${path}.requestId`);
    const color = enumValue(illustration.color, ARTWORK_COLORS, `${path}.color`);
    const stamps = validateStampSubjects(illustration.stamps, `${path}.stamps`);
    return state === "ready"
      ? { kind, requestId, color, stamps, state, artwork: validateStampArtwork(illustration.artwork, `${path}.artwork`) }
      : { kind, requestId, color, stamps, state };
  }
  assertExactFields(illustration,
    state === "ready" ? ["requestId", "prompt", "state", "image"] : ["requestId", "prompt", "state"], path);
  const requestId = requiredString(illustration.requestId, `${path}.requestId`);
  const prompt = requiredString(illustration.prompt, `${path}.prompt`);
  if (prompt !== prompt.trim()) throw new Error(`${path}.prompt must be trimmed`);
  return state === "ready"
    ? { requestId, prompt, state, image: validatePhrasebookImage(illustration.image, `${path}.image`) }
    : { requestId, prompt, state };
}

/** Whether two illustrations answer the same request: the watercolor prompt, or the stamp colour and subjects. */
function sameIllustrationRequest(left: DeckIllustration, right: DeckIllustration): boolean {
  if (left.requestId !== right.requestId) return false;
  if (left.kind !== "stamps" || right.kind !== "stamps") {
    return left.kind === undefined && right.kind === undefined && left.prompt === right.prompt;
  }
  return left.color === right.color && left.stamps.length === right.stamps.length
    && left.stamps.every((stamp, index) => {
      const other = right.stamps[index];
      return stamp.subject === other.subject && stamp.size === other.size && stamp.accent === other.accent;
    });
}

export async function setDeckIllustration(
  deckId: string,
  requestId: string,
  next: DeckIllustration,
  store: LibraryDb = db,
): Promise<boolean> {
  const illustration = structuredClone(validateDeckIllustration(next, "illustration"));
  if (illustration.requestId !== requestId) return false;
  return store.transaction("rw", store.decks, async () => {
    const deck = await store.decks.get(deckId);
    if (!deck?.illustration || !sameIllustrationRequest(deck.illustration, illustration)
      || (deck.illustration.state === "ready" && illustration.state !== "ready")) return false;
    await store.decks.update(deckId, { illustration });
    return true;
  });
}

function validateGeneration(value: unknown, path: string): Generation {
  const generation = objectValue(value, path);
  assertExactFields(generation, ["seed", "ability", "answers"], path);
  const seed = requiredString(generation.seed, `${path}.seed`, 200);
  const ability = enumValue(generation.ability, ABILITIES, `${path}.ability`);
  const rawAnswers = objectValue(generation.answers, `${path}.answers`);
  const entries = Object.entries(rawAnswers);
  if (entries.length > 5) throw new Error(`${path}.answers must contain at most 5 answers`);
  const answers = Object.fromEntries(entries.map(([label, answer]): [string, string] => {
    requiredString(label, `${path}.answers label`, 200);
    return [label, requiredString(answer, `${path}.answers.${label}`, 500)];
  }));
  return { seed, ability, answers };
}

function validateDraftGroup(value: unknown, path: string, lang: Lang): PhrasebookDraftGroup {
  const group = validatePhrasebookGroup(value, path);
  const phrases = [
    ...group.thingsToSay,
    ...group.likelyExchanges.flatMap((exchange) => exchange.lines.flatMap((line) => line.responses)),
    ...group.exampleConversation,
  ];
  if (phrases.some((phrase) => phrase.card.lang !== lang)
    || group.words.some((family) => family.items.some((word) => word.card.lang !== lang))) {
    throw new Error(`${path} card languages must equal phrasebook lang`);
  }
  return group;
}

function validateCommitInput(value: unknown): CommitPhrasebookInput {
  const input = objectValue(value, "input");
  assertExactFields(
    input,
    ["name", "lang", "readingDisplay", "generation", "illustration", "groups", "selectedIndexes"],
    "input",
  );
  const name = requiredString(input.name, "input.name", 500);
  const lang = enumValue(input.lang, CONTENT_LANGUAGES, "input.lang");
  const readingDisplay = Object.hasOwn(input, "readingDisplay")
    ? enumValue(input.readingDisplay, READING_DISPLAYS, "input.readingDisplay")
    : undefined;
  const generation = Object.hasOwn(input, "generation")
    ? validateGeneration(input.generation, "input.generation")
    : undefined;
  const illustration = Object.hasOwn(input, "illustration")
    ? validateDeckIllustration(input.illustration, "input.illustration") : undefined;
  if (!Array.isArray(input.groups) || input.groups.length < 1 || input.groups.length > PHRASEBOOK_MAX_TOPICS) {
    throw new Error(`input.groups must contain 1–${PHRASEBOOK_MAX_TOPICS} topics`);
  }
  const groups = input.groups.map((group, index) =>
    validateDraftGroup(group, `input.groups[${index}]`, lang));
  const ids = groups.flatMap((group) => [
    group.id,
    ...group.thingsToSay.map((phrase) => phrase.id),
    ...group.likelyExchanges.flatMap((exchange) => [
      exchange.id, ...exchange.lines.flatMap((line) => line.responses.map((phrase) => phrase.id)),
    ]),
    ...group.words.map((family) => family.id),
    ...group.exampleConversation.map((phrase) => phrase.id),
  ]);
  assertUnique(ids, "input.groups ids");
  if (!Array.isArray(input.selectedIndexes) || input.selectedIndexes.length === 0) {
    throw new Error("input.selectedIndexes must be a nonempty array");
  }
  const selectedIndexes = input.selectedIndexes.map((index, position) => {
    const selected = nonnegativeInteger(index, `input.selectedIndexes[${position}]`);
    if (selected >= groups.length) {
      throw new Error(`input.selectedIndexes[${position}] is outside input.groups`);
    }
    return selected;
  });
  if (new Set(selectedIndexes).size !== selectedIndexes.length) {
    throw new Error("input.selectedIndexes must not contain duplicates");
  }
  return {
    name,
    lang,
    ...(readingDisplay ? { readingDisplay } : {}),
    ...(generation ? { generation } : {}),
    ...(illustration ? { illustration } : {}),
    groups,
    selectedIndexes: selectedIndexes.sort((left, right) => left - right),
  };
}

async function resolveCard(content: Card, store: LibraryDb, now: string): Promise<CardRecord> {
  const identityKey = cardIdentity(content);
  const existing = await store.cards.where("identityKey").equals(identityKey).first();
  if (existing) {
    if (existing.lang !== existing.content.lang || existing.type !== existing.content.type
      || cardIdentity(existing.content) !== existing.identityKey) {
      throw new Error(`Stored card ${existing.id} violates its identity invariants.`);
    }
    return existing;
  }
  const record: CardRecord = {
    id: uuid(),
    identityKey,
    lang: content.lang,
    type: content.type,
    createdAt: now,
    content,
  };
  await store.cards.add(record);
  return record;
}

async function ensureMembership(
  deckId: string,
  cardId: string,
  position: number,
  now: string,
  store: LibraryDb,
): Promise<Membership> {
  const existing = await store.memberships.get([deckId, cardId]);
  if (existing) return existing;
  const membership: Membership = {
    deckId,
    cardId,
    createdAt: now,
    position,
    starredAt: null,
  };
  await store.memberships.add(membership);
  return membership;
}

async function addProvenance(
  cardId: string,
  deckId: string,
  source: Evidence,
  now: string,
  store: LibraryDb,
): Promise<void> {
  const sourceKey = evidenceIdentity(source);
  const existing = await store.provenance
    .where("[cardId+deckId+sourceKey]")
    .equals([cardId, deckId, sourceKey])
    .first();
  if (existing) return;
  await store.provenance.add({
    id: uuid(),
    cardId,
    deckId,
    sourceKey,
    source,
    createdAt: now,
  });
}

interface PreparedDraftPhrase {
  draft: PhrasebookPhrase | PhrasebookConversationLine;
  occurrenceId: string;
  section: NonNullable<Occurrence["section"]>;
  position: number;
  speaker?: "you" | "partner";
  exchangeId?: string;
  turnIndex?: number;
}

interface PreparedDraftGroup {
  draft: PhrasebookDraftGroup;
  groupId: string;
  exchanges: Group["exchanges"];
  wordFamilies: Group["wordFamilies"];
  phrases: PreparedDraftPhrase[];
}

interface ResolvedDraftRef {
  occurrenceId: string;
  cardId: string;
}

function remapDraftEvidence(
  source: Evidence,
  refs: ReadonlyMap<string, ResolvedDraftRef | null>,
): Evidence {
  const draftOccurrenceId = source.ref?.occurrenceId;
  if (!draftOccurrenceId) return source;
  const resolved = refs.get(draftOccurrenceId);
  // A removed thing to say keeps its historical snapshot, not a misleading live reference.
  if (resolved === null) return { snapshot: source.snapshot, span: source.span };
  if (!resolved) throw new Error(`Source refers to unselected draft occurrence ${draftOccurrenceId}.`);
  return {
    ...source,
    ref: {
      cardId: resolved.cardId,
      occurrenceId: resolved.occurrenceId,
    },
  };
}

export async function commitPhrasebook(
  value: CommitPhrasebookInput,
  options: { signal?: AbortSignal; store?: LibraryDb } = {},
): Promise<Deck> {
  const input = structuredClone(validateCommitInput(value));
  const store = options.store ?? db;
  const signal = options.signal;
  assertAbort(signal);
  const selected = input.selectedIndexes.map((index) => input.groups[index]);
  const draftRefs = new Map<string, ResolvedDraftRef | null>();
  const earlierThings = new Set<string>();
  const prepared: PreparedDraftGroup[] = selected.map((draft) => {
    const things = draft.thingsToSay.filter((phrase) => {
      if (!earlierThings.has(phrase.card.translation)) return true;
      draftRefs.set(phrase.id, null);
      return false;
    });
    // Only earlier retained topics suppress placement; keep within-topic repetition.
    for (const phrase of things) earlierThings.add(phrase.card.translation);
    const exchanges = draft.likelyExchanges.map((exchange, position) =>
      ({ id: uuid(), title: exchange.title, position }));
    return {
      draft,
      groupId: uuid(),
      exchanges,
      wordFamilies: draft.words.map((family, position) =>
        ({ id: uuid(), title: family.title, position })),
      phrases: [
        ...things.map((phrase, position): PreparedDraftPhrase =>
          ({ draft: phrase, occurrenceId: uuid(), section: "thingsToSay", position })),
        ...draft.likelyExchanges.flatMap((exchange, exchangeIndex) =>
          exchange.lines.flatMap((line, turnIndex) =>
            line.responses.map((phrase, position): PreparedDraftPhrase => ({
              draft: phrase, occurrenceId: uuid(), section: "likelyExchanges", position,
              speaker: line.speaker, exchangeId: exchanges[exchangeIndex].id, turnIndex,
            })))),
        ...draft.exampleConversation.map((phrase, position): PreparedDraftPhrase =>
          ({ draft: phrase, occurrenceId: uuid(), section: "exampleConversation", position, speaker: phrase.speaker })),
      ],
    };
  });
  const now = isoNow();
  const deck: Deck = {
    id: uuid(),
    name: input.name,
    lang: input.lang,
    createdAt: now,
    mode: "study",
    order: "default",
    readingDisplay: input.readingDisplay ?? "reading",
    ...(input.generation ? { generation: input.generation } : {}),
    ...(input.illustration ? { illustration: input.illustration } : {}),
  };

  let activeTransaction: Transaction | undefined;
  const abortTransaction = (): void => activeTransaction?.abort();
  signal?.addEventListener("abort", abortTransaction, { once: true });
  try {
    await store.transaction(
      "rw",
      [
        store.cards,
        store.decks,
        store.groups,
        store.memberships,
        store.occurrences,
        store.provenance,
        store.topicWords,
      ],
      async () => {
        activeTransaction = Dexie.currentTransaction ?? undefined;
        assertAbort(signal);
        await store.decks.add(deck);
        let groupPosition = 0;
        let phraseMembershipPosition = 0;
        const phraseMemberships = new Set<string>();

        for (const group of prepared) {
          await store.groups.add({
            id: group.groupId,
            deckId: deck.id,
            title: group.draft.title,
            position: groupPosition++,
            exchanges: group.exchanges,
            wordFamilies: group.wordFamilies,
          });
          for (const phrase of group.phrases) {
            const card = await resolveCard(phrase.draft.card, store, now);
            if (!phraseMemberships.has(card.id)) {
              await ensureMembership(
                deck.id,
                card.id,
                phraseMembershipPosition,
                now,
                store,
              );
              phraseMembershipPosition += 1;
              phraseMemberships.add(card.id);
            }
            await store.occurrences.add({
              id: phrase.occurrenceId,
              deckId: deck.id,
              groupId: group.groupId,
              section: phrase.section,
              cardId: card.id,
              position: phrase.position,
              translation: phrase.draft.card.translation,
              ...(phrase.speaker ? { speaker: phrase.speaker } : {}),
              ...(phrase.exchangeId ? { exchangeId: phrase.exchangeId, turnIndex: phrase.turnIndex } : {}),
            });
            draftRefs.set(phrase.draft.id, {
              occurrenceId: phrase.occurrenceId,
              cardId: card.id,
            });
          }
        }

        let wordPosition = 0;
        const wordMemberships = new Set<string>();
        for (const group of prepared) {
          for (const [familyIndex, family] of group.draft.words.entries()) {
            for (const [position, word] of family.items.entries()) {
              const card = await resolveCard(word.card, store, now);
              if (!wordMemberships.has(card.id)) {
                await ensureMembership(deck.id, card.id, wordPosition++, now, store);
                wordMemberships.add(card.id);
              }
              await store.topicWords.add({
                id: uuid(), deckId: deck.id, groupId: group.groupId,
                familyId: group.wordFamilies[familyIndex].id, cardId: card.id, position,
              });
              for (const source of word.sources ?? []) {
                await addProvenance(card.id, deck.id, remapDraftEvidence(source, draftRefs), now, store);
              }
            }
          }
        }
        assertAbort(signal);
      },
    );
    return deck;
  } catch (error) {
    assertAbort(signal);
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortTransaction);
  }
}

async function updateExistingDeck(
  deckId: string,
  changes: Partial<Deck>,
  store: LibraryDb,
): Promise<void> {
  const updated = await store.decks.update(deckId, changes);
  if (updated === 0) throw new Error(`Deck ${deckId} does not exist.`);
}

export async function updateDeckMode(
  deckId: string,
  mode: DeckMode,
  store: LibraryDb = db,
): Promise<void> {
  enumValue(mode, MODES, "mode");
  await updateExistingDeck(deckId, { mode }, store);
}

export async function updateDeckOrder(
  deckId: string,
  order: DeckOrder,
  store: LibraryDb = db,
): Promise<void> {
  enumValue(order, ORDERS, "order");
  await updateExistingDeck(deckId, { order }, store);
}

export async function updateDeckName(
  deckId: string,
  name: string,
  store: LibraryDb = db,
): Promise<void> {
  await updateExistingDeck(deckId, { name: requiredString(name, "name", 500) }, store);
}

export async function updateDeckReadingDisplay(
  deckId: string,
  readingDisplay: ReadingDisplay,
  store: LibraryDb = db,
): Promise<void> {
  enumValue(readingDisplay, READING_DISPLAYS, "readingDisplay");
  await updateExistingDeck(deckId, { readingDisplay }, store);
}

export async function updateDeckAccessTime(
  deckId: string,
  store: LibraryDb = db,
): Promise<void> {
  await updateExistingDeck(deckId, { lastAccessedAt: isoNow() }, store);
}

export async function getRecentDecks(n: number, store: LibraryDb = db): Promise<Deck[]> {
  nonnegativeInteger(n, "n");
  const decks = await store.decks.toArray();
  return decks
    .sort((left, right) => {
      const leftTime = left.lastAccessedAt ?? left.createdAt;
      const rightTime = right.lastAccessedAt ?? right.createdAt;
      return rightTime.localeCompare(leftTime);
    })
    .slice(0, n);
}

export async function getDecks(lang: Lang | null = null, store: LibraryDb = db): Promise<Deck[]> {
  return lang
    ? store.decks.where("lang").equals(lang).toArray()
    : store.decks.toArray();
}

export async function getGroups(deckId: string, store: LibraryDb = db): Promise<Group[]> {
  const groups = await store.groups.where("deckId").equals(deckId).toArray();
  return groups.sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
}

function provenanceOrder(deckId: string, left: Provenance, right: Provenance): number {
  const leftCurrent = left.deckId === deckId ? 0 : 1;
  const rightCurrent = right.deckId === deckId ? 0 : 1;
  return leftCurrent - rightCurrent
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id);
}

async function getProvenanceByCard(
  cardIds: string[],
  store: LibraryDb,
): Promise<Map<string, Provenance[]>> {
  const provenance = cardIds.length === 0
    ? []
    : await store.provenance.where("cardId").anyOf(cardIds).toArray();
  const sourcesByCard = new Map<string, Provenance[]>();
  for (const source of provenance) {
    const values = sourcesByCard.get(source.cardId) ?? [];
    values.push(source);
    sourcesByCard.set(source.cardId, values);
  }
  return sourcesByCard;
}

export async function getCards(deckId: string, store: LibraryDb = db): Promise<LibraryEntry[]> {
  const { memberships, occurrences, groups, topicWords, records, sourcesByCard } = await store.transaction(
    "r",
    [store.memberships, store.occurrences, store.groups, store.topicWords, store.cards, store.provenance],
    async () => {
      const [memberships, occurrences, groups, topicWords] = await Promise.all([
        store.memberships.where("deckId").equals(deckId).toArray(),
        store.occurrences.where("deckId").equals(deckId).toArray(),
        store.groups.where("deckId").equals(deckId).toArray(),
        store.topicWords.where("deckId").equals(deckId).toArray(),
      ]);
      const cardIds = [...new Set(memberships.map((membership) => membership.cardId))];
      const records = (await store.cards.bulkGet(cardIds))
        .filter((record): record is CardRecord => record !== undefined);
      const sourcesByCard = await getProvenanceByCard(cardIds, store);
      return { memberships, occurrences, groups, topicWords, records, sourcesByCard };
    },
  );
  const membershipByCard = new Map(memberships.map((membership) => [membership.cardId, membership]));
  const cardById = new Map(records.map((record) => [record.id, record]));
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const phraseEntries = occurrences.flatMap((occurrence): LibraryEntry[] => {
    const membership = membershipByCard.get(occurrence.cardId);
    const record = cardById.get(occurrence.cardId);
    if (!membership || !record || record.content.type !== "phrase") return [];
    const card: Phrase = { ...record.content, translation: occurrence.translation };
    return [{
      key: occurrence.id,
      cardId: record.id,
      card,
      membership,
      occurrence,
      sources: [],
    }];
  });
  phraseEntries.sort((left, right) => {
    const leftOccurrence = left.occurrence;
    const rightOccurrence = right.occurrence;
    if (!leftOccurrence || !rightOccurrence) return 0;
    const leftGroupless = leftOccurrence.groupId === undefined;
    const rightGroupless = rightOccurrence.groupId === undefined;
    if (leftGroupless !== rightGroupless) return leftGroupless ? -1 : 1;
    if (leftGroupless) {
      return leftOccurrence.position - rightOccurrence.position
        || leftOccurrence.id.localeCompare(rightOccurrence.id);
    }
    const leftGroup = groupById.get(leftOccurrence.groupId ?? "");
    const rightGroup = groupById.get(rightOccurrence.groupId ?? "");
    return (leftGroup?.position ?? Number.MAX_SAFE_INTEGER)
      - (rightGroup?.position ?? Number.MAX_SAFE_INTEGER)
      || SECTION_ORDER[leftOccurrence.section!] - SECTION_ORDER[rightOccurrence.section!]
      || (leftGroup?.exchanges.find((exchange) => exchange.id === leftOccurrence.exchangeId)?.position ?? 0)
        - (rightGroup?.exchanges.find((exchange) => exchange.id === rightOccurrence.exchangeId)?.position ?? 0)
      || (leftOccurrence.turnIndex ?? 0) - (rightOccurrence.turnIndex ?? 0)
      || leftOccurrence.position - rightOccurrence.position
      || leftOccurrence.id.localeCompare(rightOccurrence.id);
  });
  const placedWordIds = new Set(topicWords.map((placement) => placement.cardId));
  const wordEntries = topicWords.flatMap((wordPlacement): LibraryEntry[] => {
    const membership = membershipByCard.get(wordPlacement.cardId);
    const record = cardById.get(wordPlacement.cardId);
    if (!membership || record?.content.type !== "word") return [];
    return [{
      key: wordPlacement.id,
      cardId: record.id,
      card: record.content,
      membership,
      wordPlacement,
      sources: (sourcesByCard.get(record.id) ?? [])
        .sort((left, right) => provenanceOrder(deckId, left, right)).map((row) => row.source),
    }];
  }).sort((left, right) =>
    (groupById.get(left.wordPlacement!.groupId)?.position ?? 0)
      - (groupById.get(right.wordPlacement!.groupId)?.position ?? 0)
      || (groupById.get(left.wordPlacement!.groupId)?.wordFamilies
        .find((family) => family.id === left.wordPlacement!.familyId)?.position ?? 0)
        - (groupById.get(right.wordPlacement!.groupId)?.wordFamilies
          .find((family) => family.id === right.wordPlacement!.familyId)?.position ?? 0)
      || left.wordPlacement!.position - right.wordPlacement!.position);

  const nonPhraseEntries = memberships.flatMap((membership): LibraryEntry[] => {
    const record = cardById.get(membership.cardId);
    if (!record || record.content.type === "phrase" || placedWordIds.has(record.id)) return [];
    const sources = (sourcesByCard.get(record.id) ?? [])
      .sort((left, right) => provenanceOrder(deckId, left, right))
      .map((row) => row.source);
    return [{
      key: JSON.stringify([deckId, record.id]),
      cardId: record.id,
      card: record.content,
      membership,
      sources,
    }];
  });
  const chunks = nonPhraseEntries
    .filter((entry) => entry.card.type === "chunk")
    .sort((left, right) => (left.membership?.position ?? 0) - (right.membership?.position ?? 0));
  const words = nonPhraseEntries
    .filter((entry) => entry.card.type === "word")
    .sort((left, right) => (left.membership?.position ?? 0) - (right.membership?.position ?? 0));
  return [...phraseEntries, ...wordEntries, ...chunks, ...words];
}

export async function getCardsByLang(lang: Lang, store: LibraryDb = db): Promise<LibraryEntry[]> {
  const records = await store.cards.where("lang").equals(lang).toArray();
  const cardIds = records.map((record) => record.id);
  const sourcesByCard = await getProvenanceByCard(cardIds, store);
  return records
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
    .map((record) => ({
      key: record.id,
      cardId: record.id,
      card: record.content,
      sources: (sourcesByCard.get(record.id) ?? [])
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
        .map((source) => source.source),
    }));
}

export interface LangStarredData {
  entries: LibraryEntry[];
  groups: Group[];
  starredCount: number;
}

/**
 * Loads all starred cards, starred exchanges, and starred conversations across every
 * phrasebook in `lang`. Groups stay in deck-recency then topic-position order.
 */
export async function getStarredByLang(
  lang: Lang,
  store: LibraryDb = db,
): Promise<LangStarredData> {
  const decks = (await getDecks(lang, store)).sort((left, right) =>
    (right.lastAccessedAt ?? right.createdAt).localeCompare(left.lastAccessedAt ?? left.createdAt)
    || left.name.localeCompare(right.name)
    || left.id.localeCompare(right.id));
  if (decks.length === 0) return { entries: [], groups: [], starredCount: 0 };
  const perDeck = await Promise.all(decks.map(async (deck) => ({
    entries: await getCards(deck.id, store),
    groups: await getGroups(deck.id, store),
  })));
  const groups: Group[] = [];
  const entries: LibraryEntry[] = [];
  const starredCardIds = new Set<string>();
  let starredExchangeCount = 0;
  let starredConversationCount = 0;

  for (const { entries: deckEntries, groups: deckGroups } of perDeck) {
    const starredExchangeIds = new Set<string>();
    const starredConversationGroupIds = new Set<string>();
    const groupsWithStarredEntries = new Set<string>();

    for (const entry of deckEntries) {
      if (entry.membership?.starredAt == null) continue;
      starredCardIds.add(entry.cardId);
      const groupId = entry.occurrence?.groupId ?? entry.wordPlacement?.groupId;
      if (groupId) groupsWithStarredEntries.add(groupId);
    }

    for (const group of deckGroups) {
      let hasStarredGroup = false;
      for (const exchange of group.exchanges) {
        if (exchange.starredAt != null) {
          starredExchangeIds.add(exchange.id);
          starredExchangeCount += 1;
          hasStarredGroup = true;
        }
      }
      if (group.conversationStarredAt != null) {
        starredConversationGroupIds.add(group.id);
        starredConversationCount += 1;
        hasStarredGroup = true;
      }
      if (hasStarredGroup || groupsWithStarredEntries.has(group.id)) {
        groups.push(group);
      }
    }

    for (const entry of deckEntries) {
      const isCardStarred = entry.membership?.starredAt != null;
      const inStarredExchange = entry.occurrence?.section === "likelyExchanges"
        && entry.occurrence.exchangeId !== undefined
        && starredExchangeIds.has(entry.occurrence.exchangeId);
      const inStarredConversation = entry.occurrence?.section === "exampleConversation"
        && entry.occurrence.groupId !== undefined
        && starredConversationGroupIds.has(entry.occurrence.groupId);
      if (isCardStarred || inStarredExchange || inStarredConversation) {
        entries.push(entry);
      }
    }
  }

  return {
    entries,
    groups,
    starredCount: starredCardIds.size + starredExchangeCount + starredConversationCount,
  };
}

export async function getReviewCards(
  deckId: string,
  store: LibraryDb = db,
): Promise<LibraryEntry[]> {
  const entries = await getCards(deckId, store);
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (!entry.membership?.starredAt) return false;
    if (seen.has(entry.cardId)) return false;
    seen.add(entry.cardId);
    return true;
  });
}

export function applyCardOrder<T>(entries: readonly T[], order: DeckOrder): T[] {
  const ordered = [...entries];
  if (order === "reverse") return ordered.reverse();
  if (order === "random") {
    for (let index = ordered.length - 1; index > 0; index -= 1) {
      const replacement = Math.floor(Math.random() * (index + 1));
      [ordered[index], ordered[replacement]] = [ordered[replacement], ordered[index]];
    }
  }
  return ordered;
}

function candidatesValue(value: unknown): Candidate[] {
  if (!Array.isArray(value)) throw new Error("candidates must be an array");
  return value.map((candidate, index) => validateCandidate(candidate, `candidates[${index}]`));
}

async function nextMembershipPosition(
  deckId: string,
  type: Card["type"],
  store: LibraryDb,
): Promise<number> {
  const [memberships, cards] = await Promise.all([
    store.memberships.where("deckId").equals(deckId).toArray(),
    store.cards.toArray(),
  ]);
  const typeByCardId = new Map(cards.map((card) => [card.id, card.type]));
  return memberships
    .filter((membership) => typeByCardId.get(membership.cardId) === type)
    .reduce((maximum, membership) => Math.max(maximum, membership.position + 1), 0);
}

export async function importCards(
  value: Candidate[],
  deckId: string | null = null,
  store: LibraryDb = db,
): Promise<void> {
  const candidates = structuredClone(candidatesValue(value));
  const now = isoNow();
  await store.transaction(
    "rw",
    [store.cards, store.decks, store.memberships, store.occurrences, store.provenance],
    async () => {
      const deck = deckId ? await store.decks.get(deckId) : undefined;
      if (deckId && !deck) throw new Error(`Deck ${deckId} does not exist.`);
      if (deck) {
        for (const [index, candidate] of candidates.entries()) {
          if (candidate.card.lang !== deck.lang) {
            throw new Error(`candidates[${index}].card.lang must equal deck lang`);
          }
        }
      }
      const membershipPositions: Record<Card["type"], number> = {
        word: deckId ? await nextMembershipPosition(deckId, "word", store) : 0,
        phrase: deckId ? await nextMembershipPosition(deckId, "phrase", store) : 0,
        chunk: deckId ? await nextMembershipPosition(deckId, "chunk", store) : 0,
      };
      const phraseCount = deckId
        ? candidates.filter((candidate) => candidate.card.type === "phrase").length
        : 0;
      if (deckId && phraseCount > 0) {
        const existing = await store.occurrences
          .where("deckId")
          .equals(deckId)
          .filter((occurrence) => occurrence.groupId === undefined)
          .toArray();
        await Promise.all(existing.map((occurrence) =>
          store.occurrences.update(occurrence.id, { position: occurrence.position + phraseCount })));
      }
      let phrasePosition = 0;
      for (const candidate of candidates) {
        const record = await resolveCard(candidate.card, store, now);
        if (deckId) {
          const existingMembership = await store.memberships.get([deckId, record.id]);
          if (!existingMembership) {
            await ensureMembership(
              deckId,
              record.id,
              membershipPositions[record.type],
              now,
              store,
            );
            membershipPositions[record.type] += 1;
          }
          if (candidate.card.type === "phrase") {
            await store.occurrences.add({
              id: uuid(),
              deckId,
              cardId: record.id,
              position: phrasePosition,
              translation: candidate.card.translation,
            });
            phrasePosition += 1;
          }
        }
        if (candidate.card.type === "word") {
          for (const source of candidate.sources ?? []) {
            await addProvenance(record.id, deckId ?? "", source, now, store);
          }
        }
      }
    },
  );
}

interface CardIdTarget {
  cardId: string;
}

function isCardIdTarget(value: CardIdTarget | Candidate): value is CardIdTarget {
  return "cardId" in value;
}

export async function toggleCardStar(
  deckId: string,
  target: CardIdTarget | Candidate,
  store: LibraryDb = db,
): Promise<{ cardId: string; starredAt: string | null }> {
  let candidate: Candidate | undefined;
  let requestedCardId: string | undefined;
  if (isCardIdTarget(target)) {
    const fields = objectValue(target, "target");
    assertExactFields(fields, ["cardId"], "target");
    requestedCardId = requiredString(target.cardId, "target.cardId");
  } else {
    candidate = structuredClone(validateCandidate(target, "target"));
  }
  const now = isoNow();
  return store.transaction(
    "rw",
    [store.cards, store.decks, store.memberships, store.occurrences, store.provenance],
    async () => {
      const deck = await store.decks.get(deckId);
      if (!deck) throw new Error(`Deck ${deckId} does not exist.`);
      if (candidate && candidate.card.lang !== deck.lang) {
        throw new Error("target.card.lang must equal deck lang");
      }
      const record = candidate
        ? await resolveCard(candidate.card, store, now)
        : await store.cards.get(requestedCardId ?? "");
      if (!record) throw new Error(`Card ${requestedCardId ?? ""} does not exist.`);
      if (record.lang !== deck.lang) throw new Error("Card language must equal deck language.");
      const existingMembership = await store.memberships.get([deckId, record.id]);
      let membership = existingMembership;
      if (!membership) {
        membership = await ensureMembership(
          deckId,
          record.id,
          await nextMembershipPosition(deckId, record.type, store),
          now,
          store,
        );
      }
      if (candidate?.card.type === "word") {
        for (const source of candidate.sources ?? []) {
          await addProvenance(record.id, deckId, source, now, store);
        }
      }
      if (record.content.type === "phrase") {
        const occurrence = await store.occurrences
          .where("deckId")
          .equals(deckId)
          .filter((row) => row.cardId === record.id)
          .first();
        if (!occurrence) {
          const groupless = await store.occurrences
            .where("deckId")
            .equals(deckId)
            .filter((row) => row.groupId === undefined)
            .toArray();
          await Promise.all(groupless.map((row) =>
            store.occurrences.update(row.id, { position: row.position + 1 })));
          await store.occurrences.add({
            id: uuid(),
            deckId,
            cardId: record.id,
            position: 0,
            translation: candidate?.card.translation ?? record.content.translation,
          });
        }
      }
      const starredAt = membership.starredAt ? null : now;
      await store.memberships.update([deckId, record.id], { starredAt });
      return { cardId: record.id, starredAt };
    },
  );
}

export async function toggleExchangeStar(
  deckId: string,
  groupId: string,
  exchangeId: string,
  store: LibraryDb = db,
): Promise<{ groupId: string; exchangeId: string; starredAt: string | null }> {
  requiredString(deckId, "deckId");
  requiredString(groupId, "groupId");
  requiredString(exchangeId, "exchangeId");
  const now = isoNow();
  return store.transaction("rw", [store.decks, store.groups], async () => {
    const deck = await store.decks.get(deckId);
    if (!deck) throw new Error(`Deck ${deckId} does not exist.`);
    const group = await store.groups.get(groupId);
    if (!group || group.deckId !== deckId) throw new Error(`Group ${groupId} does not exist in deck ${deckId}.`);
    const index = group.exchanges.findIndex((exchange) => exchange.id === exchangeId);
    if (index === -1) throw new Error(`Exchange ${exchangeId} does not exist in group ${groupId}.`);
    const current = group.exchanges[index];
    const starredAt = current.starredAt ? null : now;
    const exchanges = group.exchanges.map((exchange, position) =>
      position === index ? { ...exchange, starredAt } : exchange);
    await store.groups.update(groupId, { exchanges });
    return { groupId, exchangeId, starredAt };
  });
}

export async function toggleConversationStar(
  deckId: string,
  groupId: string,
  store: LibraryDb = db,
): Promise<{ groupId: string; starredAt: string | null }> {
  requiredString(deckId, "deckId");
  requiredString(groupId, "groupId");
  const now = isoNow();
  return store.transaction("rw", [store.decks, store.groups], async () => {
    const deck = await store.decks.get(deckId);
    if (!deck) throw new Error(`Deck ${deckId} does not exist.`);
    const group = await store.groups.get(groupId);
    if (!group || group.deckId !== deckId) throw new Error(`Group ${groupId} does not exist in deck ${deckId}.`);
    const starredAt = group.conversationStarredAt ? null : now;
    await store.groups.update(groupId, { conversationStarredAt: starredAt });
    return { groupId, starredAt };
  });
}

function entryBucket(entry: LibraryEntry): string {
  if (entry.occurrence) {
    const row = entry.occurrence;
    return `phrase:${JSON.stringify([row.groupId, row.section, row.exchangeId, row.turnIndex])}`;
  }
  if (entry.wordPlacement) return `word:${entry.wordPlacement.familyId}`;
  return entry.card.type;
}

async function normalizeDeckPositions(deckId: string, store: LibraryDb): Promise<void> {
  const occurrences = await store.occurrences.where("deckId").equals(deckId).sortBy("position");
  const occurrenceBuckets = new Map<string, Occurrence[]>();
  for (const row of occurrences) {
    const bucket = JSON.stringify([row.groupId, row.section, row.exchangeId, row.turnIndex]);
    const rows = occurrenceBuckets.get(bucket) ?? [];
    rows.push(row);
    occurrenceBuckets.set(bucket, rows);
  }
  for (const rows of occurrenceBuckets.values()) {
    for (const [position, row] of rows.entries()) {
      row.position = position;
      await store.occurrences.put(row);
    }
  }
  const words = await store.topicWords.where("deckId").equals(deckId).sortBy("position");
  const wordPositions = new Map<string, number>();
  for (const row of words) {
    const position = wordPositions.get(row.familyId) ?? 0;
    await store.topicWords.update(row.id, { position });
    wordPositions.set(row.familyId, position + 1);
  }
  const memberships = await store.memberships.where("deckId").equals(deckId).sortBy("position");
  const records = await store.cards.bulkGet(memberships.map((row) => row.cardId));
  const positions: Record<Card["type"], number> = { phrase: 0, word: 0, chunk: 0 };
  for (const [index, row] of memberships.entries()) {
    const record = records[index];
    if (record) await store.memberships.update([deckId, row.cardId], { position: positions[record.type]++ });
  }
}

export async function updateDeckEntryOrder(
  deckId: string,
  entryKeys: readonly string[],
  store: LibraryDb = db,
): Promise<void> {
  if (new Set(entryKeys).size !== entryKeys.length) {
    throw new Error("entryKeys must not contain duplicates.");
  }
  await store.transaction(
    "rw",
    [
      store.cards,
      store.decks,
      store.groups,
      store.memberships,
      store.occurrences,
      store.provenance,
      store.topicWords,
    ],
    async () => {
      if (!await store.decks.get(deckId)) throw new Error(`Deck ${deckId} does not exist.`);
      const entries = await getCards(deckId, store);
      const entryByKey = new Map(entries.map((entry) => [entry.key, entry]));
      if (entryKeys.length !== entries.length
        || entryKeys.some((key) => !entryByKey.has(key))) {
        throw new Error("entryKeys must contain every current entry exactly once.");
      }
      const ordered = entryKeys.map((key) => entryByKey.get(key)!);
      if (ordered.some((entry, index) => entryBucket(entry) !== entryBucket(entries[index]))) {
        throw new Error("Entries may only be reordered within their topic and section.");
      }
      const bucketPositions = new Map<string, number>();
      const membershipPositions: Record<Card["type"], number> = { phrase: 0, word: 0, chunk: 0 };
      const seenMemberships = new Set<string>();
      for (const entry of ordered) {
        const bucket = entryBucket(entry);
        const position = bucketPositions.get(bucket) ?? 0;
        if (entry.occurrence) {
          await store.occurrences.update(entry.occurrence.id, { position });
        } else if (entry.wordPlacement) {
          await store.topicWords.update(entry.wordPlacement.id, { position });
        }
        bucketPositions.set(bucket, position + 1);
        if (entry.membership && !seenMemberships.has(entry.cardId)) {
          await store.memberships.update([deckId, entry.cardId], { position: membershipPositions[entry.card.type]++ });
          seenMemberships.add(entry.cardId);
        }
      }
      await normalizeDeckPositions(deckId, store);
    },
  );
}

export async function getLangs(store: LibraryDb = db): Promise<Lang[]> {
  const cards = await store.cards.toArray();
  return [...new Set(cards.map((card) => card.lang))].sort();
}

export async function removeCardFromDeck(
  cardId: string,
  deckId: string,
  store: LibraryDb = db,
): Promise<void> {
  await store.transaction("rw", [store.cards, store.memberships, store.occurrences, store.topicWords], async () => {
    await store.memberships.delete([deckId, cardId]);
    await store.occurrences.where("deckId").equals(deckId).filter((row) => row.cardId === cardId).delete();
    await store.topicWords.where("deckId").equals(deckId).filter((row) => row.cardId === cardId).delete();
    await normalizeDeckPositions(deckId, store);
  });
}

export async function deleteDeck(deckId: string, store: LibraryDb = db): Promise<void> {
  await store.transaction(
    "rw",
    [store.decks, store.groups, store.memberships, store.occurrences, store.topicWords],
    async () => {
      await store.groups.where("deckId").equals(deckId).delete();
      await store.memberships.where("deckId").equals(deckId).delete();
      await store.occurrences.where("deckId").equals(deckId).delete();
      await store.topicWords.where("deckId").equals(deckId).delete();
      await store.decks.delete(deckId);
    },
  );
}

function validateDeck(value: unknown, path: string): Deck {
  const row = objectValue(value, path);
  assertExactFields(
    row,
    ["id", "name", "lang", "createdAt", "lastAccessedAt", "mode", "order", "readingDisplay", "generation", "illustration"],
    path,
  );
  const deck: Deck = {
    id: uuidString(row.id, `${path}.id`),
    name: requiredString(row.name, `${path}.name`, 500),
    lang: enumValue(row.lang, CONTENT_LANGUAGES, `${path}.lang`),
    createdAt: isoTimestamp(row.createdAt, `${path}.createdAt`),
    mode: enumValue(row.mode, MODES, `${path}.mode`),
    order: enumValue(row.order, ORDERS, `${path}.order`),
    readingDisplay: enumValue(row.readingDisplay, READING_DISPLAYS, `${path}.readingDisplay`),
  };
  if (Object.hasOwn(row, "lastAccessedAt")) {
    deck.lastAccessedAt = isoTimestamp(row.lastAccessedAt, `${path}.lastAccessedAt`);
  }
  if (Object.hasOwn(row, "generation")) {
    deck.generation = validateGeneration(row.generation, `${path}.generation`);
  }
  if (Object.hasOwn(row, "illustration")) {
    deck.illustration = validateDeckIllustration(row.illustration, `${path}.illustration`);
  }
  return deck;
}

function validateCardRecord(value: unknown, path: string): CardRecord {
  const row = objectValue(value, path);
  assertExactFields(row, ["id", "identityKey", "lang", "type", "createdAt", "content"], path);
  const content = validateCard(row.content, `${path}.content`);
  const identityKey = requiredString(row.identityKey, `${path}.identityKey`);
  if (identityKey !== cardIdentity(content)) throw new Error(`${path}.identityKey is invalid`);
  const lang = enumValue(row.lang, CONTENT_LANGUAGES, `${path}.lang`);
  if (lang !== content.lang) throw new Error(`${path}.lang must equal content.lang`);
  const type = enumValue(row.type, ["word", "phrase", "chunk"], `${path}.type`);
  if (type !== content.type) throw new Error(`${path}.type must equal content.type`);
  return {
    id: uuidString(row.id, `${path}.id`),
    identityKey,
    lang,
    type,
    createdAt: isoTimestamp(row.createdAt, `${path}.createdAt`),
    content,
  };
}

function validateGroup(value: unknown, path: string): Group {
  const row = objectValue(value, path);
  assertExactFields(row, ["id", "deckId", "title", "position", "exchanges", "wordFamilies", "conversationStarredAt"], path);
  const optionalStar = (raw: Record<string, unknown>, field: string, fieldPath: string): { [key: string]: string | null } => {
    if (!Object.hasOwn(raw, field)) return {};
    const starValue = raw[field];
    if (starValue !== null && typeof starValue !== "string") {
      throw new Error(`${fieldPath} must be an ISO timestamp or null`);
    }
    return { [field]: starValue === null ? null : isoTimestamp(starValue, fieldPath) };
  };
  const exchanges = ((): Group["exchanges"] => {
    if (!Array.isArray(row.exchanges)) throw new Error(`${path}.exchanges must be an array`);
    const rows = row.exchanges.map((value, index) => {
      const itemPath = `${path}.exchanges[${index}]`;
      const item = objectValue(value, itemPath);
      assertExactFields(item, ["id", "title", "position", "starredAt"], itemPath);
      return {
        id: uuidString(item.id, `${itemPath}.id`),
        title: requiredString(item.title, `${itemPath}.title`, 500),
        position: nonnegativeInteger(item.position, `${itemPath}.position`),
        ...optionalStar(item, "starredAt", `${itemPath}.starredAt`),
      };
    });
    assertContiguousPositions(rows, `${path}.exchanges`);
    return rows;
  })();
  const wordFamilies = ((): Group["wordFamilies"] => {
    if (!Array.isArray(row.wordFamilies)) throw new Error(`${path}.wordFamilies must be an array`);
    const rows = row.wordFamilies.map((value, index) => {
      const itemPath = `${path}.wordFamilies[${index}]`;
      const item = objectValue(value, itemPath);
      assertExactFields(item, ["id", "title", "position"], itemPath);
      return {
        id: uuidString(item.id, `${itemPath}.id`),
        title: requiredString(item.title, `${itemPath}.title`, 500),
        position: nonnegativeInteger(item.position, `${itemPath}.position`),
      };
    });
    assertContiguousPositions(rows, `${path}.wordFamilies`);
    return rows;
  })();
  return {
    id: uuidString(row.id, `${path}.id`),
    deckId: uuidString(row.deckId, `${path}.deckId`),
    title: requiredString(row.title, `${path}.title`, 500),
    position: nonnegativeInteger(row.position, `${path}.position`),
    exchanges,
    wordFamilies,
    ...optionalStar(row, "conversationStarredAt", `${path}.conversationStarredAt`),
  };
}

function validateMembership(value: unknown, path: string): Membership {
  const row = objectValue(value, path);
  assertExactFields(row, ["deckId", "cardId", "createdAt", "position", "starredAt"], path);
  if (row.starredAt !== null && typeof row.starredAt !== "string") {
    throw new Error(`${path}.starredAt must be an ISO timestamp or null`);
  }
  return {
    deckId: uuidString(row.deckId, `${path}.deckId`),
    cardId: uuidString(row.cardId, `${path}.cardId`),
    createdAt: isoTimestamp(row.createdAt, `${path}.createdAt`),
    position: nonnegativeInteger(row.position, `${path}.position`),
    starredAt: row.starredAt === null ? null : isoTimestamp(row.starredAt, `${path}.starredAt`),
  };
}

function validateOccurrence(value: unknown, path: string): Occurrence {
  const row = objectValue(value, path);
  assertExactFields(
    row,
    ["id", "deckId", "groupId", "section", "cardId", "position", "translation", "speaker", "exchangeId", "turnIndex"],
    path,
  );
  const occurrence: Occurrence = {
    id: uuidString(row.id, `${path}.id`),
    deckId: uuidString(row.deckId, `${path}.deckId`),
    cardId: uuidString(row.cardId, `${path}.cardId`),
    position: nonnegativeInteger(row.position, `${path}.position`),
    translation: requiredString(row.translation, `${path}.translation`),
  };
  if (Object.hasOwn(row, "groupId")) {
    occurrence.groupId = uuidString(row.groupId, `${path}.groupId`);
    occurrence.section = enumValue(row.section, ["thingsToSay", "likelyExchanges", "exampleConversation"], `${path}.section`);
  }
  if (Object.hasOwn(row, "speaker")) {
    occurrence.speaker = enumValue(row.speaker, ["you", "partner"], `${path}.speaker`);
  }
  if (!occurrence.groupId && Object.hasOwn(row, "section")) {
    throw new Error(`${path}.section requires a group`);
  }
  if (occurrence.section === "likelyExchanges" || occurrence.section === "exampleConversation") {
    if (!occurrence.speaker) throw new Error(`${path}.speaker is required for conversation`);
  } else if (occurrence.speaker) {
    throw new Error(`${path} may have speaker only in conversation`);
  }
  if (occurrence.section === "likelyExchanges") {
    occurrence.exchangeId = uuidString(row.exchangeId, `${path}.exchangeId`);
    occurrence.turnIndex = nonnegativeInteger(row.turnIndex, `${path}.turnIndex`);
    if (occurrence.turnIndex > 3) throw new Error(`${path}.turnIndex must be at most 3`);
  } else if (Object.hasOwn(row, "exchangeId") || Object.hasOwn(row, "turnIndex")) {
    throw new Error(`${path} may have exchangeId/turnIndex only in likelyExchanges`);
  }
  return occurrence;
}

function validateTopicWord(value: unknown, path: string): TopicWordPlacement {
  const row = objectValue(value, path);
  assertExactFields(row, ["id", "deckId", "groupId", "familyId", "cardId", "position"], path);
  return {
    id: uuidString(row.id, `${path}.id`),
    deckId: uuidString(row.deckId, `${path}.deckId`),
    groupId: uuidString(row.groupId, `${path}.groupId`),
    familyId: uuidString(row.familyId, `${path}.familyId`),
    cardId: uuidString(row.cardId, `${path}.cardId`),
    position: nonnegativeInteger(row.position, `${path}.position`),
  };
}

function validateProvenance(value: unknown, path: string): Provenance {
  const row = objectValue(value, path);
  assertExactFields(row, ["id", "cardId", "deckId", "sourceKey", "source", "createdAt"], path);
  const source = validateEvidence(row.source, `${path}.source`);
  const sourceKey = requiredString(row.sourceKey, `${path}.sourceKey`);
  if (sourceKey !== evidenceIdentity(source)) throw new Error(`${path}.sourceKey is invalid`);
  const deckId = row.deckId === "" ? "" : uuidString(row.deckId, `${path}.deckId`);
  return {
    id: uuidString(row.id, `${path}.id`),
    cardId: uuidString(row.cardId, `${path}.cardId`),
    deckId,
    sourceKey,
    source,
    createdAt: isoTimestamp(row.createdAt, `${path}.createdAt`),
  };
}

function assertUnique(values: readonly string[], path: string): void {
  if (new Set(values).size !== values.length) throw new Error(`${path} must be unique`);
}

function assertContiguousPositions(
  rows: readonly { position: number }[],
  path: string,
): void {
  const positions = rows.map((row) => row.position).sort((left, right) => left - right);
  if (positions.some((position, index) => position !== index)) {
    throw new Error(`${path} positions must be unique and contiguous from zero`);
  }
}

function validateBackupGraph(backup: LibraryBackup): void {
  assertUnique(backup.cards.map((row) => row.id), "backup.cards ids");
  assertUnique(backup.cards.map((row) => row.identityKey), "backup.cards identityKeys");
  assertUnique(backup.decks.map((row) => row.id), "backup.decks ids");
  assertUnique(backup.groups.map((row) => row.id), "backup.groups ids");
  assertUnique(backup.occurrences.map((row) => row.id), "backup.occurrences ids");
  assertUnique(backup.topicWords.map((row) => row.id), "backup.topicWords ids");
  assertUnique([...backup.occurrences, ...backup.topicWords].map((row) => row.id), "backup entry ids");
  assertUnique(backup.provenance.map((row) => row.id), "backup.provenance ids");
  assertUnique(
    backup.memberships.map((row) => JSON.stringify([row.deckId, row.cardId])),
    "backup.memberships keys",
  );
  assertUnique(
    backup.provenance.map((row) => JSON.stringify([row.cardId, row.deckId, row.sourceKey])),
    "backup.provenance source keys",
  );

  const decks = new Map(backup.decks.map((row) => [row.id, row]));
  const cards = new Map(backup.cards.map((row) => [row.id, row]));
  const groups = new Map(backup.groups.map((row) => [row.id, row]));
  const occurrences = new Map(backup.occurrences.map((row) => [row.id, row]));
  const memberships = new Map(
    backup.memberships.map((row) => [JSON.stringify([row.deckId, row.cardId]), row]),
  );

  for (const group of backup.groups) {
    if (!decks.has(group.deckId)) throw new Error(`Group ${group.id} refers to a missing deck.`);
  }
  assertUnique([
    ...backup.groups.map((group) => group.id),
    ...backup.groups.flatMap((group) => [...group.exchanges, ...group.wordFamilies].map((row) => row.id)),
    ...backup.occurrences.map((row) => row.id),
    ...backup.topicWords.map((row) => row.id),
  ], "backup presentation ids");
  for (const deck of backup.decks) {
    assertContiguousPositions(
      backup.groups.filter((group) => group.deckId === deck.id),
      `Groups in deck ${deck.id}`,
    );
  }
  for (const membership of backup.memberships) {
    const deck = decks.get(membership.deckId);
    const card = cards.get(membership.cardId);
    if (!deck || !card) throw new Error("Membership refers to a missing deck or card.");
    if (deck.lang !== card.lang) throw new Error("Membership card language must equal deck language.");
  }
  for (const occurrence of backup.occurrences) {
    const deck = decks.get(occurrence.deckId);
    const card = cards.get(occurrence.cardId);
    if (!deck || !card || card.type !== "phrase") {
      throw new Error(`Occurrence ${occurrence.id} must refer to a Phrase and an existing deck.`);
    }
    if (deck.lang !== card.lang) throw new Error("Occurrence card language must equal deck language.");
    if (!memberships.has(JSON.stringify([occurrence.deckId, occurrence.cardId]))) {
      throw new Error(`Occurrence ${occurrence.id} has no matching membership.`);
    }
    if (occurrence.groupId) {
      const group = groups.get(occurrence.groupId);
      if (!group || group.deckId !== occurrence.deckId) {
        throw new Error(`Occurrence ${occurrence.id} has an invalid group.`);
      }
      if (occurrence.exchangeId && !group.exchanges.some((exchange) => exchange.id === occurrence.exchangeId)) {
        throw new Error(`Occurrence ${occurrence.id} has an invalid exchange.`);
      }
    }
  }
  for (const placement of backup.topicWords) {
    const card = cards.get(placement.cardId);
    const group = groups.get(placement.groupId);
    if (card?.type !== "word" || !group || group.deckId !== placement.deckId
      || !group.wordFamilies.some((family) => family.id === placement.familyId)
      || !memberships.has(JSON.stringify([placement.deckId, placement.cardId]))) {
      throw new Error(`Topic Word ${placement.id} requires a Word membership and an owned group.`);
    }
  }
  for (const membership of backup.memberships) {
    const card = cards.get(membership.cardId);
    if (card?.type === "phrase"
      && !backup.occurrences.some((row) =>
        row.deckId === membership.deckId && row.cardId === membership.cardId)) {
      throw new Error("Every Phrase membership must have an occurrence.");
    }
  }
  for (const deck of backup.decks) {
    const deckOccurrences = backup.occurrences.filter((row) => row.deckId === deck.id);
    assertContiguousPositions(
      deckOccurrences.filter((row) => row.groupId === undefined),
      `Group-less occurrences in deck ${deck.id}`,
    );
    for (const group of backup.groups.filter((row) => row.deckId === deck.id)) {
      for (const section of ["thingsToSay", "exampleConversation"] as const) {
        assertContiguousPositions(
          deckOccurrences.filter((row) => row.groupId === group.id && row.section === section),
          `${section} in group ${group.id}`,
        );
      }
      for (const exchange of group.exchanges) {
        const rows = deckOccurrences.filter((row) => row.groupId === group.id && row.exchangeId === exchange.id);
        for (const turnIndex of new Set(rows.map((row) => row.turnIndex))) {
          const turn = rows.filter((row) => row.turnIndex === turnIndex);
          assertContiguousPositions(turn, `Turn ${turnIndex} in exchange ${exchange.id}`);
          if (new Set(turn.map((row) => row.speaker)).size !== 1) {
            throw new Error(`Turn ${turnIndex} in exchange ${exchange.id} must have one speaker.`);
          }
        }
      }
      for (const family of group.wordFamilies) {
        assertContiguousPositions(
          backup.topicWords.filter((row) => row.groupId === group.id && row.familyId === family.id),
          `Words in family ${family.id}`,
        );
      }
    }
    for (const type of ["phrase", "word", "chunk"] as const) {
      assertContiguousPositions(
        backup.memberships.filter((membership) => cards.get(membership.cardId)?.type === type
          && membership.deckId === deck.id),
        `${type} memberships in deck ${deck.id}`,
      );
    }
  }
  const validateResolvedSourceRef = (
    source: Evidence,
    lang: Lang,
    path: string,
  ): void => {
    const ref = source.ref;
    if (!ref) return;
    const referencedCard = ref.cardId ? cards.get(ref.cardId) : undefined;
    if (referencedCard && (referencedCard.type !== "phrase" || referencedCard.lang !== lang)) {
      throw new Error(`${path}.ref.cardId must resolve to a Phrase of the same language.`);
    }
    const referencedOccurrence = ref.occurrenceId ? occurrences.get(ref.occurrenceId) : undefined;
    if (!referencedOccurrence) return;
    const occurrenceCard = cards.get(referencedOccurrence.cardId);
    if (!occurrenceCard || occurrenceCard.type !== "phrase" || occurrenceCard.lang !== lang) {
      throw new Error(`${path}.ref.occurrenceId has the wrong language or type.`);
    }
    if (ref.cardId && ref.cardId !== referencedOccurrence.cardId) {
      throw new Error(`${path}.ref cardId and occurrenceId disagree.`);
    }
  };
  for (const card of backup.cards) {
    if (card.content.type === "chunk") {
      validateResolvedSourceRef(card.content.source, card.lang, `Card ${card.id}.content.source`);
    }
  }
  for (const row of backup.provenance) {
    const target = cards.get(row.cardId);
    if (!target || target.type !== "word") {
      throw new Error(`Provenance ${row.id} must refer to a Word.`);
    }
    if (row.source.snapshot.lang !== target.lang) {
      throw new Error(`Provenance ${row.id} language must equal its Word language.`);
    }
    validateResolvedSourceRef(row.source, target.lang, `Provenance ${row.id}.source`);
  }
}

function validateLibraryBackup(value: unknown): LibraryBackup {
  const data = objectValue(value, "backup");
  assertExactFields(
    data,
    ["schemaVersion", "cards", "decks", "groups", "memberships", "occurrences", "topicWords", "provenance"],
    "backup",
  );
  if (data.schemaVersion !== LIBRARY_SCHEMA_VERSION) {
    throw new Error("Unsupported library schema version; expected 4.");
  }
  const collection = <T>(
    raw: unknown,
    path: string,
    validator: (item: unknown, itemPath: string) => T,
  ): T[] => {
    if (!Array.isArray(raw)) throw new Error(`${path} must be an array`);
    return raw.map((item, index) => validator(item, `${path}[${index}]`));
  };
  const backup: LibraryBackup = {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    cards: collection(data.cards, "backup.cards", validateCardRecord),
    decks: collection(data.decks, "backup.decks", validateDeck),
    groups: collection(data.groups, "backup.groups", validateGroup),
    memberships: collection(data.memberships, "backup.memberships", validateMembership),
    occurrences: collection(data.occurrences, "backup.occurrences", validateOccurrence),
    topicWords: collection(data.topicWords, "backup.topicWords", validateTopicWord),
    provenance: collection(data.provenance, "backup.provenance", validateProvenance),
  };
  validateBackupGraph(backup);
  return backup;
}

export async function exportAllData(store: LibraryDb = db): Promise<LibraryBackup> {
  return store.transaction(
    "r",
    [
      store.cards,
      store.decks,
      store.groups,
      store.memberships,
      store.occurrences,
      store.provenance,
      store.topicWords,
    ],
    async () => ({
      schemaVersion: LIBRARY_SCHEMA_VERSION,
      cards: await store.cards.toArray(),
      decks: await store.decks.toArray(),
      groups: await store.groups.toArray(),
      memberships: await store.memberships.toArray(),
      occurrences: await store.occurrences.toArray(),
      topicWords: await store.topicWords.toArray(),
      provenance: await store.provenance.toArray(),
    }),
  );
}

export async function restoreAllData(value: unknown, store: LibraryDb = db): Promise<void> {
  const backup = structuredClone(validateLibraryBackup(value));
  await store.transaction(
    "rw",
    [
      store.cards,
      store.decks,
      store.groups,
      store.memberships,
      store.occurrences,
      store.provenance,
      store.topicWords,
    ],
    async () => {
      await Promise.all([
        store.provenance.clear(),
        store.occurrences.clear(),
        store.topicWords.clear(),
        store.memberships.clear(),
        store.groups.clear(),
        store.cards.clear(),
        store.decks.clear(),
      ]);
      await store.decks.bulkAdd(backup.decks);
      await store.cards.bulkAdd(backup.cards);
      await store.groups.bulkAdd(backup.groups);
      await store.memberships.bulkAdd(backup.memberships);
      await store.occurrences.bulkAdd(backup.occurrences);
      await store.topicWords.bulkAdd(backup.topicWords);
      await store.provenance.bulkAdd(backup.provenance);
    },
  );
}
