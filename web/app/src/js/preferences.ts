import type { Lang } from "@catchphrase/card-schema";
import type { Ability, ReadingDisplay } from "./library-types";
import { isAbility } from "./ability";
import { isPickerLanguage } from "./lang";

import { PREFERENCE_PREFIX } from "./storage-config";

export const LAST_DECK_KEY = `${PREFERENCE_PREFIX}lastDeckId`;
export const CREATION_LANGUAGE_KEY = `${PREFERENCE_PREFIX}creationLanguage`;
export const LANGUAGE_ABILITY_PREFIX = `${PREFERENCE_PREFIX}languageAbility.`;
export const LANGUAGE_READING_DISPLAY_PREFIX = `${PREFERENCE_PREFIX}languageReadingDisplay.`;
export const SESSION_STATE_KEY = `${PREFERENCE_PREFIX}sessionState`;

export type SavedReadingTab = "words" | "phrases" | "exchanges" | "conversation";
export type SavedNavTab = "phrasebooks" | "languages";
export type SavedShell = "foreground" | "background";
export type SavedGroupState = "expanded" | "collapsed";

const VALID_TABS: Record<SavedReadingTab, true> = {
  words: true,
  phrases: true,
  exchanges: true,
  conversation: true,
};
const VALID_NAV_TABS: Record<SavedNavTab, true> = {
  phrasebooks: true,
  languages: true,
};
const VALID_SHELLS: Record<SavedShell, true> = {
  foreground: true,
  background: true,
};

export interface ReadingSessionState {
  deckId: string;
  tab: SavedReadingTab;
  scrollTop: number;
  headerCollapsed?: boolean;
  groupStates?: Record<string, SavedGroupState>;
}

export interface AppSessionState {
  shell?: SavedShell;
  navTab?: SavedNavTab;
  navScrollTop?: number;
  reading?: ReadingSessionState;
}

function parseNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

function parseReadingState(value: unknown): ReadingSessionState | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.deckId !== "string" || !raw.deckId) return undefined;
  if (typeof raw.tab !== "string") return undefined;
  const tab: SavedReadingTab | undefined = raw.tab === "starred"
    ? "phrases"
    : Object.hasOwn(VALID_TABS, raw.tab)
      ? (raw.tab as SavedReadingTab)
      : undefined;
  if (!tab) return undefined;
  const scrollTop = parseNonNegativeNumber(raw.scrollTop) ?? 0;
  const headerCollapsed = raw.headerCollapsed === true ? true : undefined;
  let groupStates: Record<string, SavedGroupState> | undefined;
  if (raw.groupStates && typeof raw.groupStates === "object" && !Array.isArray(raw.groupStates)) {
    const cleaned: Record<string, SavedGroupState> = {};
    for (const [key, state] of Object.entries(raw.groupStates as Record<string, unknown>)) {
      if (state === "expanded" || state === "collapsed") cleaned[key] = state;
    }
    if (Object.keys(cleaned).length > 0) groupStates = cleaned;
  }
  return {
    deckId: raw.deckId,
    tab,
    scrollTop,
    ...(headerCollapsed ? { headerCollapsed } : {}),
    ...(groupStates ? { groupStates } : {}),
  };
}

export function getSessionState(): AppSessionState | null {
  try {
    const raw = localStorage.getItem(SESSION_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    const result: AppSessionState = {};
    if (typeof obj.shell === "string" && Object.hasOwn(VALID_SHELLS, obj.shell)) result.shell = obj.shell as SavedShell;
    if (typeof obj.navTab === "string" && Object.hasOwn(VALID_NAV_TABS, obj.navTab)) result.navTab = obj.navTab as SavedNavTab;
    const navScrollTop = parseNonNegativeNumber(obj.navScrollTop);
    if (navScrollTop !== undefined) result.navScrollTop = navScrollTop;
    const reading = parseReadingState(obj.reading);
    if (reading) result.reading = reading;
    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

export function saveSessionState(patch: Partial<AppSessionState>): void {
  try {
    const current = getSessionState() ?? {};
    const next: AppSessionState = { ...current, ...patch };
    if (patch.reading === undefined && "reading" in patch) delete next.reading;
    localStorage.setItem(SESSION_STATE_KEY, JSON.stringify(next));
  } catch {
    // Storage-disabled environments have no durable preference.
  }
}


export function getLastDeckId(): string | null {
  try {
    return localStorage.getItem(LAST_DECK_KEY);
  } catch {
    return null;
  }
}

export function setLastDeckId(deckId: string | null): void {
  try {
    if (deckId) localStorage.setItem(LAST_DECK_KEY, deckId);
    else localStorage.removeItem(LAST_DECK_KEY);
  } catch {
    // Storage-disabled environments have no durable preference.
  }
}

export function getLastAbility(lang: Lang): Ability | undefined {
  try {
    const ability = localStorage.getItem(`${LANGUAGE_ABILITY_PREFIX}${lang}`);
    return isAbility(ability) ? ability : undefined;
  } catch {
    return undefined;
  }
}

export function setLastAbility(lang: Lang, ability: Ability): void {
  try {
    if (isAbility(ability)) {
      localStorage.setItem(`${LANGUAGE_ABILITY_PREFIX}${lang}`, ability);
    }
  } catch {
    // Storage-disabled environments have no durable preference.
  }
}

function isReadingDisplay(value: unknown): value is ReadingDisplay {
  return value === "reading" || value === "romanization";
}

export function getLastReadingDisplay(lang: Lang): ReadingDisplay | undefined {
  try {
    const readingDisplay = localStorage.getItem(`${LANGUAGE_READING_DISPLAY_PREFIX}${lang}`);
    return isReadingDisplay(readingDisplay) ? readingDisplay : undefined;
  } catch {
    return undefined;
  }
}

export function setLastReadingDisplay(lang: Lang, readingDisplay: ReadingDisplay): void {
  try {
    if (isReadingDisplay(readingDisplay)) {
      localStorage.setItem(`${LANGUAGE_READING_DISPLAY_PREFIX}${lang}`, readingDisplay);
    }
  } catch {
    // Storage-disabled environments have no durable preference.
  }
}

export function getLastCreationLanguage(): Lang | undefined {
  try {
    const lang = localStorage.getItem(CREATION_LANGUAGE_KEY);
    return isPickerLanguage(lang) ? lang : undefined;
  } catch {
    return undefined;
  }
}

export function setLastCreationLanguage(lang: Lang): void {
  try {
    if (isPickerLanguage(lang)) localStorage.setItem(CREATION_LANGUAGE_KEY, lang);
  } catch {
    // Storage-disabled environments have no durable preference.
  }
}
