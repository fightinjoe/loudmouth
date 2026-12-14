import type { Lang } from "@catchphrase/card-schema";
import {
  getReviewCards,
  updateDeckAccessTime,
  updateDeckEntryOrder,
} from "../js/db";
import type { AppHost, AppTransitions } from "../js/app-types";
import type {
  Deck,
  DeckMode,
  DeckOrder,
  Group,
  LibraryEntry,
  ReadingDisplay,
} from "../js/library-types";
import {
  entryTab,
  getDeckTabs,
  getLanguageStarredTabs,
  getStarredCollection,
  getTopics,
  resolveTab,
  starsLabel,
  type DeckTab,
  type TabKey,
  type TabSection,
} from "../js/phrasebook-tabs";
import { setAttrSafe, setListHTMLSafe } from "../js/uiState";
import { cancel as cancelSpeech, speakAll, ttsText } from "../js/tts";
import { getSessionState, saveSessionState, type ReadingSessionState, type SavedGroupState } from "../js/preferences";
import { icon } from "../components/icon";
import { registerCardActions } from "./content-pane-actions";
import { wireContentGestures } from "./content-pane-gestures";
import { createPhrasebookDetent } from "./phrasebook-detent";
import { loadDeckData } from "./content-pane-load";
import {
  defaultGroupState,
  groupLabelAria,
  groupStarAria,
  isGroupState,
  phrasebookColor,
  renderBrowseBody,
  renderDeckBody,
  renderIllustration,
  renderPage,
  renderSection,
  renderTabs,
  type ContentBrowse,
  type GroupState,
} from "./content-pane-render";

export interface SystemLanguageDeck {
  id: `lang:${Lang}`;
  name: string;
  lang: Lang;
  mode: DeckMode;
  order: DeckOrder;
  readingDisplay: ReadingDisplay;
  system: true;
}

export type ContentDeck = Deck | SystemLanguageDeck;

export function isStoredDeck(deck: ContentDeck | null): deck is Deck {
  return deck !== null && !("system" in deck);
}

function isSystemDeck(deck: ContentDeck | null): deck is SystemLanguageDeck {
  return deck !== null && "system" in deck && deck.system;
}

export interface ContentStarPatch {
  deckId: string;
  cardId: string;
  starredAt: string | null;
}

export interface ContentGroupStarPatch {
  deckId: string;
  groupId: string;
  exchangeId?: string;
  starredAt: string | null;
}

export interface ContentSlice {
  deckId: string | null;
  deck: ContentDeck | null;
  cards: LibraryEntry[];
  groups: Group[];
  editMode: boolean;
  editOrder: string[] | null;
  /** Category tab; it persists when another phrasebook opens. A tab the phrasebook lacks shows Words. */
  tab: TabKey;
  starPatch: ContentStarPatch | null;
  groupStarPatch: ContentGroupStarPatch | null;
  revealRequest: { entryKey: string; nonce: number } | null;
  reload: number;
  browse: ContentBrowse | null;
}

export interface ContentLoadResult {
  deck: ContentDeck | null;
  cards: LibraryEntry[];
  groups: Group[];
}

const initialState: ContentSlice = {
  deckId: null,
  deck: null,
  cards: [],
  groups: [],
  editMode: false,
  editOrder: null,
  tab: "words",
  starPatch: null,
  groupStarPatch: null,
  revealRequest: null,
  reload: 0,
  browse: null,
};

const transitions = {
  "content/select-deck": (slice, { id }) => ({
    ...slice,
    deckId: id,
    browse: null,
    ...(id !== slice.deckId
      ? {
        deck: null,
        cards: [],
        groups: [],
        starPatch: null,
        groupStarPatch: null,
        revealRequest: null,
      }
      : {}),
  }),

  "content/reload-deck": (slice) => ({
    ...slice,
    reload: slice.reload + 1,
  }),

  "content/loaded": (slice, { deck, cards, groups }) => ({
    ...slice,
    deckId: deck?.id ?? null,
    deck,
    cards,
    groups: groups ?? [],
    editMode: false,
    editOrder: null,
    browse: null,
    starPatch: null,
    groupStarPatch: null,
  }),

  "content/illustration-updated": (slice, { deckId, illustration }) => {
    if (!isStoredDeck(slice.deck) || slice.deck.id !== deckId
      || slice.deck.illustration?.requestId !== illustration.requestId
      || (slice.deck.illustration.state === "ready" && illustration.state !== "ready")) return slice;
    return { ...slice, deck: { ...slice.deck, illustration } };
  },

  "content/cards-changed": (slice, { cards, groups, deckId }) => {
    if (deckId !== undefined && deckId !== slice.deckId) return slice;
    return {
      ...slice,
      cards,
      groups: groups ?? slice.groups,
      starPatch: null,
      groupStarPatch: null,
    };
  },

  "content/card-star-changed": (slice, { deckId, cardId, starredAt }) => {
    if (!isStoredDeck(slice.deck) || slice.deck.id !== deckId) return slice;
    let changed = false;
    const cards = slice.cards.map((entry) => {
      const membership = entry.membership;
      if (entry.cardId !== cardId || !membership || membership.deckId !== deckId) {
        return entry;
      }
      changed = true;
      return {
        ...entry,
        membership: { ...membership, starredAt },
      };
    });
    if (!changed) return slice;
    return { ...slice, cards, starPatch: { deckId, cardId, starredAt }, groupStarPatch: null };
  },

  "content/group-star-changed": (slice, { deckId, groupId, exchangeId, starredAt }) => {
    if (!isStoredDeck(slice.deck) || slice.deck.id !== deckId) return slice;
    let changed = false;
    const groups = slice.groups.map((group) => {
      if (group.id !== groupId || group.deckId !== deckId) return group;
      if (exchangeId !== undefined) {
        let exchangeMatched = false;
        const exchanges = group.exchanges.map((exchange) => {
          if (exchange.id !== exchangeId) return exchange;
          exchangeMatched = true;
          return { ...exchange, starredAt };
        });
        if (!exchangeMatched) return group;
        changed = true;
        return { ...group, exchanges };
      }
      changed = true;
      return { ...group, conversationStarredAt: starredAt };
    });
    if (!changed) return slice;
    return {
      ...slice,
      groups,
      starPatch: null,
      groupStarPatch: { deckId, groupId, ...(exchangeId !== undefined ? { exchangeId } : {}), starredAt },
    };
  },

  "content/set-tab": (slice, { tab }) => tab === slice.tab ? slice : { ...slice, tab },

  "content/reveal-entry": (slice, { entryKey }) => ({
    ...slice,
    revealRequest: { entryKey, nonce: (slice.revealRequest?.nonce ?? 0) + 1 },
  }),

  "content/enter-edit": (slice) => isStoredDeck(slice.deck)
    ? {
        ...slice,
        editMode: true,
        editOrder: slice.cards.map((entry) => entry.key),
      }
    : slice,
  // Replace only the reordered section's slots; persistence gets every entry key.
  "content/reorder": (slice, { pageOrder }) => {
    if (!slice.editMode || !slice.editOrder) return slice;
    const pageKeys = pageOrder.filter((key, index) =>
      slice.editOrder?.includes(key) && pageOrder.indexOf(key) === index);
    if (pageKeys.length < 2) return slice;
    const entries = pageKeys.map((key) => slice.cards.find((entry) => entry.key === key)!);
    const first = entries[0];
    if (entries.some((entry) =>
      entry.card.type !== first.card.type
      || entry.occurrence?.groupId !== first.occurrence?.groupId
      || entry.occurrence?.section !== first.occurrence?.section
      || entry.occurrence?.exchangeId !== first.occurrence?.exchangeId
      || entry.occurrence?.turnIndex !== first.occurrence?.turnIndex
      || entry.wordPlacement?.groupId !== first.wordPlacement?.groupId
      || entry.wordPlacement?.familyId !== first.wordPlacement?.familyId)) return slice;
    const pageSet = new Set(pageKeys);
    const current = slice.editOrder.filter((key) => pageSet.has(key));
    if (current.length !== pageKeys.length
      || current.every((key, index) => key === pageKeys[index])) return slice;
    let replacementIndex = 0;
    const editOrder = slice.editOrder.map((key) =>
      pageSet.has(key) ? pageKeys[replacementIndex++] : key);
    return { ...slice, editOrder };
  },

  "content/confirm-edit": (slice) => {
    if (!slice.editMode || !slice.editOrder) return slice;
    const byKey = new Map(slice.cards.map((entry) => [entry.key, entry]));
    const cards = slice.editOrder.flatMap((key) => {
      const entry = byKey.get(key);
      return entry ? [entry] : [];
    });
    return {
      ...slice,
      cards,
      editMode: false,
      editOrder: null,
      starPatch: null,
      groupStarPatch: null,
    };
  },

  "content/cancel-edit": (slice) => ({
    ...slice,
    editMode: false,
    editOrder: null,
  }),

  "content/browse": (slice, payload) => ({ ...slice, browse: payload }),
  "content/browse-back": (slice) => ({ ...slice, browse: null }),
} satisfies AppTransitions;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The change could not be saved.";
}

/** Group collapse toggle: collapsed/peek -> expanded, expanded -> collapsed (peek is initial-only). */
export function nextGroupState(state: string | undefined): GroupState {
  return state === "expanded" ? "collapsed" : "expanded";
}

/** Syncs a section group's transient collapse state and its heading button's ARIA state. */
export function setGroupState(group: HTMLElement, state: GroupState): void {
  group.dataset.groupState = state;
  const label = group.querySelector<HTMLElement>(".book-group-label");
  if (!label) return;
  label.setAttribute("aria-expanded", String(state !== "collapsed"));
  const title = label.querySelector('[data-region="section-title"]')?.textContent ?? "";
  if (title) label.setAttribute("aria-label", groupLabelAria(title, state));
}

const FLASH_CLASS = "card-flash";

const contentPane = {
  namespace: "content" as const,
  initialState,
  transitions,

  render(initial: ContentSlice): string {
    const colorAttr = initial.deck && !initial.browse ? ` data-phrasebook-color="${phrasebookColor(initial.deck)}"` : "";
    return `
      <div id="content-pane" class="content-pane absolute-inset flex-col bg-surface transition-transform"${initial.deck ? "" : " data-empty"}>
        <div class="meat screen flex-1 flex-col bg-surface overflow-hidden" data-region="content-body"${colorAttr}>
          ${renderDeckBody(initial.deck, initial.cards, initial.groups, initial.tab)}
        </div>
        <div id="reorder-handle" class="reorder-handle" aria-hidden="true"></div>
      </div>
    `;
  },

  bindEvents(rootEl: HTMLElement, host: AppHost): () => void {
    const { ui, delegate, stageEl } = host;
    if (!delegate || !stageEl) throw new Error("Content pane requires a delegate and stage element");
    const meatEl = rootEl.querySelector<HTMLElement>('[data-region="content-body"]');
    const handleEl = stageEl.querySelector<HTMLElement>(".shell-swipe-handle");
    const reorderHandleEl = rootEl.querySelector<HTMLElement>("#reorder-handle");
    if (!meatEl || !handleEl || !reorderHandleEl) {
      throw new Error("Content pane is missing required elements");
    }

    let disposed = false;
    let ownerVersion = 0;
    const isCurrentOwner = (version: number): boolean => !disposed && version === ownerVersion;
    let persistTimer: number | null = null;
    let pendingRestore: ReadingSessionState | null = getSessionState()?.reading ?? null;

    const clearPersistTimer = (): void => {
      if (persistTimer !== null) {
        window.clearTimeout(persistTimer);
        persistTimer = null;
      }
    };

    function isEdit(): boolean {
      return ui.get("content").editMode;
    }

    const persistReadingState = (): void => {
      clearPersistTimer();
      if (disposed) return;
      const slice = ui.get("content");
      if (!slice.deck || slice.browse || !isStoredDeck(slice.deck)) return;
      const reader = region("textbook-reader");
      const activeTab = (reader?.dataset.activeTab as TabKey | undefined) ?? slice.tab;
      const activePage = reader?.querySelector<HTMLElement>(`.book-page[data-tab="${activeTab}"]`);
      const groupStates: Record<string, SavedGroupState> = {};
      activePage?.querySelectorAll<HTMLElement>(".book-group[data-section-key]").forEach((group, index) => {
        const key = group.dataset.sectionKey;
        const state = group.dataset.groupState;
        const def = defaultGroupState(index, activeTab);
        if (key && (state === "expanded" || state === "collapsed") && state !== def) {
          groupStates[key] = state;
        }
      });
      const collapsed = detent.isCollapsed();
      const scrollTop = collapsed ? detent.getCardScrollTop() : 0;
      saveSessionState({
        reading: {
          deckId: slice.deck.id,
          tab: activeTab,
          scrollTop,
          ...(collapsed ? { headerCollapsed: true } : {}),
          ...(Object.keys(groupStates).length > 0 ? { groupStates } : {}),
        },
      });
    };

    const schedulePersistReading = (): void => {
      clearPersistTimer();
      if (disposed) return;
      persistTimer = window.setTimeout(persistReadingState, 150);
    };

    const detent = createPhrasebookDetent({
      meatEl,
      isEdit,
      onCardScroll: schedulePersistReading,
      onStateSettled: persistReadingState,
    });
    function visibleEntries(slice: ContentSlice): LibraryEntry[] {
      if (!slice.editMode || !slice.editOrder) return slice.cards;
      const byKey = new Map(slice.cards.map((entry) => [entry.key, entry]));
      return slice.editOrder.flatMap((key) => {
        const entry = byKey.get(key);
        return entry ? [entry] : [];
      });
    }

    const tabsFor = (slice: ContentSlice): DeckTab[] => isSystemDeck(slice.deck)
      ? getLanguageStarredTabs(visibleEntries(slice), slice.groups)
      : getDeckTabs(visibleEntries(slice), slice.groups);

    const region = (name: string): HTMLElement | null => meatEl.querySelector<HTMLElement>(`[data-region="${name}"]`);

    const showInlineError = (message: string | null): void => {
      const errorElement = region("content-error");
      if (!errorElement) return;
      errorElement.textContent = message ?? "";
      errorElement.hidden = message === null;
    };

    const patchStar = (patch: ContentStarPatch, entries: readonly LibraryEntry[]): void => {
      if (!entries.some((candidate) => candidate.cardId === patch.cardId)) return;
      const starred = patch.starredAt !== null;
      meatEl.querySelectorAll<HTMLElement>(".card-row-wrapper[data-card-id]")
        .forEach((wrapper) => {
          if (wrapper.dataset.cardId !== patch.cardId) return;
          wrapper.dataset.starred = String(starred);
        });
      meatEl.querySelectorAll<HTMLButtonElement>(".card-star[data-card-id]")
        .forEach((button) => {
          if (button.dataset.cardId !== patch.cardId) return;
          const entry = entries.find(
            (candidate) => candidate.key === button.dataset.entryKey,
          );
          button.dataset.selected = String(starred);
          button.setAttribute("aria-pressed", String(starred));
          button.setAttribute(
            "aria-label",
            `${starred ? "Unstar" : "Star"}: ${entry?.card.translation ?? ""}`,
          );
          button.innerHTML = icon(starred ? "star-fill" : "star");
        });
    };

    const syncStarsFab = (slice: ContentSlice, bump = false): void => {
      const reader = region("textbook-reader");
      const fab = region("stars-fab") as HTMLButtonElement | null;
      const countEl = region("stars-fab-count");
      const status = region("starred-status");
      if (!reader) return;
      const count = isStoredDeck(slice.deck) ? getStarredCollection(slice.cards, slice.groups).count : 0;
      const prevCount = Number(countEl?.textContent ?? "0");
      setAttrSafe(reader, "hasStars", String(count > 0));
      if (fab) {
        const empty = count === 0;
        fab.dataset.empty = String(empty);
        fab.setAttribute("aria-label", `Open ${starsLabel(count)}`);
        fab.tabIndex = empty ? -1 : 0;
        if (empty) fab.setAttribute("aria-hidden", "true");
        else fab.removeAttribute("aria-hidden");
        if (countEl) countEl.textContent = String(count);
        if (bump && count > prevCount) {
          fab.classList.remove("phrasebook-stars-fab--bump");
          void fab.offsetWidth;
          fab.classList.add("phrasebook-stars-fab--bump");
        }
      }
      if (status) status.textContent = `${starsLabel(count)} in this phrasebook.`;
    };

    const patchGroupStar = (patch: ContentGroupStarPatch, groups: readonly Group[]): void => {
      const group = groups.find((candidate) => candidate.id === patch.groupId);
      if (!group) return;
      const starred = patch.starredAt !== null;
      const kind = patch.exchangeId !== undefined ? "exchange" : "conversation";
      const title = patch.exchangeId !== undefined
        ? group.exchanges.find((exchange) => exchange.id === patch.exchangeId)?.title ?? ""
        : group.title;
      meatEl.querySelectorAll<HTMLButtonElement>(".book-group-star[data-group-id]")
        .forEach((button) => {
          if (button.dataset.groupId !== patch.groupId) return;
          if ((button.dataset.exchangeId ?? undefined) !== patch.exchangeId) return;
          button.dataset.selected = String(starred);
          button.setAttribute("aria-pressed", String(starred));
          button.setAttribute("aria-label", groupStarAria(kind, title, starred));
          button.innerHTML = icon(starred ? "star-fill" : "star");
        });
    };

    /** Active tab, selected tab button, and roving tabindex follow state; a scrolling bar keeps the selection in view. */
    const syncActiveTab = (slice: ContentSlice, tabs: readonly DeckTab[]): void => {
      const reader = region("textbook-reader");
      const bar = region("deck-tabs");
      if (!reader || !bar) return;
      const active = resolveTab(tabs, slice.tab);
      setAttrSafe(reader, "activeTab", active);
      bar.querySelectorAll<HTMLElement>('[role="tab"]').forEach((button) => {
        const selected = button.dataset.tab === active;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
        if (!selected) return;
        const left = button.offsetLeft - bar.scrollLeft;
        if (left < 0) bar.scrollLeft += left;
        else if (left + button.offsetWidth > bar.clientWidth) bar.scrollLeft += left + button.offsetWidth - bar.clientWidth;
      });
    };

    /**
     * Reconciles the tab bar, pages, and sections by key after card data
     * changes, so collapsed groups, scroll, and focus survive. `starOnly`
     * limits section work to Starred: other rows were already patched.
     */
    const updatePhrasebook = (next: ContentSlice, starOnly = false): void => {
      const deck = next.deck;
      const reader = region("textbook-reader");
      const pages = region("deck-pages");
      const tabBar = region("deck-tabs");
      if (!deck || !reader || !pages || !tabBar) return;
      const active = document.activeElement instanceof HTMLElement && reader.contains(document.activeElement)
        ? document.activeElement : null;
      const focusedPage = active?.closest<HTMLElement>(".book-page");
      const focusedTab = active?.closest<HTMLElement>('[role="tab"]')?.dataset.tab;
      const focusedEntry = active?.closest<HTMLElement>("[data-entry-key]")?.dataset.entryKey;
      const focusedControl = active?.matches(".card-star")
        ? ".card-star"
        : active?.matches(".book-group-star")
          ? ".book-group-star"
          : ".card-speak";
      const focusedIndex = active && focusedPage
        ? [...focusedPage.querySelectorAll<HTMLElement>(focusedControl)].indexOf(active) : -1;
      const top = pages.scrollTop;
      const tabs = tabsFor(next);
      const options = {
        readingDisplay: deck.readingDisplay,
        topics: getTopics(visibleEntries(next), next.groups),
        readOnly: isSystemDeck(deck),
      };
      const template = document.createElement("template");

      const tabHTML = renderTabs(tabs, resolveTab(tabs, next.tab));
      if (tabBar.innerHTML !== tabHTML) setListHTMLSafe(tabBar, tabHTML);
      const existingPages = new Map([...pages.children].map((element) => [(element as HTMLElement).dataset.tab, element as HTMLElement]));
      for (const [key, element] of existingPages) {
        if (!tabs.some((tab) => tab.key === key)) element.remove();
      }
      tabs.forEach((tab, index) => {
        let page = existingPages.get(tab.key);
        if (!page) {
          template.innerHTML = renderPage(tab, options);
          page = template.content.firstElementChild as HTMLElement;
        } else if (!starOnly) {
          const container = page.querySelector<HTMLElement>('[data-region="page-sections"]')!;
          const existing = new Map([...container.children].map((element) =>
            [(element as HTMLElement).dataset.sectionKey, element as HTMLElement]));
          const keys = new Set(tab.sections.map((section) => section.key));
          for (const [key, element] of existing) {
            if (!key || !keys.has(key)) element.remove();
          }
          tab.sections.forEach((section, sectionIndex) => {
            template.innerHTML = renderSection(section, tab.key, options, defaultGroupState(sectionIndex, tab.key, options.readOnly));
            const fresh = template.content.firstElementChild as HTMLElement;
            let current = existing.get(section.key);
            const previousState = current?.dataset.groupState;
            if (!current || current.querySelector('[data-region="section-title"]')?.textContent !== section.title) {
              current?.remove();
              current = fresh;
              if (isGroupState(previousState)) setGroupState(current, previousState);
            } else {
              const list = current.querySelector<HTMLElement>('[data-region="section-cards"]');
              const nextList = fresh.querySelector<HTMLElement>('[data-region="section-cards"]');
              if (list && nextList && list.innerHTML !== nextList.innerHTML) setListHTMLSafe(list, nextList.innerHTML);
              const hasMore = fresh.hasAttribute("data-peek-more");
              if (current.hasAttribute("data-peek-more") !== hasMore) current.toggleAttribute("data-peek-more", hasMore);
              const currentMore = current.querySelector<HTMLButtonElement>(".book-group-more");
              const freshMore = fresh.querySelector<HTMLButtonElement>(".book-group-more");
              if (currentMore && freshMore) {
                if (currentMore.textContent !== freshMore.textContent) currentMore.textContent = freshMore.textContent;
                const nextAria = freshMore.getAttribute("aria-label") ?? "";
                if (currentMore.getAttribute("aria-label") !== nextAria) currentMore.setAttribute("aria-label", nextAria);
              }
              const currentStar = current.querySelector<HTMLButtonElement>(".book-group-star");
              const freshStar = fresh.querySelector<HTMLButtonElement>(".book-group-star");
              if (currentStar && freshStar && currentStar.dataset.selected !== freshStar.dataset.selected) {
                currentStar.dataset.selected = freshStar.dataset.selected ?? "false";
                currentStar.setAttribute("aria-pressed", freshStar.getAttribute("aria-pressed") ?? "false");
                currentStar.setAttribute("aria-label", freshStar.getAttribute("aria-label") ?? "");
                currentStar.innerHTML = freshStar.innerHTML;
              }
            }
            if (container.children[sectionIndex] !== current) container.insertBefore(current, container.children[sectionIndex] ?? null);
          });
        }
        if (pages.children[index] !== page) pages.insertBefore(page, pages.children[index] ?? null);
      });
      syncActiveTab(next, tabs);
      syncStarsFab(next, starOnly);
      pages.scrollTop = top;

      if (!active || active.isConnected) return;
      if (focusedTab) {
        tabBar.querySelector<HTMLElement>(`[role="tab"][data-tab="${focusedTab}"]`)?.focus({ preventScroll: true });
        return;
      }
      const page = focusedPage?.isConnected ? focusedPage : null;
      const controls = [...page?.querySelectorAll<HTMLElement>(focusedControl) ?? []];
      const row = [...page?.querySelectorAll<HTMLElement>(".card-row-wrapper") ?? []]
        .find((element) => element.dataset.entryKey === focusedEntry);
      const target = row?.querySelector<HTMLElement>(focusedControl)
        ?? controls[Math.min(focusedIndex, controls.length - 1)]
        ?? page;
      target?.focus({ preventScroll: true });
    };

    /** A new category starts at its top without bringing the hero back once collapsed. */
    const tabMoved = (): void => {
      const pages = region("deck-pages");
      if (pages) pages.scrollTop = 0;
    };

    const unsubContent = ui.subscribe("content", (next, previous) => {
      if (next.deckId !== previous.deckId || next.reload !== previous.reload
        || (next.deck !== previous.deck && next.cards !== previous.cards)) ownerVersion += 1;
      const deckChanged = next.deck !== previous.deck;
      const samePhrasebook = isStoredDeck(next.deck) && isStoredDeck(previous.deck)
        && next.deck.id === previous.deck.id;
      const browseChanged = next.browse !== previous.browse;
      const cardsChanged = next.cards !== previous.cards;
      const groupsChanged = next.groups !== previous.groups;
      const tabChanged = next.tab !== previous.tab;
      const reorderedWhileEditing = next.editMode
        && previous.editMode
        && next.editOrder !== previous.editOrder;
      const leavingEditOrder = previous.editMode
        && !next.editMode
        && previous.editOrder !== null;

      const illustrationOnly = samePhrasebook && deckChanged
        && !cardsChanged && !groupsChanged
        && next.deck && previous.deck
        && "illustration" in next.deck && "illustration" in previous.deck
        && next.deck.illustration !== previous.deck.illustration;
      if (illustrationOnly && next.deck && "illustration" in next.deck) {
        const hero = region("deck-hero");
        if (hero) hero.innerHTML = renderIllustration(next.deck.illustration);
        const color = phrasebookColor(next.deck);
        setAttrSafe(meatEl, "phrasebookColor", color);
        const reader = region("textbook-reader");
        if (reader) setAttrSafe(reader, "phrasebookColor", color);
      } else if (browseChanged || (deckChanged && !samePhrasebook)) {
        cancelSpeech();
        const restore = !next.browse && next.deck && isStoredDeck(next.deck)
          && pendingRestore && pendingRestore.deckId === next.deck.id
          ? pendingRestore
          : null;
        if (next.deck && (!pendingRestore || pendingRestore.deckId !== next.deck.id)) {
          pendingRestore = null;
        }
        const sameDeck = next.deckId === previous.deckId;
        const previousCollapsed = sameDeck ? detent.isCollapsed() : false;
        const previousCardTop = sameDeck ? detent.getCardScrollTop() : 0;
        meatEl.innerHTML = next.browse
          ? renderBrowseBody(next.browse)
          : renderDeckBody(next.deck, next.cards, next.groups, next.tab);
        setAttrSafe(meatEl, "phrasebookColor", next.deck && !next.browse ? phrasebookColor(next.deck) : null);
        detent.reset();
        const reader = region("textbook-reader");
        if (restore && reader && restore.groupStates) {
          const activeTab = (reader.dataset.activeTab as TabKey | undefined) ?? next.tab;
          const activePage = reader.querySelector<HTMLElement>(`.book-page[data-tab="${activeTab}"]`);
          activePage?.querySelectorAll<HTMLElement>(".book-group[data-section-key]").forEach((group) => {
            const key = group.dataset.sectionKey;
            const saved = key ? restore.groupStates?.[key] : undefined;
            if (saved) setGroupState(group, saved);
          });
        }
        if (restore) {
          pendingRestore = null;
          detent.restoreState(Boolean(restore.headerCollapsed), restore.scrollTop);
        } else if (previousCollapsed || previousCardTop > 0) {
          detent.restoreState(previousCollapsed, previousCardTop);
        }
        if (!restore && !next.browse && next.deck && isStoredDeck(next.deck)) persistReadingState();
      } else if (!next.browse
        && cardsChanged
        && next.starPatch
        && next.starPatch !== previous.starPatch) {
        patchStar(next.starPatch, next.cards);
        updatePhrasebook(next, true);
      } else if (!next.browse
        && groupsChanged
        && next.groupStarPatch
        && next.groupStarPatch !== previous.groupStarPatch) {
        patchGroupStar(next.groupStarPatch, next.groups);
        updatePhrasebook(next, true);
      } else if (!next.browse
        && (deckChanged || cardsChanged || groupsChanged || reorderedWhileEditing || leavingEditOrder || tabChanged)) {
        if (next.deck) {
          // Leaving an emptied Starred tab removes it, so tab changes reconcile too.
          updatePhrasebook(next, !(deckChanged || cardsChanged || groupsChanged || reorderedWhileEditing || leavingEditOrder));
          const name = next.deck.name;
          meatEl.querySelectorAll<HTMLElement>(".phrasebook-title, .phrasebook-minibar span").forEach((title) => {
            if (title.textContent !== name) title.textContent = name;
          });
        }
      }
      if (!next.browse && tabChanged) {
        tabMoved();
        persistReadingState();
      }

      if (!next.browse && next.revealRequest && next.revealRequest !== previous.revealRequest) {
        revealEntryInContext(next.revealRequest.entryKey);
      }

      setAttrSafe(rootEl, "editMode", next.editMode ? "" : null);
      setAttrSafe(handleEl, "reading", region("textbook-reader") ? "" : null);
      setAttrSafe(rootEl, "empty", next.browse || next.deck ? null : "");
    });

    let inflight = 0;
    const unsubLoad = ui.subscribe("content", (next, previous) => {
      if (next.deckId === previous.deckId && next.reload === previous.reload) return;
      const stamp = ++inflight;
      void loadDeckData(next.deckId).then((data) => {
        if (stamp !== inflight) return;
        ui.transition("content/loaded", data);
        if (!data.deck && next.deckId) ui.transition("content/select-deck", { id: null });
      }).catch((error: unknown) => {
        if (stamp === inflight) showInlineError(errorMessage(error));
      });
    });

    const listeners = new AbortController();

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") persistReadingState();
    }, { signal: listeners.signal });
    window.addEventListener("pagehide", persistReadingState, { signal: listeners.signal });
    rootEl.addEventListener("keydown", (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target?.matches('.book-tab[role="tab"]') || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...target.parentElement!.querySelectorAll<HTMLElement>('[role="tab"]')];
      const index = buttons.indexOf(target);
      const nextButton = buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
      const tab = nextButton?.dataset.tab as TabKey | undefined;
      if (!nextButton || !tab) return;
      ui.transition("content/set-tab", { tab });
      region("deck-tabs")?.querySelector<HTMLElement>(`[role="tab"][data-tab="${tab}"]`)?.focus();
    }, { signal: listeners.signal });

    const gestures = wireContentGestures({
      rootEl,
      handleEl,
      reorderHandleEl,
      ui,
      isEdit,
    });
    delegate.register("content/menu", () => ui.transition("shell/toggle"));

    delegate.register("content/menu-settings", () => {
      const { deck, cards } = ui.get("content");
      if (isStoredDeck(deck)) {
        ui.transition("action/open", { kind: "settings", payload: { deck, cards } });
      }
    });

    delegate.register("content/set-tab", (_event, element) => {
      const tab = element.dataset.tab as TabKey | undefined;
      if (tab) ui.transition("content/set-tab", { tab });
    });

    // Collapse is transient reading state: it lives on the group, not in the slice.
    delegate.register("content/toggle-section", (_event, element) => {
      const group = element.closest<HTMLElement>(".book-group");
      if (group) {
        setGroupState(group, nextGroupState(group.dataset.groupState));
        persistReadingState();
      }
    });

    delegate.register("content/expand-section", (_event, element) => {
      const group = element.closest<HTMLElement>(".book-group");
      if (group?.dataset.groupState === "peek") {
        const wasFocused = document.activeElement === element;
        setGroupState(group, "expanded");
        persistReadingState();
        if (wasFocused) {
          const nextFocus = group.querySelector<HTMLElement>(
            "[data-peek-overflow] button.card-term, [data-peek-overflow] .card-speak",
          ) ?? group.querySelector<HTMLElement>(".book-group-label");
          nextFocus?.focus({ preventScroll: true });
        }
      }
    });
    // Exchanges play the first option of each turn; conversations play each line in order.
    delegate.register("content/speak-section", (_event, element) => {
      const slice = ui.get("content");
      if (!slice.deck) return;
      const key = element.dataset.sectionKey;
      let section: TabSection | undefined;
      for (const tab of tabsFor(slice)) {
        section = tab.sections.find((candidate) => candidate.key === key);
        if (section) break;
      }
      if (section?.kind === "exchange") speakAll(section.turns.map((turn) => ttsText(turn[0].card)), slice.deck.lang);
      else if (section?.kind === "conversation") speakAll(section.entries.map((entry) => ttsText(entry.card)), slice.deck.lang);
    });

    const revealEntryInContext = (entryKey: string | undefined): void => {
      const entry = ui.get("content").cards.find((candidate) => candidate.key === entryKey);
      if (!entry) return;
      ui.transition("content/set-tab", { tab: entryTab(entry) });
      const reader = region("textbook-reader");
      const pages = region("deck-pages");
      const row = reader?.querySelector<HTMLElement>(`.book-page[data-tab="${entryTab(entry)}"] .card-row-wrapper[data-entry-key="${CSS.escape(entry.key)}"]`);
      if (!reader || !pages || !row) return;
      const group = row.closest<HTMLElement>(".book-group");
      if (group && group.dataset.groupState !== "expanded") setGroupState(group, "expanded");
      detent.collapseInstant();
      const heading = group?.querySelector<HTMLElement>(".book-group-heading");
      const targetTop = pages.getBoundingClientRect().top + (heading?.offsetHeight ?? 0) + 8;
      pages.scrollTop += row.getBoundingClientRect().top - targetTop;
      persistReadingState();
      row.classList.remove(FLASH_CLASS);
      void row.offsetWidth;
      row.classList.add(FLASH_CLASS);
      row.querySelector<HTMLElement>(".card-speak")?.focus({ preventScroll: true });
    };

    delegate.register("content/open-in-context", (_event, element) => {
      revealEntryInContext(element.dataset.entryKey);
    });

    delegate.register("content/open-stars", () => {
      const slice = ui.get("content");
      if (!isStoredDeck(slice.deck) || slice.editMode) return;
      if (getStarredCollection(slice.cards, slice.groups).count === 0) return;
      ui.transition("action/open", {
        kind: "stars",
        payload: { deck: slice.deck, cards: slice.cards, groups: slice.groups },
      });
    });

    delegate.register("content/done", (_event, element) => {
      const slice = ui.get("content");
      if (!slice.editMode || !slice.editOrder || !isStoredDeck(slice.deck)) return;
      const deckId = slice.deck.id;
      const version = ownerVersion;
      const order = [...slice.editOrder];
      const button = element instanceof HTMLButtonElement ? element : null;
      if (button) button.disabled = true;
      showInlineError(null);
      void updateDeckEntryOrder(deckId, order).then(() => {
        if (!isCurrentOwner(version)) return;
        const current = ui.get("content");
        if (isStoredDeck(current.deck)
          && current.deck.id === deckId
          && current.editMode) {
          ui.transition("content/confirm-edit");
        }
      }).catch((error: unknown) => {
        if (!isCurrentOwner(version)) return;
        const current = ui.get("content");
        if (isStoredDeck(current.deck) && current.deck.id === deckId) {
          showInlineError(errorMessage(error));
        }
      }).finally(() => {
        if (isCurrentOwner(version) && button?.isConnected) button.disabled = false;
      });
    });

    delegate.register("content/review", (_event, element) => {
      const slice = ui.get("content");
      if (!isStoredDeck(slice.deck)) return;
      const deck = slice.deck;
      const version = ownerVersion;
      const button = element instanceof HTMLButtonElement ? element : null;
      if (button) button.disabled = true;
      void getReviewCards(deck.id).then((cards) => {
        if (!isCurrentOwner(version)) return;
        const current = ui.get("content");
        if (!isStoredDeck(current.deck) || current.deck.id !== deck.id || cards.length === 0) {
          return;
        }
        ui.transition("action/open", { kind: "review", payload: { deck, cards } });
      }).catch((error: unknown) => {
        if (!isCurrentOwner(version)) return;
        const current = ui.get("content");
        if (isStoredDeck(current.deck) && current.deck.id === deck.id) {
          showInlineError(errorMessage(error));
        }
      }).finally(() => {
        if (isCurrentOwner(version) && button?.isConnected) {
          const current = ui.get("content");
          button.disabled = !isStoredDeck(current.deck)
            || current.deck.id !== deck.id
            || !current.cards.some((entry) => entry.membership?.starredAt != null);
        }
      });
    });

    delegate.register("content/browse-back", () => {
      ui.transition("content/browse-back");
      ui.transition("shell/open");
    });

    delegate.register("content/browse-select", (_event, element) => {
      const id = element.dataset.deckId;
      if (!id) return;
      // Language collections are virtual and have no persisted deck to timestamp.
      if (!id.startsWith("lang:")) void updateDeckAccessTime(id).catch(() => {});
      ui.transition("content/select-deck", { id });
    });

    delegate.register("content/cancel-edit", () => ui.transition("content/cancel-edit"));

    const unregisterCardActions = registerCardActions({ host, isEdit, resetReveal: gestures.resetReveal });
    const registeredActions = [
      "content/menu",
      "content/menu-settings",
      "content/set-tab",
      "content/toggle-section",
      "content/expand-section",
      "content/speak-section",
      "content/open-in-context",
      "content/open-stars",
      "content/done",
      "content/review",
      "content/browse-back",
      "content/browse-select",
      "content/cancel-edit",
    ];

    return () => {
      if (disposed) return;
      disposed = true;
      inflight += 1;
      ownerVersion += 1;
      unsubContent();
      unsubLoad();
      unregisterCardActions();
      gestures.dispose();
      detent.dispose();
      listeners.abort();
      clearPersistTimer();
      handleEl.removeAttribute("data-reading");
      for (const action of registeredActions) delegate.unregister(action);
    };
  },
};

export default contentPane;
