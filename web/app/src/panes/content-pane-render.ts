import type { ArtworkColor } from "@catchphrase/card-schema";
import type { DeckIllustration, Group, LibraryEntry } from "../js/library-types";
import { escapeHTML } from "../js/utils";
import { LANG_NAMES, LANG_FLAGS } from "../js/lang";
import {
  entryContextLabel,
  getDeckTabs,
  getLanguageStarredTabs,
  getTopics,
  hasReviewableStarred,
  resolveTab,
  starredTabCount,
  type DeckTab,
  type TabKey,
  type TabSection,
  type Topic,
} from "../js/phrasebook-tabs";
import { renderCardRow } from "../components/card";
import { icon } from "../components/icon";
import { headerIconButton, headerSpacer, headerTitle, renderPaneHeader } from "../components/pane-header";
import { renderPhrasebookBubble, renderPhrasebookTitle } from "../components/phrasebook-title";
import { renderStampTile } from "../components/stamp-art";
import type { ContentDeck } from "./content-pane";

function isSystem(deck: ContentDeck): boolean {
  return "system" in deck && deck.system;
}

/** The phrasebook's base theme color from its stamp artwork plan, defaulting to green. */
export function phrasebookColor(deck: ContentDeck | null): ArtworkColor {
  return deck && "illustration" in deck && deck.illustration?.kind === "stamps"
    ? deck.illustration.color
    : "green";
}

/** The stamp lattice or a saved watercolor cover when ready; otherwise the static frog paper. */
export function renderIllustration(illustration?: DeckIllustration): string {
  if (illustration?.state === "ready" && illustration.kind === "stamps") {
    return `<div class="textbook-pattern textbook-stamps" aria-hidden="true">${renderStampTile(illustration)}</div>`;
  }
  const cover = illustration?.state === "ready" && illustration.kind === undefined ? illustration.image.dataUrl : null;
  return `<div class="textbook-pattern${cover ? " textbook-cover" : ""}" aria-hidden="true" style="background-image:url(&quot;${escapeHTML(cover ?? "/textbook/frogs.png")}&quot;)"></div>`;
}

export interface SectionRenderOptions {
  readingDisplay: ContentDeck["readingDisplay"];
  /** Starred rows name their topic and link back to it. */
  topics: readonly Topic[];
  /** Language-wide Starred view omits phrasebook star trays, group stars, and reorder handles. */
  readOnly?: boolean;
}

export const PEEK_CARD_LIMIT = 2;

export function sectionCardCount(section: TabSection): number {
  return section.kind === "exchange"
    ? section.turns.reduce((sum, turn) => sum + turn.length, 0)
    : section.entries.length;
}

/** Footer label shown in peek state when a section has more cards than PEEK_CARD_LIMIT. */
export function peekMoreLabel(section: TabSection, tab: TabKey): string {
  const remaining = sectionCardCount(section) - PEEK_CARD_LIMIT;
  if (remaining <= 0) return "";
  let singular: string;
  let plural: string;
  if (section.kind === "exchange") {
    singular = "exchange";
    plural = "exchanges";
  } else if (section.kind === "conversation") {
    singular = "line";
    plural = "lines";
  } else if (section.key === "chunks") {
    singular = "chunk";
    plural = "chunks";
  } else if (section.key === "starred:words" || tab === "words") {
    singular = "word";
    plural = "words";
  } else {
    singular = "phrase";
    plural = "phrases";
  }
  return `+ ${remaining} more ${remaining === 1 ? singular : plural}`;
}

function renderStarredRow(entry: LibraryEntry, { readingDisplay, topics }: SectionRenderOptions, peekOverflow = false): string {
  return `<div class="starred-item" data-entry-key="${escapeHTML(entry.key)}"${peekOverflow ? " data-peek-overflow" : ""}>
    <p class="starred-context">${escapeHTML(entryContextLabel(entry, topics))}</p>
    ${renderCardRow(entry, readingDisplay, { conversation: false })}
    <button type="button" class="starred-in-context" data-action="content/open-in-context" data-entry-key="${escapeHTML(entry.key)}">In context ›</button>
  </div>`;
}

/** The cards of one section. Exchange turns are reorder buckets; their later options are announced as "or". */
export function renderSectionCards(section: TabSection, tab: TabKey, options: SectionRenderOptions): string {
  const rowEntry = (entry: LibraryEntry): LibraryEntry =>
    options.readOnly ? { ...entry, membership: undefined } : entry;
  if (section.kind === "exchange") {
    const reorderable = !options.readOnly && tab !== "starred";
    let cardIndex = 0;
    return section.turns.map((turn) => {
      const turnOverflow = cardIndex >= PEEK_CARD_LIMIT;
      const speaker = turn[0].occurrence?.speaker ?? "you";
      const turnIndex = turn[0].occurrence!.turnIndex!;
      const label = `${speaker === "you" ? "You" : "Partner"}${turn.length > 1 ? `, ${turn.length} alternatives` : ""}`;
      const reorderAttr = reorderable
        ? ` data-reorder-region="exchange:${escapeHTML(section.exchangeId)}:${turnIndex}"`
        : "";
      const overflowAttr = turnOverflow ? " data-peek-overflow" : "";
      const rowsHtml = turn.map((entry, index) => {
        const peekOverflow = cardIndex >= PEEK_CARD_LIMIT;
        cardIndex += 1;
        return renderCardRow(rowEntry(entry), options.readingDisplay, {
          conversation: true, optionSeparator: index > 0, peekOverflow,
        });
      }).join("");
      return `<div class="card-turn" data-speaker="${speaker}" role="group" aria-label="${label}"${reorderAttr}${overflowAttr}>${rowsHtml}</div>`;
    }).join("");
  }
  if (tab === "starred" && section.kind === "list") {
    return section.entries.map((entry, index) => renderStarredRow(entry, options, index >= PEEK_CARD_LIMIT)).join("");
  }
  return section.entries.map((entry, index) => renderCardRow(rowEntry(entry), options.readingDisplay, {
    conversation: section.kind === "conversation",
    peekOverflow: index >= PEEK_CARD_LIMIT,
  })).join("");
}

export type GroupState = "collapsed" | "peek" | "expanded";

export function isGroupState(value: string | undefined): value is GroupState {
  return value === "collapsed" || value === "peek" || value === "expanded";
}

/** First group on every tab opens in peek; subsequent groups start collapsed. */
export function defaultGroupState(sectionIndex: number): GroupState {
  return sectionIndex === 0 ? "peek" : "collapsed";
}

export function groupLabelAria(title: string, state: GroupState): string {
  return `${title}, ${state}`;
}

export function groupStarAria(kind: "exchange" | "conversation", title: string, starred: boolean): string {
  return `${starred ? "Unstar" : "Star"} ${kind}: ${title}`;
}

function renderGroupActions(section: TabSection, options: SectionRenderOptions): string {
  if (section.kind !== "exchange" && section.kind !== "conversation") return "";
  const key = escapeHTML(section.key);
  const title = escapeHTML(section.title);
  const kind = section.kind;
  const isStarred = section.starredAt != null;
  const speakButton = `<button type="button" class="book-group-speak tappable" data-action="content/speak-section"
    data-section-key="${key}" aria-label="Play ${kind}: ${title}">${icon("sound")}</button>`;
  if (options.readOnly) {
    return `<div class="book-group-actions">${speakButton}</div>`;
  }
  const exchangeAttr = kind === "exchange" ? ` data-exchange-id="${escapeHTML(section.exchangeId)}"` : "";
  const starButton = `<button type="button" class="book-group-star tappable" data-action="content/star-section"
    data-section-key="${key}" data-group-id="${escapeHTML(section.groupId)}"${exchangeAttr}
    data-section-kind="${kind}" data-selected="${isStarred}" aria-pressed="${isStarred}"
    aria-label="${escapeHTML(groupStarAria(kind, section.title, isStarred))}">${icon(isStarred ? "star-fill" : "star")}</button>`;
  return `<div class="book-group-actions">${starButton}${speakButton}</div>`;
}

/** One sticky collapsible heading over a rounded stack of cards. Exchanges and conversations also play and star as a group. */
export function renderSection(
  section: TabSection,
  tab: TabKey,
  options: SectionRenderOptions,
  state: GroupState = "expanded",
): string {
  const key = escapeHTML(section.key);
  const title = escapeHTML(section.title);
  const cardsId = escapeHTML(`book-cards-${encodeURIComponent(section.key)}`);
  const reorderable = !options.readOnly && tab !== "starred";
  const region = reorderable && section.kind !== "exchange" && section.region
    ? ` data-reorder-region="${escapeHTML(section.region)}"`
    : "";
  const starredList = tab === "starred" && section.kind === "list";
  const moreLabel = peekMoreLabel(section, tab);
  const hasMore = moreLabel !== "";
  const moreAria = hasMore ? `${moreLabel} in ${section.title}` : `Show all in ${section.title}`;
  return `<section class="book-group" data-section-key="${key}" data-group-state="${state}"${hasMore ? " data-peek-more" : ""}>
    <div class="book-group-heading">
      <h2 class="book-group-title"><button type="button" class="book-group-label" data-action="content/toggle-section"
        aria-expanded="${state !== "collapsed"}" aria-controls="${cardsId}" aria-label="${escapeHTML(groupLabelAria(section.title, state))}"><span data-region="section-title">${title}</span>${icon("chevron-down", { className: "book-group-icon book-group-chevron" })}</button></h2>
      ${renderGroupActions(section, options)}
    </div>
    <div class="book-group-body">
      <div class="card-stack${starredList ? " card-stack--starred" : ""}" id="${cardsId}" data-region="section-cards"${region}>${renderSectionCards(section, tab, options)}</div>
      <button type="button" class="book-group-more" data-action="content/expand-section" aria-label="${escapeHTML(moreAria)}">${escapeHTML(moreLabel)}</button>
    </div>
  </section>`;
}

/** Starred is a compact star so all five tabs fit a phone width; its count is spoken, not shown. */
export function renderTabButton(tab: DeckTab, active: TabKey): string {
  const selected = tab.key === active;
  const count = starredTabCount(tab);
  return `<button type="button" role="tab" class="book-tab" id="book-tab-${tab.key}" data-tab="${tab.key}"
    data-action="content/set-tab" aria-controls="book-page-${tab.key}" aria-selected="${selected}" tabindex="${selected ? 0 : -1}"
    ${tab.key === "starred" ? `aria-label="Starred, ${count} ${count === 1 ? "card" : "cards"}"` : ""}>${tab.key === "starred" ? icon("star-fill") : escapeHTML(tab.title)}</button>`;
}

export function renderTabs(tabs: readonly DeckTab[], active: TabKey): string {
  return tabs.map((tab) => renderTabButton(tab, active)).join("");
}

export function renderPage(tab: DeckTab, options: SectionRenderOptions): string {
  const canReview = hasReviewableStarred(tab);
  return `<section class="book-page" role="tabpanel" id="book-page-${tab.key}" aria-labelledby="book-tab-${tab.key}" data-tab="${tab.key}" tabindex="-1">
    ${tab.key === "starred" ? `<div class="book-review"><button type="button" data-action="content/review"${canReview ? "" : " disabled"}>${icon("review")} Review starred cards</button></div>` : ""}
    <div class="book-sections" data-region="page-sections">${tab.sections.map((section, index) => renderSection(section, tab.key, options, defaultGroupState(index))).join("")}</div>
    <p class="book-page-empty fg-secondary">${tab.empty}</p>
  </section>`;
}

/**
 * Phrasebook page: fixed title layer, then a scroller whose illustration and
 * language pill give way to sticky category tabs over the active category.
 */
export function renderDeckBody(deck: ContentDeck | null, entries: readonly LibraryEntry[], groups: readonly Group[], requestedTab: TabKey = "words"): string {
  const error = '<p class="content-inline-error fg-danger" data-region="content-error" role="alert" hidden></p>';
  if (!deck) return error;
  const stored = !isSystem(deck);
  const trailing = stored
    ? `<button type="button" class="icon-button phrasebook-settings" data-action="content/menu-settings" aria-label="Phrasebook settings">${icon("settings")}</button>
      <button type="button" class="phrasebook-cancel-edit" data-action="content/cancel-edit">Cancel</button>
      <button type="button" class="icon-button phrasebook-done" data-action="content/done" aria-label="Done">${icon("check")}</button>`
    : "";
  const title = renderPhrasebookTitle(deck.name, {
    leading: headerIconButton("menu", { action: "content/menu", label: "Library" }),
    trailing,
    includeBubble: false,
  });
  const tabs = stored
    ? getDeckTabs(entries, groups, { keepStarred: requestedTab === "starred" })
    : getLanguageStarredTabs(entries, groups);
  const active = resolveTab(tabs, requestedTab);
  const options: SectionRenderOptions = {
    readingDisplay: deck.readingDisplay,
    topics: getTopics(entries, groups),
    readOnly: !stored,
  };
  const color = phrasebookColor(deck);
  return `${title}
    <div class="phrasebook-reader" data-region="textbook-reader" data-header-state="expanded" data-active-tab="${active}" data-phrasebook-color="${color}" aria-label="${escapeHTML(deck.name)}">
      ${renderLead(deck)}
      <div class="phrasebook-sheet" data-region="phrasebook-sheet">
        <div class="book-tabs" role="tablist" aria-label="Phrasebook categories" data-region="deck-tabs">${renderTabs(tabs, active)}</div>
        <div class="phrasebook-star-status" data-region="starred-status" role="status" aria-live="polite" aria-atomic="true"></div>
        <div class="book-pages" data-region="deck-pages">${tabs.map((tab) => renderPage(tab, options)).join("")}</div>
      </div>
    </div>
    ${error}`;
}

function renderLead(deck: ContentDeck): string {
  return `<div class="phrasebook-lead">
    <div class="phrasebook-art" data-region="deck-hero">${renderIllustration("illustration" in deck ? deck.illustration : undefined)}</div>
    ${renderPhrasebookBubble(deck.name)}
    <span class="phrasebook-language">${escapeHTML(LANG_NAMES[deck.lang])} ${LANG_FLAGS[deck.lang]}</span>
  </div>`;
}

export interface ContentBrowse { title: string; groupsHtml: string; }
export function renderBrowseBody(browse: ContentBrowse | null): string {
  if (!browse) return "";
  return `${renderPaneHeader({ leading: headerIconButton("back", { action: "content/browse-back", label: "Back" }), title: headerTitle(browse.title), trailing: headerSpacer() })}<div class="deck-view-list flex-1 flex-col min-h-0 overflow-y-auto" data-region="browse-list">${browse.groupsHtml}</div>`;
}
