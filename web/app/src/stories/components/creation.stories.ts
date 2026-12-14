import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, userEvent, waitFor } from 'storybook/test';
import Dexie from 'dexie';
import type { Lang } from '@catchphrase/card-schema';
import { db } from '../../js/db';
import { ABILITY_QUESTION } from '../../js/ability';
import { setLastAbility, setLastCreationLanguage, setLastReadingDisplay } from '../../js/preferences';
import { appStory, getScenario, logScenarioEvent, onScenarioCleanup, trackScenarioWork, type ScenarioOptions } from '../support/scenario';
import { contextResponse, FIXTURE_LANGUAGES } from '../support/fixtures';
import { requests, setOutcome, setResponseFactory } from '../support/transport';

export type CreationArgs = { lang?: Lang; seed?: string };
const seed = 'Ordering at a café';
const description = 'Source: src/components/creation-panel.ts — openCreationPanel, mounted through the real action owner. Screens are reached with public actions and DOM controls; no private creation state or copied templates. One white backdrop moves behind the current area of focus: the situation, then the status, then each question. API fixtures pass the unchanged client validators, and committing keeps the real 1000 ms minimum. Reset scenario opens a fresh controller; Resolve/Fail settle pending transport. Whitespace topic submission is a no-op.';

const meta = {
  title: 'Components/Creation',
  tags: ['autodocs'],
  excludeStories: /^creation/,
  parameters: { layout: 'fullscreen', docs: { description: { component: description }, story: { inline: false } } },
  argTypes: {
    lang: { control: 'select', options: [undefined, ...FIXTURE_LANGUAGES], description: 'Optional initial content language. Unset uses the remembered language, else the real saved-library lookup.' },
    seed: { control: 'text', description: 'Initial situation text; editing or changing language uses the production invalidation rules.' },
  },
} satisfies Meta<CreationArgs>;
export default meta;
type Story = StoryObj<CreationArgs>;

/** Shared by the creation catalog and executable journeys; not a CSF story. */
export function creationScenario(options: ScenarioOptions = {}, initial: CreationArgs = { lang: 'ja', seed }) {
  let params = initial;
  const scenario = appStory({
    library: 'empty',
    ...options,
    mount(root, data, app) {
      const dispose = options.mount?.(root, data, app);
      app.ui.transition('action/open', { kind: 'creation', payload: params });
      return dispose;
    },
  });
  return {
    ...scenario,
    render(args: CreationArgs = {}) {
      params = { ...initial, ...Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined)) };
      return scenario.render();
    },
  };
}

/** Queries are scoped to the current sandbox root, including the action layer. */
export async function creationElement<T extends HTMLElement = HTMLElement>(selector: string): Promise<T> {
  let element: T | null = null;
  await waitFor(() => {
    element = getScenario().root.querySelector<T>(selector);
    expect(element).not.toBeNull();
  }, { timeout: 8000 });
  return element!;
}

export async function creationClick(action: string): Promise<void> {
  await userEvent.click(await creationElement(`[data-action="creation/${action}"]`));
}

export async function creationAnswer(value?: string): Promise<void> {
  const selector = '[data-action="creation/answer"]' + (value === undefined ? '' : `[value="${CSS.escape(value)}"]`);
  await userEvent.click(await creationElement(selector));
  await creationClick('next-question');
}

export async function creationSubmitTopic(topic?: string): Promise<void> {
  const input = await creationElement<HTMLTextAreaElement>('.creation-input-field');
  if (topic !== undefined) {
    await userEvent.clear(input);
    await userEvent.type(input, topic);
  }
  await creationClick('submit-topic');
}

/** Advances only through rendered controls, respecting optional remembered ability. */
export async function creationReachChecklist(): Promise<void> {
  await creationSubmitTopic();
  await creationElement('[data-action="creation/answer"]');
  for (let question = 0; question < 8; question += 1) {
    if (getScenario().root.querySelector('.creation-checklist')) return;
    const label = getScenario().root.querySelector('.creation-question-label')?.textContent;
    await creationAnswer(label === ABILITY_QUESTION ? 'Basic' : undefined);
    await creationElement('.creation-question, .creation-checklist');
  }
  await creationElement('.creation-checklist');
}

export async function creationCommit(doubleClick = false): Promise<string> {
  const previous = new Set((await db.decks.toArray()).map((deck) => deck.id));
  const submit = await creationElement('[data-action="creation/submit-context"]');
  if (doubleClick) await userEvent.dblClick(submit);
  else await userEvent.click(submit);
  let id = '';
  await waitFor(async () => {
    const added = (await db.decks.toArray()).filter((deck) => !previous.has(deck.id));
    expect(added).toHaveLength(1);
    id = added[0]!.id;
    expect(getScenario().app.ui.get('content').deckId).toBe(id);
  }, { timeout: 8000 });
  await creationElement('#content-pane [data-region="textbook-reader"]');
  logScenarioEvent('Creation committed', id);
  return id;
}

const docs = (text: string) => ({ docs: { description: { story: text } } });

export const FirstLanguage: Story = {
  ...creationScenario({}, {}),
  parameters: docs('First run: no remembered language and an empty library. The dropdown opens expanded with no language selected and hides the underlying situation and suggestions; choosing a language closes it and is remembered. No request starts on selection.'),
  play: async () => {
    await creationElement('.creation-panel-inner[data-language-open="true"]');
    const options = [...getScenario().root.querySelectorAll('[data-action="creation/language"]')];
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((option) => option.getAttribute('aria-pressed') === 'false')).toBe(true);
  },
};

let releaseLibrary: (() => void) | undefined;
export const Initializing: Story = {
  ...creationScenario({
    setup: async () => {
      let entered!: () => void;
      const started = new Promise<void>((resolve) => { entered = resolve; });
      const gate = new Promise<void>((resolve) => { releaseLibrary = resolve; });
      onScenarioCleanup(() => { releaseLibrary?.(); releaseLibrary = undefined; });
      trackScenarioWork(db.transaction('rw', db.decks, async () => {
        await db.decks.count();
        entered();
        await Dexie.waitFor(gate, 2_147_483_647);
      }));
      await started;
    },
    mount: (root) => {
      const button = document.createElement('button');
      button.textContent = 'Release library read';
      button.addEventListener('click', () => { releaseLibrary?.(); button.remove(); });
      root.parentElement?.querySelector('.workbench-actions')?.append(button);
      return () => { releaseLibrary?.(); button.remove(); };
    },
  }, {}),
  parameters: docs('The real initializing screen, held by a genuine sandbox Dexie transaction—not a private state override. Use Release library read in the workbench tools to continue. Owner cleanup releases the transaction.'),
  play: async () => { await creationElement('.creation-status'); },
};

export const ReturningTopic: Story = {
  ...creationScenario({ library: 'single', setup: () => { setLastCreationLanguage('ja'); setLastAbility('ja', 'basics'); } }, {}),
  parameters: docs('Remembered Japanese and Basic start at the situation with Suggestions. Initial situation and language are semantic Controls; changing either remounts only this sandbox scene.'),
  play: async () => { await creationElement('.creation-input-field'); },
};

export const LanguageEdit: Story = {
  ...creationScenario(),
  parameters: docs('The language dropdown grows out of the header pill. Choosing a language closes it, keeps the situation and invalidates previous context; an outside tap or Escape closes it unchanged.'),
  play: async () => { await creationClick('toggle-language'); },
};

export const Suggestion: Story = {
  ...creationScenario({ outcomes: { '/context': 'pending' } }, { lang: 'ja' }),
  parameters: docs('Choosing a suggestion enters it as the situation and submits it.'),
  play: async () => {
    await userEvent.click(await creationElement('[data-action="creation/suggestion"]'));
    await creationElement('.creation-generating');
  },
};

export const ContextWait: Story = {
  ...creationScenario({ outcomes: { '/context': 'pending' } }),
  parameters: docs('Pending context request. Resolve/Fail uses the real HTTP and validation path; Back aborts it and returns to the editable situation.'),
  play: async () => { await creationSubmitTopic(); await creationElement('.creation-generating'); },
};

export const ContextError: Story = {
  ...creationScenario({ outcomes: { '/context': 'error' } }),
  parameters: docs('HTTP context failure. Retry returns to the retained topic; submitting it performs a fresh context request.'),
  play: async () => { await creationSubmitTopic(); expect(await creationElement('.creation-panel [role="alert"]')).toBeVisible(); setOutcome('/context', 'success'); },
};

export const AbilityQuestion: Story = {
  ...creationScenario(),
  parameters: docs('Client-owned None/Basic/Conversational question; ability is not remembered until successful atomic persistence.'),
  play: async () => { await creationSubmitTopic(); await creationElement('[data-action="creation/answer"]'); },
};

export const GeneratedQuestions: Story = {
  ...creationScenario({ setup: () => { setLastAbility('ja', 'basics'); setLastReadingDisplay('ja', 'reading'); } }),
  parameters: docs('Remembered ability omits the client-owned question. Company and Setting come from a valid context response.'),
  play: async () => { await creationSubmitTopic(); await creationElement('.creation-other-input'); },
};

export const OtherAnswer: Story = {
  ...creationScenario({ setup: () => { setLastAbility('ja', 'basics'); setLastReadingDisplay('ja', 'reading'); } }),
  parameters: docs('Other is a real radio/input choice. Typing stores a trimmed answer; Enter advances only when nonblank.'),
  play: async () => {
    await creationSubmitTopic();
    await userEvent.type(await creationElement('.creation-other-input'), '  Colleagues after work  ');
  },
};

export const ChecklistPending: Story = {
  ...creationScenario({ outcomes: { '/phrasebook': 'pending' } }),
  parameters: docs('The topics checklist stays editable while speculative generation is pending. Toggle choices without another request; Create waits for Resolve plus the real minimum delay.'),
  play: async () => { await creationReachChecklist(); },
};

export const TopicsWait: Story = {
  ...creationScenario({ outcomes: { '/topics': 'pending' }, setup: () => { setLastAbility('ja', 'basics'); setLastReadingDisplay('ja', 'reading'); } }),
  parameters: docs('Pending post-context topic selection after the last clarifying question. Resolve/Fail uses the real HTTP and validation path; Back aborts /topics and returns to the last question.'),
  play: async () => {
    await creationSubmitTopic();
    await creationAnswer();
    await creationAnswer();
    expect(await creationElement('.creation-status-copy')).toHaveTextContent('Choosing topics…');
  },
};

export const TopicsError: Story = {
  ...creationScenario({ outcomes: { '/topics': 'error' }, setup: () => { setLastAbility('ja', 'basics'); setLastReadingDisplay('ja', 'reading'); } }),
  parameters: docs('HTTP /topics failure after the last question. Try again retries /topics with the preserved answers; Back returns to the last question.'),
  play: async () => {
    await creationSubmitTopic();
    await creationAnswer();
    await creationAnswer();
    expect(await creationElement('.creation-panel [role="alert"]')).toBeVisible();
    setOutcome('/topics', 'success');
  },
};

export const ChecklistReady: Story = {
  ...creationScenario(),
  parameters: docs('Speculative response is ready but nothing is saved until Create. All generated topics are requested once; only selected topics are committed.'),
  play: async () => {
    await creationReachChecklist();
    await waitFor(() => expect(requests.find((request) => request.endpoint === '/phrasebook')?.status).toBe('success'));
    expect(await db.decks.count()).toBe(0);
  },
};

export const GenerationWait: Story = {
  ...creationScenario({ outcomes: { '/phrasebook': 'pending' } }),
  parameters: docs('Create enters the generation wait; Back or dismissal cancels it. Resolve does not bypass the real 1000 ms minimum or atomic commit.'),
  play: async () => { await creationReachChecklist(); await creationClick('submit-context'); await creationElement('.creation-generating'); },
};

export const GenerationErrorAndRetry: Story = {
  ...creationScenario({ outcomes: { '/phrasebook': 'error' } }),
  parameters: docs('Background generation failure is deferred until Create. Try again starts fresh generation and restores the retained checklist choices; the next fixture response succeeds.'),
  play: async () => {
    await creationReachChecklist();
    await waitFor(() => expect(requests.find((request) => request.endpoint === '/phrasebook')?.status).toBe('error'));
    await creationClick('submit-context');
    expect(await creationElement('.creation-panel [role="alert"]')).toBeVisible();
    setOutcome('/phrasebook', 'success');
  },
};

export const ZeroQuestionResponseRejected: Story = {
  ...creationScenario({ setup: () => {
    setLastAbility('ja', 'basics');
    setResponseFactory('/context', () => ({ ...contextResponse(), questions: [] }));
  } }),
  parameters: docs('Contract limitation: validateContextResult requires 1–5 questions. The controller-only zero-question route cannot be reached by a valid real response, so this specimen exposes validator rejection instead of bypassing validation. Existing zero-question Retry returns to the topic.'),
  play: async () => { await creationSubmitTopic(); expect(await creationElement('.creation-panel [role="alert"]')).toBeVisible(); },
};
