import { toggleCardStar, toggleConversationStar, toggleExchangeStar } from "../js/db";
import type { AppHost } from "../js/app-types";
import type { LibraryEntry } from "../js/library-types";
import { speak, ttsText } from "../js/tts";
import { isStoredDeck } from "./content-pane";

export interface RegisterCardActionsOptions {
  host: AppHost;
  isEdit: () => boolean;
  resetReveal: () => void;
}

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : "The change could not be saved.";
}

function contentRoot(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>("#content-pane");
}

function showInlineError(element: HTMLElement, message: string | null): void {
  const errorElement = contentRoot(element)
    ?.querySelector<HTMLElement>('[data-region="content-error"]');
  if (!errorElement) return;
  errorElement.textContent = message ?? "";
  errorElement.hidden = message === null;
}

function setStarPending(element: HTMLElement, cardId: string, pending: boolean): void {
  contentRoot(element)?.querySelectorAll<HTMLButtonElement>(".card-star[data-card-id]")
    .forEach((button) => {
      if (button.dataset.cardId !== cardId) return;
      // Native disabled blurs the focused star before reconciliation can move
      // focus to its successor (or the Starred page on the last star).
      button.disabled = pending && button !== document.activeElement;
      if (pending) {
        button.setAttribute("aria-busy", "true");
        button.setAttribute("aria-disabled", "true");
      } else {
        button.removeAttribute("aria-busy");
        button.removeAttribute("aria-disabled");
      }
    });
}

function setGroupStarPending(
  element: HTMLElement,
  groupId: string,
  exchangeId: string | undefined,
  pending: boolean,
): void {
  contentRoot(element)?.querySelectorAll<HTMLButtonElement>(".book-group-star[data-group-id]")
    .forEach((button) => {
      if (button.dataset.groupId !== groupId) return;
      if ((button.dataset.exchangeId ?? undefined) !== exchangeId) return;
      button.disabled = pending && button !== document.activeElement;
      if (pending) {
        button.setAttribute("aria-busy", "true");
        button.setAttribute("aria-disabled", "true");
      } else {
        button.removeAttribute("aria-busy");
        button.removeAttribute("aria-disabled");
      }
    });
}

export function registerCardActions(
  { host, isEdit, resetReveal }: RegisterCardActionsOptions,
): () => void {
  const { ui, delegate } = host;
  if (!delegate) throw new Error("Content card actions require an event delegate");
  let disposed = false;
  let ownerVersion = 0;
  const unsubscribeOwner = ui.subscribe("content", (next, previous) => {
    if (next.deckId !== previous.deckId || next.reload !== previous.reload
      || (next.deck !== previous.deck && next.cards !== previous.cards)) ownerVersion += 1;
  });

  function entryFor(element: HTMLElement): LibraryEntry | undefined {
    const entryKey = element.dataset.entryKey;
    return ui.get("content").cards.find((entry) => entry.key === entryKey);
  }

  /** Phrases use their pronunciation, Words their headword, Chunks the full preserved source. */
  function speakEntry(entry: LibraryEntry): void {
    speak(entry.card.type === "chunk" ? entry.card.source.snapshot.text : ttsText(entry.card), entry.card.lang);
  }

  function openDetails(element: HTMLElement, entry: LibraryEntry): void {
    const content = ui.get("content");
    const group = entry.occurrence?.groupId
      ? content.groups.find((candidate) => candidate.id === entry.occurrence?.groupId)
      : undefined;
    ui.transition("details/open", {
      entry,
      ...(isStoredDeck(content.deck) ? { deck: content.deck } : {}),
      ...(group ? { group } : {}),
      opener: element.querySelector<HTMLElement>(".card-term") ?? element,
      readingDisplay: content.deck?.readingDisplay ?? "reading",
      showEnglish: true,
      showReadings: true,
    });
  }

  const starCard = async (_event: MouseEvent, element: HTMLElement): Promise<void> => {
    if (isEdit() || element.getAttribute("aria-busy") === "true") return;
    const slice = ui.get("content");
    const deck = slice.deck;
    const entry = entryFor(element);
    if (!isStoredDeck(deck) || !entry?.membership
      || entry.membership.deckId !== deck.id) return;

    const originDeckId = deck.id;
    const version = ownerVersion;
    const cardId = entry.cardId;
    // A successful unstar can remove the clicked Starred row.
    const actionRoot = contentRoot(element) ?? element;
    showInlineError(element, null);
    setStarPending(actionRoot, cardId, true);
    try {
      const result = await toggleCardStar(originDeckId, { cardId });
      const current = ui.get("content");
      if (!disposed && version === ownerVersion && isStoredDeck(current.deck) && current.deck.id === originDeckId) {
        ui.transition("content/card-star-changed", {
          deckId: originDeckId,
          cardId: result.cardId,
          starredAt: result.starredAt,
        });
      }
    } catch (error) {
      const current = ui.get("content");
      if (!disposed && version === ownerVersion && isStoredDeck(current.deck) && current.deck.id === originDeckId) {
        showInlineError(element, messageFrom(error));
      }
    } finally {
      const current = ui.get("content");
      if (!disposed && version === ownerVersion && isStoredDeck(current.deck) && current.deck.id === originDeckId) {
        setStarPending(actionRoot, cardId, false);
      }
    }
  };

  const starSection = async (_event: MouseEvent, element: HTMLElement): Promise<void> => {
    if (isEdit() || element.getAttribute("aria-busy") === "true") return;
    const slice = ui.get("content");
    const deck = slice.deck;
    const groupId = element.dataset.groupId;
    const exchangeId = element.dataset.exchangeId;
    const kind = element.dataset.sectionKind;
    if (!isStoredDeck(deck) || !groupId || (kind !== "exchange" && kind !== "conversation")) return;
    if (kind === "exchange" && !exchangeId) return;

    const originDeckId = deck.id;
    const version = ownerVersion;
    const actionRoot = contentRoot(element) ?? element;
    showInlineError(element, null);
    setGroupStarPending(actionRoot, groupId, exchangeId, true);
    try {
      const result = kind === "exchange"
        ? await toggleExchangeStar(originDeckId, groupId, exchangeId!)
        : await toggleConversationStar(originDeckId, groupId);
      const current = ui.get("content");
      if (!disposed && version === ownerVersion && isStoredDeck(current.deck) && current.deck.id === originDeckId) {
        ui.transition("content/group-star-changed", {
          deckId: originDeckId,
          groupId: result.groupId,
          ...(kind === "exchange" ? { exchangeId } : {}),
          starredAt: result.starredAt,
        });
      }
    } catch (error) {
      const current = ui.get("content");
      if (!disposed && version === ownerVersion && isStoredDeck(current.deck) && current.deck.id === originDeckId) {
        showInlineError(element, messageFrom(error));
      }
    } finally {
      const current = ui.get("content");
      if (!disposed && version === ownerVersion && isStoredDeck(current.deck) && current.deck.id === originDeckId) {
        setGroupStarPending(actionRoot, groupId, exchangeId, false);
      }
    }
  };

  const actions: Array<readonly [string, (event: MouseEvent, element: HTMLElement) => void]> = [
    ["content/star-card", (event, element) => { void starCard(event, element); }],
    ["content/star-section", (event, element) => { void starSection(event, element); }],

    ["content/speak-card", (_event, element) => {
      const entry = entryFor(element);
      if (entry && !isEdit()) speakEntry(entry);
    }],

    // The row explains a Phrase; every other card type has only its sound.
    ["content/open-card", (_event, element) => {
      if (isEdit()) return;
      if (element.closest(".card-row-wrapper--swiped")) {
        resetReveal();
        return;
      }
      const entry = entryFor(element);
      if (!entry || ui.get("action") || ui.get("details")) return;
      if (entry.card.type === "phrase") openDetails(element, entry);
      else speakEntry(entry);
    }],
  ];

  for (const [name, handler] of actions) delegate.register(name, handler);

  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribeOwner();
    for (const [name] of actions) delegate.unregister(name);
  };
}
