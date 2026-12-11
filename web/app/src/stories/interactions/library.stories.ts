import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, userEvent, waitFor } from 'storybook/test';
import { getCards, getDecks } from '../../js/db';
import { appStory, getScenario, logScenarioEvent } from '../support/scenario';
import { requests } from '../support/transport';

const meta = {
  title: 'Interactions/Library', tags: ['autodocs'], argTypes: {},
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Executable journeys through src/panes/nav-pane.ts and content-pane.ts, mounted by appStory/mountApp with real sandbox persistence. No live generation or speech. Reset scenario restores fixture state; resulting scenes remain interactive.' } } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const element = (selector: string): HTMLElement => {
  const result = getScenario().root.querySelector<HTMLElement>(selector);
  if (!result) throw new Error(`Missing library journey element: ${selector}`);
  return result;
};
async function click(selector: string): Promise<void> {
  await waitFor(() => expect(getScenario().root.querySelector(selector)).not.toBeNull());
  await userEvent.click(element(selector));
}

export const CreateOpensCreationWithoutRequest: Story = {
  ...appStory({ library: 'empty' }),
  parameters: { docs: { description: { story: 'Click the empty library’s Create phrasebook button. Creation opens on an empty situation; no generation endpoint is called and nothing is saved.' } } },
  play: async () => {
    await click('.nav-create');
    await waitFor(() => expect(getScenario().root.querySelector('.creation-input-field')).toHaveValue(''));
    await expect(await getDecks()).toHaveLength(0);
    await expect(requests).toHaveLength(0);
    logScenarioEvent('Create phrasebook opened creation without generation', 'empty situation');
  },
};

export const MenuLanguageBrowseAndBack: Story = {
  ...appStory({ library: 'multiple', initial: 'textbook', starred: true }),
  play: async () => {
    await click('[data-action="content/menu"]');
    await waitFor(() => expect(getScenario().app.ui.get('shell').exposed).toBe('background'));
    await click('[data-action="nav/select-tab"][data-nav-tab="languages"]');
    await click('[data-action="nav/browse-lang"][data-lang="ja"]');
    await waitFor(() => expect(element('[data-region="browse-list"]')).toHaveTextContent('Starred cards'));
    await expect(getScenario().app.ui.get('shell').exposed).toBe('foreground');
    await click('[data-action="content/browse-back"]');
    await waitFor(() => expect(getScenario().root.querySelector('[data-region="textbook-reader"]')).not.toBeNull());
    await expect(getScenario().app.ui.get('content').browse).toBeNull();
    await expect(getScenario().app.ui.get('shell').exposed).toBe('background');
    await click('[data-action="nav/select-tab"][data-nav-tab="languages"]');
    await click('[data-action="nav/browse-lang"][data-lang="ja"]');
    await click('[data-action="content/browse-select"][data-deck-id="lang:ja"]');
    await waitFor(() => expect(element('[data-region="deck-tabs"]')).toHaveTextContent('Conversations'));
    await expect([...getScenario().root.querySelectorAll('.book-tab')].map((tab) => tab.textContent?.trim()))
      .toEqual(['Words', 'Phrases', 'Exchanges', 'Conversations']);
    await expect(getScenario().root.querySelectorAll('.card-star')).toHaveLength(0);
    await expect(getScenario().root.querySelector('[data-action="content/review"]')).toBeNull();
    await expect(requests).toHaveLength(0);
    logScenarioEvent('Menu, language browse, Back and tabbed Starred cards completed');
  },
};

export const ShelfKeyboardAndStoredBookOrdering: Story = {
  ...appStory({ library: 'multiple' }),
  globals: { viewport: { value: 'narrow', isRotated: false } },
  play: async () => {
    await waitFor(() => expect(getScenario().root.querySelectorAll('.nav-book')).toHaveLength(6));
    const booksTab = element('#nav-tab-phrasebooks');
    booksTab.focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(element('#nav-pane')).toHaveAttribute('data-nav-tab', 'languages');
    await userEvent.keyboard('{ArrowLeft}');
    await expect(element('#nav-pane')).toHaveAttribute('data-nav-tab', 'phrasebooks');
    const books = [...getScenario().root.querySelectorAll<HTMLElement>('.nav-book')];
    const chosen = books[books.length - 1];
    const id = chosen.dataset.deckId!;
    const count = new Set((await getCards(id)).map((entry) => entry.cardId)).size;
    await expect(count).toBeGreaterThan(0);
    await userEvent.click(chosen);
    await waitFor(() => expect(getScenario().app.ui.get('content').deck?.id).toBe(id));
    await click('[data-action="content/menu"]');
    await waitFor(() => expect(element('.nav-book').dataset.deckId).toBe(id));
    logScenarioEvent('Tab keyboard navigation and most-recent ordering preserved', id);
  },
};
