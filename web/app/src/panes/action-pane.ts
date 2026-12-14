import type { Lang } from "@catchphrase/card-schema";
import { openCreationPanel } from "../components/creation-panel";
import { openDeckSettings } from "../components/deck-settings";
import { openJsonPanel, toImportJson } from "../components/json-panel";
import { openReviewPanel } from "../components/review-panel";
import { openStarsPanel } from "../components/stars-panel";
import {
  deleteDeck,
  updateDeckName,
  updateDeckOrder,
  updateDeckReadingDisplay,
} from "../js/db";
import { breakdownCache } from "../js/breakdown-cache";
import type { AppHost, AppTransitions } from "../js/app-types";
import type { Deck, Group, LibraryEntry } from "../js/library-types";
import { setAttrSafe } from "../js/uiState";
import { cancel as cancelSpeech } from "../js/tts";

export type ActionOpen =
  | { kind: "settings"; payload: { deck: Deck; cards: LibraryEntry[] } }
  | { kind: "review"; payload: { deck: Deck; cards: LibraryEntry[] } }
  | { kind: "stars"; payload: { deck: Deck; cards: LibraryEntry[]; groups: Group[] } }
  | { kind: "creation"; payload: { lang?: Lang; seed?: string } }
  | { kind: "json"; payload: { title: string; jsonString: string } };

export type ActionSlice = ActionOpen | null;

interface ClosableHandle {
  close(): void;
  dispose(): void;
}

function openKind(
  open: ActionOpen,
  host: AppHost,
  hostElement: HTMLElement,
  onDismiss: () => void,
  isDisposed: () => boolean,
): ClosableHandle {
  const { ui } = host;

  switch (open.kind) {
    case "settings": {
      const { deck, cards } = open.payload;
      return openDeckSettings(
        hostElement,
        deck,
        {
          updateDeckName,
          updateDeckOrder,
          updateDeckReadingDisplay,
          deleteDeck: async (deckId) => {
            await deleteDeck(deckId);
            await breakdownCache.deleteDeck(deckId);
          },
          exportJson: () => {
            if (isDisposed()) return;
            ui.transition("action/open", {
              kind: "json",
              payload: { title: deck.name, jsonString: toImportJson(cards) },
            });
          },
          reorderCards: () => {
            if (isDisposed()) return;
            ui.transition("action/close");
            ui.transition("content/enter-edit");
          },
        },
        (change) => {
          if (isDisposed()) return;
          ui.transition("nav/reload");
          if ("deleted" in change) {
            ui.transition("content/select-deck", { id: null });
            ui.transition("shell/open");
          } else {
            ui.transition("content/reload-deck");
          }
        },
        onDismiss,
      );
    }

    case "review":
      return openReviewPanel(
        hostElement,
        open.payload.deck,
        open.payload.cards,
        onDismiss,
      );

    case "stars":
      return openStarsPanel(
        hostElement,
        open.payload.deck,
        open.payload.cards,
        open.payload.groups,
        {
          onCardStarChanged: (patch) => {
            if (isDisposed()) return;
            ui.transition("content/card-star-changed", patch);
          },
          onGroupStarChanged: (patch) => {
            if (isDisposed()) return;
            ui.transition("content/group-star-changed", patch);
          },
          onOpenInContext: (entryKey) => {
            if (isDisposed()) return;
            ui.transition("action/close");
            ui.transition("content/reveal-entry", { entryKey });
          },
        },
        onDismiss,
      );

    case "creation":
      return openCreationPanel(
        hostElement,
        open.payload,
        (deck: Deck) => {
          if (isDisposed()) return;
          ui.transition("shell/close");
          ui.transition("nav/reload");
          ui.transition("content/select-deck", { id: deck.id });
        },
        onDismiss,
        (deckId, illustration) => {
          if (isDisposed()) return;
          ui.transition("content/illustration-updated", { deckId, illustration });
          ui.transition("nav/reload");
        },
      );

    case "json":
      return openJsonPanel(
        hostElement,
        open.payload.title,
        open.payload.jsonString,
        onDismiss,
      );
  }
}

const transitions = {
  "action/open": (_slice, payload) => payload,
  "action/close": () => null,
} satisfies AppTransitions;

const actionPane = {
  namespace: "action" as const,
  initialState: null satisfies ActionSlice,
  transitions,

  render(): string {
    return '<div id="action-layer"></div>';
  },

  bindEvents(rootElement: HTMLElement, host: AppHost): () => void {
    const { ui, stageEl } = host;
    if (!stageEl) throw new Error("Action pane requires a stage element");

    const unsubscribeAttribute = ui.subscribe("action", (next) => {
      setAttrSafe(stageEl, "actionState", next ? "open" : "closed");
    });

    let currentHandle: ClosableHandle | null = null;
    let currentAction: ActionSlice = null;
    let disposed = false;
    const handles = new Set<ClosableHandle>();
    const sameAction = (left: ActionSlice, right: ActionSlice): boolean => {
      if (left === right) return true;
      if (!left || !right || left.kind !== right.kind) return false;
      if (left.kind === "settings" || left.kind === "review") {
        const other = right as typeof left;
        return left.payload.deck === other.payload.deck && left.payload.cards === other.payload.cards;
      }
      if (left.kind === "stars") {
        const other = right as typeof left;
        return left.payload.deck === other.payload.deck
          && left.payload.cards === other.payload.cards
          && left.payload.groups === other.payload.groups;
      }
      if (left.kind === "creation") {
        const other = right as typeof left;
        return left.payload.lang === other.payload.lang && left.payload.seed === other.payload.seed;
      }
      const other = right as typeof left;
      return left.payload.title === other.payload.title && left.payload.jsonString === other.payload.jsonString;
    };

    const unsubscribe = ui.subscribe("action", (next) => {
      if (sameAction(next, currentAction) && currentHandle) return;
      if (next) cancelSpeech();

      if (currentHandle) {
        const closing = currentHandle;
        currentHandle = null;
        closing.close();
      }

      if (!next) {
        currentAction = null;
        return;
      }

      let handle: ClosableHandle | null = null;
      const onDismiss = (): void => {
        if (handle) handles.delete(handle);
        if (disposed) return;
        if (ui.get("action") && currentHandle === handle) {
          currentHandle = null;
          currentAction = null;
          ui.transition("action/close");
        }
      };
      handle = openKind(next, host, rootElement, onDismiss, () => disposed);
      handles.add(handle);
      currentHandle = handle;
      currentAction = next;
    });

    return () => {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      unsubscribeAttribute();
      for (const handle of handles) handle.dispose();
      handles.clear();
      currentHandle = null;
      currentAction = null;
      setAttrSafe(stageEl, "actionState", "closed");
    };
  },
};

export default actionPane;
