import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, fireEvent, userEvent, waitFor } from 'storybook/test';
import { db, getCards, getReviewCards, restoreAllData } from '../../js/db';
import type { Group, LibraryEntry } from '../../js/library-types';
import { CATEGORIES, entryTab, type TabKey } from '../../js/phrasebook-tabs';
import { appStory, getScenario, logScenarioEvent } from '../support/scenario';
import { fixtureBackup } from '../support/fixtures';
import { speechEvents, ttsText } from '../support/speech';
import { activePage, openTab, phrasebookPage, tabButton } from '../support/phrasebook';

const meta = {
  title: 'Interactions/Phrasebook', tags: ['autodocs'], argTypes: {},
  parameters: { layout: 'fullscreen', docs: { description: { component: 'src/panes/content-pane.ts, content-pane-actions.ts and content-pane-gestures.ts under mountApp. Real membership stars (through the row tray), canonical identity, the sticky category tabs (click, arrow/Home/End keys, persistence across phrasebooks), the speak button versus row taps, In context links, exchange play-all, collapsible sections, the collapsing title and persisted ordering local to a word family, exchange turn or topic section, entered from Settings → Reorder cards. Plays assert visible outcomes and real DB records, not implementation source strings. Browser pointer acceptance supplements synthetic play for native pointer and keyboard focus.' } } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const result = getScenario().root.querySelector<T>(selector);
  if (!result) throw new Error(`Missing phrasebook journey element: ${selector}`);
  return result;
}
async function click(selector: string): Promise<void> { await userEvent.click(element(selector)); }
const content = () => getScenario().app.ui.get('content');
const entryFor = (row: HTMLElement): LibraryEntry => content().cards.find((entry) => entry.key === row.dataset.entryKey)!;
/** Topics in stored order; setup may replace the seeded groups, so read them from the content owner. */
const topics = (): Group[] => [...content().groups].sort((left, right) => left.position - right.position);
const spoken = () => speechEvents.filter((event) => event.kind === 'speak');
const frames = (count: number) => new Promise<void>((resolve) => {
  const step = (left: number): void => { if (left === 0) resolve(); else requestAnimationFrame(() => step(left - 1)); };
  step(count);
});
const COLLAPSED = 'phrasebook--collapsed';
const FLASH = 'card-flash';
const SWIPED = 'card-row-wrapper--swiped';

/** One synthetic finger through the production touch listeners. */
function touch(target: HTMLElement, type: 'touchstart' | 'touchmove' | 'touchend', x: number, y: number): void {
  const point = new Touch({ identifier: 1, target, clientX: x, clientY: y });
  const active = type === 'touchend' ? [] : [point];
  target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: active, changedTouches: [point], targetTouches: active }));
}
/** A left swipe across a row reveals its star tray. */
function swipeLeft(row: HTMLElement): void {
  const target = row.querySelector<HTMLElement>('.card-term')!;
  const { right, top, height } = target.getBoundingClientRect();
  const y = top + height / 2;
  touch(target, 'touchstart', right - 10, y);
  touch(target, 'touchmove', right - 90, y);
  touch(target, 'touchend', right - 90, y);
}
/** Keyboard focus reveals the star tray; Enter toggles it. */
async function starFromKeyboard(star: HTMLElement): Promise<void> {
  star.focus();
  await userEvent.keyboard('{Enter}');
}
/** Settings → Reorder cards, then wait for the sheet to leave. */
async function enterReorder(): Promise<void> {
  await click('[data-action="content/menu-settings"]');
  await waitFor(() => expect(getScenario().root.querySelector('#ds-reorder-row')).not.toBeNull());
  await click('#ds-reorder-row');
  await waitFor(() => expect(content().editMode).toBe(true));
  await waitFor(() => expect(getScenario().root.querySelector('.deck-settings-panel')).toBeNull());
}

export const MembershipStars: Story = {
  ...appStory({ library: 'multiple', initial: 'textbook' }),
  parameters: { docs: { description: { story: 'The same Phrase in every topic\'s Phrases section shares one membership star, toggled from its row tray with the keyboard; the star-icon Starred tab appears with its count. Another book sharing the canonical Phrase remains independent, and the selected Phrases tab persists across books. Removing the last star inside the Starred tab empties it in place, keeps the tab open, disables Review and keeps focus on the page; leaving the tab removes it. Language browsing has no phrasebook star controls.' } } },
  play: async () => {
    const page = await openTab('phrases');
    const { root, data, app } = getScenario();
    const first = page.querySelector<HTMLElement>('.card-star')!;
    const cardId = first.dataset.cardId!;
    const copies = () => [...root.querySelectorAll<HTMLElement>(`[data-region="deck-pages"] .card-star[data-card-id="${cardId}"]`)];
    const starsFab = () => root.querySelector<HTMLButtonElement>('[data-region="stars-fab"]')!;
    await expect(copies().length).toBeGreaterThan(1);
    await expect(starsFab()).toHaveAttribute('data-empty', 'true');
    await starFromKeyboard(first);
    await waitFor(() => expect(copies().every((button) => button.getAttribute('aria-pressed') === 'true')).toBe(true));
    await waitFor(() => expect(starsFab()).toHaveAttribute('data-empty', 'false'));
    await expect(starsFab()).toHaveAccessibleName('Open 1 Star');
    await expect(await getReviewCards(data.deck!.id)).toHaveLength(1);
    const other = data.decks.find((deck) => deck.lang === data.deck!.lang && deck.id !== data.deck!.id)!;
    await expect((await db.memberships.get([other.id, cardId]))?.starredAt).toBeNull();
    app.ui.transition('content/select-deck', { id: other.id });
    await waitFor(() => expect(content().deck?.id).toBe(other.id));
    await expect(element('[data-region="textbook-reader"]')).toHaveAttribute('data-active-tab', 'phrases');
    await expect(starsFab()).toHaveAttribute('data-empty', 'true');
    await expect(activePage().querySelector(`.card-star[data-card-id="${cardId}"]`)).toHaveAttribute('aria-pressed', 'false');
    await starFromKeyboard(activePage().querySelector<HTMLElement>(`.card-star[data-card-id="${cardId}"]`)!);
    await waitFor(async () => expect(await getReviewCards(other.id)).toHaveLength(1));
    app.ui.transition('content/select-deck', { id: data.deck!.id });
    await waitFor(() => expect(content().deck?.id).toBe(data.deck!.id));
    await userEvent.click(starsFab());
    await waitFor(() => expect(root.querySelector('.stars-panel')).not.toBeNull());
    const starsPanel = root.querySelector<HTMLElement>('.stars-panel')!;
    await expect(starsPanel.querySelector('[data-region="stars-title"]')).toHaveTextContent('1 Star');
    await expect(starsPanel.querySelectorAll('.card-row-wrapper--stars-actions')).toHaveLength(1);
    await userEvent.click(starsPanel.querySelector<HTMLElement>('[data-action="stars/remove-card"]')!);
    await waitFor(() => expect(starsPanel.querySelectorAll('.card-row-wrapper--stars-actions')).toHaveLength(0));
    await expect(starsPanel.querySelector('[data-region="stars-title"]')).toHaveTextContent('0 Stars');
    await expect(starsPanel.querySelector('[data-region="stars-mode-switch"]')).toBeDisabled();
    await expect(await getReviewCards(data.deck!.id)).toHaveLength(0);
    await expect(await getReviewCards(other.id)).toHaveLength(1);
    await userEvent.click(starsPanel.querySelector<HTMLElement>('[data-action="stars/close"]')!);
    await waitFor(() => expect(root.querySelector('.stars-panel')).toBeNull());
    await expect(starsFab()).toHaveAttribute('data-empty', 'true');
    await expect(copies().every((button) => button.getAttribute('aria-pressed') === 'false')).toBe(true);
    app.ui.transition('content/select-deck', { id: `lang:${data.deck!.lang}` });
    await waitFor(() => expect(root.querySelector('.phrasebook-title')).toHaveTextContent('Starred cards'));
    await expect([...root.querySelectorAll('.book-tab')].map((button) => button.textContent?.trim()))
      .toEqual(['Words', 'Phrases', 'Exchanges', 'Conversations']);
    await expect(root.querySelectorAll('.card-star')).toHaveLength(0);
    logScenarioEvent('Shared occurrences, independent books, persistent tab, Stars action pane and read-only browse completed');
  },
};

export const TabNavigation: Story = {
  ...appStory({ library: 'single', initial: 'textbook' }),
  globals: { viewport: { value: 'mobile', isRotated: false } },
  parameters: { docs: { description: { story: 'The tab bar lists Words, Phrases, Exchanges and Conversation (no Starred tab while nothing is starred), with roving tabindex. Clicking a tab shows only its page and, when the reader had scrolled past the pinned tabs, starts the new page at its top without bringing the cover back. Arrow keys, Home and End select and focus tabs, wrapping at both ends.' } } },
  play: async () => {
    const reader = await phrasebookPage();
    const tabs = element('[data-region="deck-tabs"]');
    const buttons = () => [...tabs.querySelectorAll<HTMLElement>('.book-tab')];
    await expect(buttons().map((button) => button.dataset.tab)).toEqual(CATEGORIES.map(({ key }) => key));
    await expect(buttons().map((button) => button.textContent?.trim())).toEqual(CATEGORIES.map(({ title }) => title));
    const shows = async (tab: TabKey) => {
      await waitFor(() => expect(reader).toHaveAttribute('data-active-tab', tab));
      await expect(content().tab).toBe(tab);
      for (const button of buttons()) {
        await expect(button).toHaveAttribute('aria-selected', String(button.dataset.tab === tab));
        await expect(button).toHaveAttribute('tabindex', button.dataset.tab === tab ? '0' : '-1');
      }
      await expect([...reader.querySelectorAll<HTMLElement>('.book-page')].filter((page) => page.checkVisibility()).map((page) => page.dataset.tab)).toEqual([tab]);
    };
    await shows('words');
    for (const group of activePage().querySelectorAll<HTMLElement>('.book-group[data-group-state="collapsed"]')) {
      const label = group.querySelector<HTMLElement>('.book-group-label')!;
      await userEvent.click(label);
    }
    const pages = element('[data-region="deck-pages"]');
    pages.scrollTop = 260;
    pages.dispatchEvent(new Event('scroll'));
    await frames(2);
    const pageTop = () => activePage().getBoundingClientRect().top - tabs.getBoundingClientRect().bottom;
    await expect(pageTop()).toBeLessThan(-1);
    await userEvent.click(tabButton('phrases'));
    await shows('phrases');
    await expect(Math.abs(pageTop())).toBeLessThanOrEqual(1);
    await expect(tabs.getBoundingClientRect().top).toBeGreaterThanOrEqual(reader.getBoundingClientRect().top);
    await expect(reader).toHaveAttribute('data-header-state', 'collapsed');
    await expect(pages.scrollTop).toBe(0);
    tabButton('phrases').focus();
    for (const [key, tab] of [['{ArrowRight}', 'exchanges'], ['{End}', 'conversation'], ['{ArrowRight}', 'words'], ['{ArrowLeft}', 'conversation'], ['{Home}', 'words']] as const) {
      await userEvent.keyboard(key);
      await shows(tab);
      await expect(tabButton(tab), `focus after ${key}`).toHaveFocus();
    }
    logScenarioEvent('Tab click, page-top reset and arrow/Home/End selection completed');
  },
};

export const HeaderCollapse: Story = {
  ...appStory({ library: 'single', initial: 'textbook' }),
  globals: { viewport: { value: 'mobile', isRotated: false } },
  parameters: { docs: { description: { story: 'Pulling up against the expanded hero resists immediately and rebounds below the 56px detent; pulling past 56px pops mid-gesture into the slim title bar with 0px residual card scroll, and pulling down from the top of the card list pops back to the artwork.' } } },
  play: async () => {
    const reader = await phrasebookPage();
    const pages = element('[data-region="deck-pages"]');
    const body = element('[data-region="content-body"]');
    // Light tug below 56px rebounds to expanded.
    touch(pages, 'touchstart', 180, 520);
    touch(pages, 'touchmove', 180, 488);
    touch(pages, 'touchend', 180, 488);
    await waitFor(() => expect(reader).toHaveAttribute('data-header-state', 'expanded'));
    await expect(body).not.toHaveClass(COLLAPSED);

    // Pull past 56px pops cleanly to collapsed with 0px residual card scroll.
    touch(pages, 'touchstart', 180, 520);
    touch(pages, 'touchmove', 180, 420);
    touch(pages, 'touchend', 180, 420);
    await waitFor(() => expect(reader).toHaveAttribute('data-header-state', 'collapsed'));
    await expect(body).toHaveClass(COLLAPSED);
    await expect(pages.scrollTop).toBe(0);

    // Pull down past 56px from top of cards pops back to expanded.
    touch(pages, 'touchstart', 180, 240);
    touch(pages, 'touchmove', 180, 340);
    touch(pages, 'touchend', 180, 340);
    await waitFor(() => expect(reader).toHaveAttribute('data-header-state', 'expanded'));
    await expect(body).not.toHaveClass(COLLAPSED);
    logScenarioEvent('Detent resists light tugs, pops cleanly to collapsed with 0px residual scroll, and expands from top');
  },
};

export const CardRowActions: Story = {
  ...appStory({ library: 'single', initial: 'textbook' }),
  parameters: { docs: { description: { story: 'Every row\'s trailing button speaks it. Tapping a Phrase row opens its breakdown without speaking, and closing returns focus to the row; tapping a Word row speaks it and opens nothing.' } } },
  play: async () => {
    const { app, root } = getScenario();
    const phrase = (await openTab('phrases')).querySelector<HTMLElement>('.card-row-wrapper')!;
    const entry = entryFor(phrase);
    await userEvent.click(phrase.querySelector<HTMLElement>('.card-speak')!);
    await expect(spoken().at(-1)).toMatchObject({ text: ttsText(entry.card), lang: entry.card.lang });
    await expect(app.ui.get('details')).toBeNull();
    const count = spoken().length;
    const opener = phrase.querySelector<HTMLElement>('.card-term')!;
    await expect(opener).toHaveAccessibleName(`Phrase details: ${entry.card.translation}`);
    await userEvent.click(opener);
    await waitFor(() => expect(app.ui.get('details')?.entry.key).toBe(entry.key));
    await expect(spoken()).toHaveLength(count);
    await waitFor(() => expect(root.querySelector('#details-layer')).toHaveAttribute('data-details-state', 'open'));
    await fireEvent.keyDown(element('.details-close'), { key: 'Escape' });
    await waitFor(() => expect(root.querySelector('#details-layer')).toHaveAttribute('data-details-state', 'closed'));
    await expect(opener).toHaveFocus();

    const word = (await openTab('words')).querySelector<HTMLElement>('.card-row-wrapper')!;
    await userEvent.click(word.querySelector<HTMLElement>('.card-term')!);
    await expect(spoken()).toHaveLength(count + 1);
    await expect(spoken().at(-1)?.text).toBe(ttsText(entryFor(word).card));
    await expect(app.ui.get('details')).toBeNull();
    logScenarioEvent('Speak button, Phrase row details and Word row speech completed');
  },
};

export const StarTray: Story = {
  ...appStory({ library: 'single', initial: 'textbook' }),
  parameters: { docs: { description: { story: 'A left swipe (TouchEvent input through the production gesture) reveals a row\'s star tray; tapping the row then only closes the tray, without speaking or opening details. Swiping again and tapping the star stars the membership and adds the Starred tab.' } } },
  play: async () => {
    const { app, data } = getScenario();
    const row = (await openTab('words')).querySelector<HTMLElement>('.card-row-wrapper')!;
    const { cardId } = entryFor(row);
    swipeLeft(row);
    await expect(row).toHaveClass(SWIPED);
    const before = spoken().length;
    await userEvent.click(row.querySelector<HTMLElement>('.card-term')!);
    await expect(row).not.toHaveClass(SWIPED);
    await expect(spoken()).toHaveLength(before);
    await expect(app.ui.get('details')).toBeNull();
    swipeLeft(row);
    await expect(row).toHaveClass(SWIPED);
    const star = row.querySelector<HTMLElement>('.card-star')!;
    await userEvent.click(star);
    await waitFor(() => expect(activePage().querySelector(`.card-star[data-card-id="${cardId}"]`)).toHaveAttribute('aria-pressed', 'true'));
    await expect((await db.memberships.get([data.deck!.id, cardId]))?.starredAt).not.toBeNull();
    await waitFor(() => expect(element('[data-region="stars-fab"]')).toHaveAccessibleName('Open 1 Star'));
    logScenarioEvent('Swipe reveals the tray, row tap closes it, tray star persists');
  },
};

export const InContext: Story = {
  ...appStory({ library: 'single', initial: 'textbook', starred: true }),
  globals: { viewport: { value: 'mobile', isRotated: false } },
  parameters: { docs: { description: { story: 'Inside the Stars action pane, each card names its topic and family. Swiping left reveals "In context", which closes the sheet, switches to the entry\'s category tab, expands its section if collapsed, scrolls the row below the pinned tabs and heading, flashes it and focuses its speak button.' } } },
  play: async () => {
    const reader = await phrasebookPage();
    const { root } = getScenario();
    await userEvent.click(element('[data-region="stars-fab"]'));
    await waitFor(() => expect(root.querySelector('.stars-panel')).not.toBeNull());
    const panel = root.querySelector<HTMLElement>('.stars-panel')!;
    const contextBtn = [...panel.querySelectorAll<HTMLElement>('[data-action="stars/in-context"]')]
      .find((button) => content().cards.find((entry) => entry.key === button.dataset.entryKey)?.occurrence?.groupId !== undefined)!;
    const entry = content().cards.find((candidate) => candidate.key === contextBtn.dataset.entryKey)!;
    const tab = entryTab(entry);
    await expect(contextBtn.closest('.card-row-wrapper')!.querySelector('.starred-context')).toHaveTextContent(topics().find((group) => group.id === entry.occurrence!.groupId)!.title);
    const target = () => reader.querySelector<HTMLElement>(`.book-page[data-tab="${tab}"] .card-row-wrapper[data-entry-key="${CSS.escape(entry.key)}"]`)!;
    const targetGroup = target().closest<HTMLElement>('.book-group')!;
    const toggle = targetGroup.querySelector<HTMLElement>('.book-group-label')!;
    // Close pane briefly to collapse the target group first, then reopen Stars and trigger In context.
    await userEvent.click(panel.querySelector<HTMLElement>('[data-action="stars/close"]')!);
    await waitFor(() => expect(root.querySelector('.stars-panel')).toBeNull());
    await userEvent.click(tabButton(tab));
    while (targetGroup.dataset.groupState !== 'collapsed') await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(element('[data-region="stars-fab"]'));
    await waitFor(() => expect(root.querySelector('.stars-panel')).not.toBeNull());
    const reopenedBtn = root.querySelector<HTMLElement>(`.stars-panel [data-action="stars/in-context"][data-entry-key="${CSS.escape(entry.key)}"]`)!;
    await userEvent.click(reopenedBtn);
    await waitFor(() => expect(root.querySelector('.stars-panel')).toBeNull());
    await waitFor(() => expect(reader).toHaveAttribute('data-active-tab', tab));
    await expect(targetGroup).toHaveAttribute('data-group-state', 'expanded');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(target()).toHaveClass(FLASH);
    await expect(reader.querySelectorAll(`.${FLASH}`)).toHaveLength(1);
    const { top, bottom } = target().getBoundingClientRect();
    await expect(top).toBeGreaterThanOrEqual(element('[data-region="deck-tabs"]').getBoundingClientRect().bottom);
    await expect(bottom).toBeLessThanOrEqual(reader.getBoundingClientRect().bottom);
    await expect(target().querySelector('.card-speak')).toHaveFocus();
    logScenarioEvent('In context closed Stars pane, switched tab, expanded the section, revealed, flashed and focused the row');
  },
};

export const ExchangeSpeakAll: Story = {
  ...appStory({ library: 'single', initial: 'textbook' }),
  parameters: { docs: { description: { story: 'An exchange heading\'s star and speaker buttons appear only when the group is expanded (star to the left of speaker). Speaking cancels any speech, then plays the exchange turn by turn: the first response of each turn, never the alternatives.' } } },
  play: async () => {
    const group = (await openTab('exchanges')).querySelector<HTMLElement>('.book-group')!;
    const actions = group.querySelector<HTMLElement>('.book-group-actions')!;
    await expect(actions).not.toBeVisible();
    await userEvent.click(group.querySelector<HTMLElement>('.book-group-label')!);
    await expect(group).toHaveAttribute('data-group-state', 'expanded');
    await expect(actions).toBeVisible();
    const turns = [...group.querySelectorAll<HTMLElement>('.card-turn')];
    await expect(turns.some((turn) => turn.querySelectorAll('.card-row-wrapper').length > 1)).toBe(true);
    const expected = turns.map((turn) => entryFor(turn.querySelector<HTMLElement>('.card-row-wrapper')!).card);
    const before = speechEvents.length;
    await userEvent.click(group.querySelector<HTMLElement>('[data-action="content/speak-section"]')!);
    await expect(speechEvents.slice(before)).toEqual([{ kind: 'cancel' }, ...expected.map((card) => ({ kind: 'speak', text: ttsText(card), lang: card.lang }))]);
    const star = group.querySelector<HTMLElement>('[data-action="content/star-section"]')!;
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(star);
    await waitFor(() => expect(star).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(getScenario().root.querySelector('.book-tab[data-tab="starred"]')).not.toBeNull());
    logScenarioEvent('Exchange played turn by turn and starred as a group');
  },
};

export const CollapseAndExpand: Story = {
  ...appStory({ library: 'single', initial: 'textbook' }),
  parameters: { docs: { description: { story: 'The first section on every tab defaults to peek and subsequent sections default to collapsed. Tapping a heading expands peek or collapsed groups and collapses expanded groups (peek is initial-only) by click or keyboard, and group state survives tab switches and star changes.' } } },
  play: async () => {
    const groups = [...(await openTab('words')).querySelectorAll<HTMLElement>('.book-group')];
    const group = groups[0]!;
    const second = groups[1]!;
    const toggle = group.querySelector<HTMLElement>('.book-group-label')!;
    const cards = group.querySelector<HTMLElement>('[data-region="section-cards"]')!;
    await expect(toggle).toHaveAttribute('aria-controls', cards.id);
    await expect(group).toHaveAttribute('data-group-state', 'peek');
    await expect(second).toHaveAttribute('data-group-state', 'collapsed');
    await expect(cards).toBeVisible();
    await expect(second.querySelector('[data-region="section-cards"]')).not.toBeVisible();

    // peek -> expanded -> collapsed
    await userEvent.click(toggle);
    await expect(group).toHaveAttribute('data-group-state', 'expanded');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    await expect(group).toHaveAttribute('data-group-state', 'collapsed');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(cards).not.toBeVisible();

    // Keyboard Enter toggles collapsed -> expanded -> collapsed (never back into peek)
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    await expect(group).toHaveAttribute('data-group-state', 'expanded');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(cards).toBeVisible();
    await userEvent.click(toggle);
    await expect(group).toHaveAttribute('data-group-state', 'collapsed');

    const phrases = await openTab('phrases');
    await starFromKeyboard(phrases.querySelector<HTMLElement>('.card-star')!);
    await waitFor(() => expect(getScenario().root.querySelector('.book-tab[data-tab="starred"]')).not.toBeNull());
    await openTab('words');
    await expect(group.isConnected).toBe(true);
    await expect(group).toHaveAttribute('data-group-state', 'collapsed');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(cards).not.toBeVisible();
    await userEvent.click(toggle);
    await expect(group).toHaveAttribute('data-group-state', 'expanded');
    await expect(cards).toBeVisible();
    logScenarioEvent('Group collapse toggle (with initial-only peek) survives tab switches and star changes');
  },
};

function sectionEntries(entries: LibraryEntry[], groupId: string): LibraryEntry[] {
  return entries.filter((entry) => entry.occurrence?.groupId === groupId && entry.occurrence.section === 'thingsToSay');
}
function rowKeys(region: HTMLElement): string[] {
  return [...region.querySelectorAll<HTMLElement>('.card-row-wrapper')].map((row) => row.dataset.entryKey!);
}
const phrasesRegion = (groupId: string) => activePage().querySelector<HTMLElement>(`[data-reorder-region="thingsToSay:${CSS.escape(groupId)}"]`)!;
function reversePhrasesWithTouch(groupId: string): void {
  const rows = [...phrasesRegion(groupId).querySelectorAll<HTMLElement>('.card-row-wrapper')];
  const start = rows[0]!.getBoundingClientRect();
  const end = rows[1]!.getBoundingClientRect();
  const handle = element('#reorder-handle');
  const x = handle.getBoundingClientRect().left + 2;
  touch(handle, 'touchstart', x, start.top + start.height / 2);
  touch(handle, 'touchmove', x, end.bottom + start.height);
  touch(handle, 'touchend', x, end.bottom + start.height);
}

export const ReorderDoneAndCancel: Story = {
  ...appStory({ library: 'single', initial: 'textbook' }),
  globals: { viewport: { value: 'mobile', isRotated: false } },
  parameters: { docs: { description: { story: 'Settings → Reorder cards enters reorder mode on the Phrases tab; the title layer shows Cancel and Done. TouchEvent input goes through the production reorder handle and geometry. Done persists the first topic\'s phrase order and leaves the other topics untouched; a second reorder followed by Cancel restores it and saves nothing. Browser acceptance supplements this with native pointer/touch input. No DOM reorder is performed by the story.' } } },
  play: async () => {
    await openTab('phrases');
    const { data } = getScenario();
    const deckId = data.deck!.id;
    const [groupId, ...otherIds] = topics().map((group) => group.id);
    const sections = async (ids: readonly string[]) => { const entries = await getCards(deckId); return ids.map((id) => sectionEntries(entries, id).map((entry) => entry.key)); };
    const original = (await sections([groupId!]))[0]!;
    const others = await sections(otherIds);
    const reversed = [...original].reverse();
    await enterReorder();
    await expect(element('.phrasebook-done')).toBeVisible();
    await expect(element('.phrasebook-cancel-edit')).toBeVisible();
    reversePhrasesWithTouch(groupId!);
    await expect(rowKeys(phrasesRegion(groupId!))).toEqual(reversed);
    await click('.phrasebook-done');
    await waitFor(() => expect(content().editMode).toBe(false));
    await expect(await sections([groupId!, ...otherIds])).toEqual([reversed, ...others]);
    await enterReorder();
    reversePhrasesWithTouch(groupId!);
    await expect(rowKeys(phrasesRegion(groupId!))).toEqual(original);
    await click('.phrasebook-cancel-edit');
    await expect(content().editMode).toBe(false);
    await expect(rowKeys(phrasesRegion(groupId!))).toEqual(reversed);
    await expect((await sections([groupId!]))[0]).toEqual(reversed);
    logScenarioEvent('Topic-local touch reorder Done persisted; Cancel restored');
  },
};

export const ReorderBoundaries: Story = {
  ...appStory({ library: 'single', initial: 'textbook', setup: async () => {
    const backup = fixtureBackup();
    const group = backup.groups[0]!;
    const family = { id: '22222222-2222-4222-8222-222222222222', title: 'Another word family', position: 1 };
    group.wordFamilies.push(family);
    const source = backup.topicWords.find((entry) => entry.groupId === group.id)!;
    backup.topicWords.push({ ...source, id: '33333333-3333-4333-8333-333333333333', familyId: family.id, position: 0 });
    await restoreAllData(backup);
  } }),
  parameters: { docs: { description: { story: 'Typed reorder boundary probes while the real edit owner is active. Attempts to move across sections, exchange turns or word families of one topic, or across topics within the same section, exchange turn or same-titled word family, leave the visible order and persisted records unchanged. Starred cannot enter edit mode. These guard probes supplement, rather than replace, the gesture Done/Cancel journey.' } } },
  play: async () => {
    await openTab('words');
    const { app } = getScenario();
    await enterReorder();
    const entries = content().cards;
    const [groupId, otherId] = topics().map((group) => group.id);
    const occurrence = (id: string, section: string, turnIndex?: number) => entries.find((entry) => entry.occurrence?.groupId === id
      && entry.occurrence.section === section && (turnIndex === undefined || entry.occurrence.turnIndex === turnIndex))!;
    const word = (id: string, familyIndex: number) => {
      const families = [...topics().find((group) => group.id === id)!.wordFamilies].sort((left, right) => left.position - right.position);
      return entries.find((entry) => entry.wordPlacement?.groupId === id && entry.wordPlacement.familyId === families[familyIndex]!.id)!;
    };
    const probes: [string, LibraryEntry, LibraryEntry][] = [
      ['section', occurrence(groupId!, 'thingsToSay'), occurrence(groupId!, 'exampleConversation')],
      ['exchange turn', occurrence(groupId!, 'likelyExchanges', 0), occurrence(groupId!, 'likelyExchanges', 1)],
      ['word family', word(groupId!, 0), word(groupId!, 1)],
      ['topic (phrases)', occurrence(groupId!, 'thingsToSay'), occurrence(otherId!, 'thingsToSay')],
      ['topic (exchange turn)', occurrence(groupId!, 'likelyExchanges', 0), occurrence(otherId!, 'likelyExchanges', 0)],
      ['topic (same-titled family)', word(groupId!, 0), word(otherId!, 0)],
    ];
    const original = [...content().editOrder!];
    const visibleRows = () => [...element('[data-region="deck-pages"]').querySelectorAll<HTMLElement>('.card-row-wrapper')].map((row) => row.dataset.entryKey);
    const visible = visibleRows();
    for (const [boundary, left, right] of probes) {
      await expect(left, boundary).toBeDefined();
      await expect(right, boundary).toBeDefined();
      app.ui.transition('content/reorder', { pageOrder: [right.key, left.key] });
      await expect(content().editOrder, boundary).toEqual(original);
      await expect(visibleRows(), boundary).toEqual(visible);
    }
    await click('.phrasebook-done');
    await waitFor(() => expect(content().editMode).toBe(false));
    await expect((await getCards(getScenario().data.deck!.id)).map((entry) => entry.key)).toEqual(original);
    logScenarioEvent('Cross-section, cross-turn, cross-family and cross-topic moves rejected');
  },
};
