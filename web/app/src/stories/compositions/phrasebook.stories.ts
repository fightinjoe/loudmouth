import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, userEvent, waitFor } from 'storybook/test';
import { db, getCards, updateDeckEntryOrder } from '../../js/db';
import type { TabKey } from '../../js/phrasebook-tabs';
import { appStory, getScenario, type ScenarioOptions } from '../support/scenario';
import { FIXTURE_TOPICS } from '../support/fixtures';
import { activePage, openTab, phrasebookPage, tabButton } from '../support/phrasebook';

const meta = {
  title: 'Compositions/Phrasebook', tags: ['autodocs'], argTypes: {},
  parameters: { layout: 'fullscreen', docs: { description: { component: 'src/panes/content-pane.ts and content-pane-render.ts: renderDeckBody under the real content owner, composing src/components/phrasebook-title.ts and card.ts. The title layer sits over a scroller whose cover and language pill give way to sticky category tabs (Phrases, Words, Exchanges, Conversation, then a star-icon Starred tab while anything is starred). Each tab is a page of sticky, collapsible section headings over rounded card stacks: each topic\'s phrases then Translations; word families then Saved words/chunks; one section per exchange with its speaker turns and a play-all button; each topic\'s conversation. The fixture has three topics, each with one word family, phrases, an exchange with alternative responses and a conversation, plus unplaced Translations, Saved words and Saved chunks. Stories select tabs by clicking them or through the production content/set-tab transition; stars, speech, collapsing and reordering remain live against isolated IndexedDB.' } } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const scene = (options: ScenarioOptions, description: string): Story => ({
  ...appStory({ initial: 'textbook', library: 'single', ...options }),
  parameters: { docs: { description: { story: description } } },
});
const sectionKeys = (page: HTMLElement) => [...page.querySelectorAll<HTMLElement>('.book-group')].map((group) => group.dataset.sectionKey!);
/** Clicks a tab as a reader would and checks it is the one selected and shown. */
async function clickTab(tab: TabKey): Promise<void> {
  const reader = await phrasebookPage();
  await userEvent.click(tabButton(tab));
  await waitFor(() => expect(reader).toHaveAttribute('data-active-tab', tab));
  await expect(tabButton(tab)).toHaveAttribute('aria-selected', 'true');
}
/** Expands a section if needed and scrolls its heading up to the sticky tab bar, as the reader would. */
async function showSection(tab: TabKey, sectionKey: string): Promise<void> {
  const page = await openTab(tab);
  const reader = await phrasebookPage();
  const section = page.querySelector<HTMLElement>(`.book-group[data-section-key="${sectionKey}"]`)!;
  const label = section.querySelector<HTMLElement>('.book-group-label')!;
  while (section.dataset.groupState !== 'expanded') await userEvent.click(label);
  reader.scrollTop += section.getBoundingClientRect().top - reader.querySelector('.book-tabs')!.getBoundingClientRect().bottom;
}

export const PhrasesTab: Story = {
  ...scene({}, 'Phrases, the default tab: one section per topic with its things to say, then the Translations collection. Tapping a phrase row opens its breakdown; its trailing button speaks it. Nothing is starred, so the tab bar has no Starred tab.'),
  play: async () => {
    await phrasebookPage();
    await expect(getScenario().app.ui.get('content').tab).toBe('phrases');
    await expect(getScenario().root.querySelectorAll('.book-tab')).toHaveLength(4);
    await expect(sectionKeys(activePage()).at(-1)).toBe('translations');
  },
};
export const WordsTab: Story = {
  ...scene({}, 'Words tab: one section per word family, its topic\'s Drinks, then the Saved words and Saved chunks collections.'),
  play: async () => {
    await clickTab('words');
    await expect(sectionKeys(activePage()).slice(-2)).toEqual(['words', 'chunks']);
  },
};
export const ExchangesTab: Story = { ...scene({}, 'Exchanges tab: one section per exchange. Turns align by speaker; alternatives stay inside their turn, announced as "or". The heading\'s speaker button plays the exchange turn by turn.'), play: async () => { await clickTab('exchanges'); } };
export const ConversationTab: Story = { ...scene({}, 'Conversation tab: one section per topic with speaker-aligned lines.'), play: async () => { await clickTab('conversation'); } };
export const StarsActionPane: Story = {
  ...scene({ starred: true }, 'Every membership starred: the phrasebook-accent Star FAB appears bottom-right with the count. Tapping it opens the Stars action pane titled "${count} Stars" with a Back chevron left, a Words ↔ Cards toggle switch right, and swipe-left In context + Remove actions on each card.'),
  play: async () => {
    await phrasebookPage();
    const fab = getScenario().root.querySelector<HTMLButtonElement>('[data-region="stars-fab"]')!;
    await expect(fab).toHaveAttribute('data-empty', 'false');
    await userEvent.click(fab);
    await waitFor(() => expect(getScenario().root.querySelector('.stars-panel')).not.toBeNull());
    await expect(getScenario().root.querySelector('[data-region="stars-mode-switch"]')).toBeEnabled();
  },
};
export const EmptyStarsKeptOpen: Story = {
  ...scene({ starred: true }, 'Removing the last star inside the Stars action pane keeps the sheet open at "0 Stars", shows the empty state, and disables the Cards review switch; closing hides the Star FAB.'),
  play: async () => {
    await phrasebookPage();
    await userEvent.click(getScenario().root.querySelector<HTMLButtonElement>('[data-region="stars-fab"]')!);
    await waitFor(() => expect(getScenario().root.querySelector('.stars-panel')).not.toBeNull());
    const panel = getScenario().root.querySelector<HTMLElement>('.stars-panel')!;
    for (let btn = panel.querySelector<HTMLElement>('[data-action="stars/remove-card"]'); btn; btn = panel.querySelector<HTMLElement>('[data-action="stars/remove-card"]')) {
      const remaining = panel.querySelectorAll('[data-action="stars/remove-card"]').length;
      await userEvent.click(btn);
      await waitFor(() => expect(panel.querySelectorAll('[data-action="stars/remove-card"]').length).toBeLessThan(remaining));
    }
    await expect(panel.querySelector('[data-region="stars-title"]')).toHaveTextContent('0 Stars');
    await expect(panel.querySelector('.stars-empty')).toBeVisible();
    await expect(panel.querySelector('[data-region="stars-mode-switch"]')).toBeDisabled();
  },
};
export const DuplicateTopicTitles: Story = {
  ...scene({ setup: async ({ groups }) => {
    for (const group of groups) await db.groups.update(group.id, { title: 'At the café' });
  } }, 'Identical topic titles retain distinct persisted IDs: Phrases shows one section per topic, each keyed by its group. Reorder boundaries follow identity, not title text.'),
  play: async () => {
    const page = await openTab('phrases');
    const topics = sectionKeys(page).filter((key) => key.startsWith('topic:'));
    await expect(topics).toHaveLength(FIXTURE_TOPICS.length);
    await expect(new Set(topics).size).toBe(FIXTURE_TOPICS.length);
  },
};
export const CollapsedSection: Story = {
  ...scene({}, 'The first word family starts in peek, expands on tap, and collapses on the next tap: the icon updates and its cards hide.'),
  play: async () => {
    await phrasebookPage();
    const group = activePage().querySelector<HTMLElement>('.book-group')!;
    const label = group.querySelector<HTMLElement>('.book-group-label')!;
    await expect(group).toHaveAttribute('data-group-state', 'peek');
    await userEvent.click(label);
    await expect(group).toHaveAttribute('data-group-state', 'expanded');
    await userEvent.click(label);
    await expect(group).toHaveAttribute('data-group-state', 'collapsed');
    await expect(label).toHaveAttribute('aria-expanded', 'false');
    await expect(group.querySelector('.card-stack')).not.toBeVisible();
  },
};
export const EmptyPhrasebook: Story = {
  ...scene({}, 'Controller state specimen with existing groups and no entries: every category page shows its empty message, and there is no Starred tab. Production wording is retained.'),
  play: async () => {
    await phrasebookPage();
    const { app, data } = getScenario();
    app.ui.transition('content/cards-changed', { cards: [], groups: data.groups, deckId: data.deck!.id });
    await waitFor(() => expect(activePage().querySelector('.book-group')).toBeNull());
    await expect(activePage().querySelector('.book-page-empty')).toBeVisible();
  },
};
export const Translations: Story = { ...scene({}, 'Ungrouped Phrase occurrences close the Phrases tab as the Translations collection, separate from topic placement.'), play: async () => { await showSection('phrases', 'translations'); } };
export const SavedWordsAndChunks: Story = { ...scene({}, 'An unplaced Word with preserved source evidence (Saved words) and a saved Chunk with its exact source snapshot (Saved chunks) close the Words tab.'), play: async () => { await showSection('words', 'words'); } };
export const ReadyCover = scene({ illustration: 'ready' }, 'Real persisted ready stamp artwork: the header behind the title tiles the stamp lattice (tallest stamp 100 CSS px, odd rows offset half a cell) across the full width on plain paper.');
export const WatercolorCover = scene({ illustration: 'watercolor' }, 'A book saved before stamp artwork keeps its persisted watercolor cover behind the title.');
export const FallbackCover = scene({ illustration: 'failed' }, 'Failed stamp artwork uses the existing /textbook/frogs.png fallback; the tabs stay usable.');
export const Reordered: Story = {
  ...scene({ setup: async ({ deck }) => {
    const entries = await getCards(deck!.id);
    const first = entries.find((entry) => entry.occurrence?.section === 'thingsToSay')!;
    const section = entries.filter((entry) => entry.occurrence?.section === 'thingsToSay' && entry.occurrence.groupId === first.occurrence!.groupId);
    const replacements = section.map((entry) => entry.key).reverse();
    const keys = new Set(replacements);
    await updateDeckEntryOrder(deck!.id, entries.map((entry) => keys.has(entry.key) ? replacements.shift()! : entry.key));
  } }, 'Persisted reverse order in the first topic\'s phrases only; the other topics, exchange turns and word families keep their original ordering.'),
  play: async () => { await openTab('phrases'); },
};
export const ReorderMode: Story = {
  ...scene({}, 'Reorder mode, entered from Settings → Reorder cards: the title layer swaps Settings for Cancel and Done, rows show their drag handles and the star trays are hidden.'),
  play: async () => {
    await openTab('phrases');
    await userEvent.click(getScenario().root.querySelector<HTMLElement>('[data-action="content/menu-settings"]')!);
    await waitFor(() => expect(getScenario().root.querySelector('#ds-reorder-row')).not.toBeNull());
    await userEvent.click(getScenario().root.querySelector<HTMLElement>('#ds-reorder-row')!);
    await waitFor(() => expect(getScenario().root.querySelector('#content-pane')).toHaveAttribute('data-edit-mode'));
  },
};
