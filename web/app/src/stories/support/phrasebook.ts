import { expect, waitFor } from 'storybook/test';
import type { TabKey } from '../../js/phrasebook-tabs';
import { getScenario } from './scenario';

/** Production content owner with a stored phrasebook's tabbed page mounted. */
export async function phrasebookPage(): Promise<HTMLElement> {
  let reader: HTMLElement | null = null;
  await waitFor(() => {
    reader = getScenario().root.querySelector<HTMLElement>('#content-pane [data-region="textbook-reader"]');
    expect(reader?.querySelector('[data-region="deck-tabs"] .book-tab')).toBeTruthy();
  });
  return reader!;
}

/** The tab button for one category (or Starred) in the sticky tab bar. */
export function tabButton(tab: TabKey): HTMLElement {
  const button = getScenario().root.querySelector<HTMLElement>(`#content-pane .book-tab[data-tab="${tab}"]`);
  if (!button) throw new Error(`No ${tab} tab`);
  return button;
}

/** The page CSS shows: the one matching the reader's data-active-tab. */
export function activePage(): HTMLElement {
  const reader = getScenario().root.querySelector<HTMLElement>('#content-pane [data-region="textbook-reader"]');
  const page = reader?.querySelector<HTMLElement>(`.book-page[data-tab="${reader.dataset.activeTab}"]`);
  if (!page) throw new Error('No active phrasebook page');
  return page;
}

/** Selects a tab through the production content/set-tab transition and waits for its page.
 * Journeys that test the tab bar click or key through it instead. */
export async function openTab(tab: TabKey): Promise<HTMLElement> {
  const reader = await phrasebookPage();
  getScenario().app.ui.transition('content/set-tab', { tab });
  await waitFor(() => expect(reader).toHaveAttribute('data-active-tab', tab));
  return activePage();
}
