import type {
  Deck,
  DeckOrder,
  ReadingDisplay,
} from "../js/library-types";
import { escapeHTML } from "../js/utils";
import { openBottomSheet } from "./bottom-sheet";
import type { BottomSheetHandle } from "./bottom-sheet";
import { icon } from "./icon";
import { checkForAppUpdate, isAppUpdateReady, reloadForAppUpdate } from "../js/pwa-update";

/** Static page in `public/`, served by Firebase Hosting and precached by the service worker. */
export const PRIVACY_NOTICE_URL = "/privacy.html";
const ORDERS: readonly DeckOrder[] = ["default", "random", "reverse"];
const ORDER_LABELS = {
  default: "Default",
  random: "Random",
  reverse: "Reverse",
} as const satisfies Record<DeckOrder, string>;
const READING_DISPLAYS: readonly ReadingDisplay[] = ["reading", "romanization"];
const READING_DISPLAY_LABELS = {
  reading: "Native",
  romanization: "Romanized",
} as const satisfies Record<ReadingDisplay, string>;

interface DeckSettingsState {
  name: string;
  order: DeckOrder;
  readingDisplay: ReadingDisplay;
}

interface DeckSettingsOperations {
  updateDeckName(deckId: string, name: string): Promise<void>;
  updateDeckOrder(deckId: string, order: DeckOrder): Promise<void>;
  updateDeckReadingDisplay(deckId: string, readingDisplay: ReadingDisplay): Promise<void>;
  deleteDeck(deckId: string): Promise<void>;
  exportJson(): void;
  /** Closes settings and puts the phrasebook's cards into reorder mode. */
  reorderCards(): void;
}

export type DeckSettingsChange =
  | { name: string }
  | { order: DeckOrder }
  | { readingDisplay: ReadingDisplay }
  | { deleted: true };

function renderBody({ name, order, readingDisplay }: DeckSettingsState, error: string | null = null): string {
  return `
    ${error ? `<p class="deck-settings-error text-body2 fg-danger" role="alert">${escapeHTML(error)}</p>` : ""}
    <div class="deck-settings-section-header section-label">General</div>
    <button type="button" class="deck-settings-row flex items-center justify-between tappable" id="ds-name-row">
      <span class="deck-settings-label text-body1 font-medium fg-body">Name</span>
      <span class="deck-settings-value flex items-center text-body1 font-medium fg-body" id="ds-name-value">${escapeHTML(name)}</span>
    </button>
    <button type="button" class="deck-settings-row flex items-center justify-between tappable" id="ds-order-row">
      <span class="deck-settings-label text-body1 font-medium fg-body">Card order</span>
      <span class="deck-settings-value deck-settings-value--accent flex items-center text-body1 font-medium fg-accent" id="ds-order-value">
        ${escapeHTML(ORDER_LABELS[order])}
        ${icon("next", { size: "sm", className: "deck-settings-chevron" })}
      </span>
    </button>
    <button type="button" class="deck-settings-row flex items-center justify-between tappable" id="ds-reading-display-row">
      <span class="deck-settings-label text-body1 font-medium fg-body">Reading</span>
      <span class="deck-settings-value deck-settings-value--accent flex items-center text-body1 font-medium fg-accent" id="ds-reading-display-value">
        ${escapeHTML(READING_DISPLAY_LABELS[readingDisplay])}
        ${icon("next", { size: "sm", className: "deck-settings-chevron" })}
      </span>
    </button>
    <button type="button" class="deck-settings-row flex items-center justify-between tappable" id="ds-reorder-row">
      <span class="deck-settings-label text-body1 font-medium fg-body">Reorder cards</span>
    </button>
    <button type="button" class="deck-settings-row flex items-center justify-between tappable" id="ds-export-row">
      <span class="deck-settings-label text-body1 font-medium fg-body">Export JSON</span>
    </button>
    <div class="deck-settings-section-header section-label">About</div>
    <button type="button" class="deck-settings-row flex items-center justify-between tappable" id="ds-update-row">
      <span class="deck-settings-label text-body1 font-medium fg-body">App updates</span>
      <span class="deck-settings-value deck-settings-value--accent flex items-center text-body1 font-medium fg-accent" id="ds-update-status">${isAppUpdateReady() ? "Update ready · Reload" : "Check"}</span>
    </button>
    <a class="deck-settings-row deck-settings-link flex items-center justify-between tappable" id="ds-privacy-row" href="${PRIVACY_NOTICE_URL}">
      <span class="deck-settings-label text-body1 font-medium fg-body">Privacy notice</span>
    </a>
    <div class="deck-settings-section-header section-label">Danger zone</div>
    <button type="button" class="deck-settings-row deck-settings-row--destructive flex items-center justify-between tappable" id="ds-delete-row">
      <span class="deck-settings-label text-body1 font-medium fg-danger">Delete phrasebook</span>
    </button>
  `;
}

/** Opens settings for a persisted phrasebook. */
export function openDeckSettings(
  appElement: HTMLElement,
  deck: Deck,
  operations: DeckSettingsOperations,
  onChanged: (change: DeckSettingsChange) => void,
  onDismiss?: () => void,
): BottomSheetHandle {
  const state: DeckSettingsState = {
    name: deck.name,
    order: deck.order,
    readingDisplay: deck.readingDisplay,
  };
  let disposed = false;
  let busy = false;
  let errorMessage: string | null = null;

  const sheet = openBottomSheet(appElement, {
    kind: "settings",
    bodyHTML: renderBody(state, errorMessage),
    onMount: bind,
    onClose: onDismiss,
    onDispose: () => { disposed = true; },
  });
  return sheet;

  function rerender(): void {
    if (disposed) return;
    const handle = sheet.panel.firstElementChild;
    if (!handle) throw new Error("Missing deck settings sheet handle");
    sheet.panel.innerHTML = "";
    sheet.panel.appendChild(handle);
    sheet.panel.insertAdjacentHTML("beforeend", renderBody(state, errorMessage));
    bind(sheet.panel);
  }

  async function runOperation(task: () => Promise<void>): Promise<void> {
    if (disposed || busy) return;
    busy = true;
    errorMessage = null;
    try {
      await task();
    } catch (error) {
      if (disposed) return;
      errorMessage = error instanceof Error && error.message
        ? error.message
        : "The change could not be saved.";
      rerender();
    } finally {
      busy = false;
    }
  }

  function bind(panel: HTMLElement): void {
    panel.querySelector<HTMLElement>("#ds-name-row")?.addEventListener("click", () => {
      if (disposed || busy) return;
      const value = prompt("Rename phrasebook", state.name);
      const name = value?.trim();
      if (!name || name === state.name) return;
      void runOperation(async () => {
        await operations.updateDeckName(deck.id, name);
        if (disposed) return;
        state.name = name;
        onChanged({ name });
        rerender();
      });
    });

    panel.querySelector<HTMLElement>("#ds-order-row")?.addEventListener("click", () => {
      void runOperation(async () => {
        const index = ORDERS.indexOf(state.order);
        const order = ORDERS[(index + 1) % ORDERS.length];
        await operations.updateDeckOrder(deck.id, order);
        if (disposed) return;
        state.order = order;
        onChanged({ order });
        rerender();
      });
    });

    panel.querySelector<HTMLElement>("#ds-reading-display-row")?.addEventListener("click", () => {
      void runOperation(async () => {
        const index = READING_DISPLAYS.indexOf(state.readingDisplay);
        const readingDisplay = READING_DISPLAYS[(index + 1) % READING_DISPLAYS.length];
        await operations.updateDeckReadingDisplay(deck.id, readingDisplay);
        if (disposed) return;
        state.readingDisplay = readingDisplay;
        onChanged({ readingDisplay });
        rerender();
      });
    });

    panel.querySelector<HTMLElement>("#ds-reorder-row")?.addEventListener("click", () => {
      if (!disposed && !busy) operations.reorderCards();
    });

    panel.querySelector<HTMLElement>("#ds-export-row")?.addEventListener("click", () => {
      if (!disposed && !busy) operations.exportJson();
    });

    panel.querySelector<HTMLElement>("#ds-update-row")?.addEventListener("click", () => {
      if (disposed || busy) return;
      if (isAppUpdateReady()) {
        void reloadForAppUpdate();
        return;
      }
      const status = panel.querySelector<HTMLElement>("#ds-update-status");
      if (status) status.textContent = "Checking…";
      void checkForAppUpdate().then((result) => {
        if (disposed) return;
        const target = panel.querySelector<HTMLElement>("#ds-update-status");
        if (!target) return;
        if (result === "update-ready") target.textContent = "Update ready · Reload";
        else if (result === "offline") target.textContent = "Offline";
        else if (result === "unsupported") target.textContent = "Not installed";
        else target.textContent = "Up to date";
      });
    });
    panel.querySelector<HTMLElement>("#ds-delete-row")?.addEventListener("click", () => {
      if (disposed || busy) return;
      const warning = `Delete "${state.name}"? The phrasebook will be removed, but saved cards will remain in your library.`;
      if (!confirm(warning)) return;
      void runOperation(async () => {
        await operations.deleteDeck(deck.id);
        if (disposed) return;
        onChanged({ deleted: true });
        sheet.close();
      });
    });
  }
}
