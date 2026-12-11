import type { Meta, StoryObj } from '@storybook/html-vite';
import type { Card, Lang } from '@catchphrase/card-schema';
import type { LibraryEntry, ReadingDisplay } from '../../js/library-types';
import { renderCardRow, renderRuby, type RenderCardRowOptions } from '../../components/card';
import { renderSection } from '../../panes/content-pane-render';
import { escapeHTML } from '../../js/utils';
import { fixtureEntry, textFixtureEntry, FIXTURE_LANGUAGES, FIXTURE_DATE } from '../support/fixtures';
import { bookTab, fixtureBook, sectionOptions } from '../support/tabs';
import { mountedStory } from '../support/mounted-story';

type Context = 'section' | 'exchange' | 'browse';
type Args = { type: Card['type']; language: Lang; readings: ReadingDisplay; starred: boolean; membership: boolean; speaker: 'none' | 'you' | 'partner'; optionSeparator: boolean; context: Context; reorder: boolean };
function mount(body: string, reorder = false): HTMLElement {
  return mountedStory((host) => {
    host.className = 'workbench-gallery';
    host.innerHTML = `<div id="content-pane" style="max-width:480px;min-width:0"${reorder ? ' data-edit-mode' : ''}>${body}</div><output class="workbench-caption" aria-live="polite">Renderer specimen: click a row, its speak button or its star to inspect the action payload; no persistence or playback is performed here.</output>`;
    const log = (event: Event): void => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
      if (target) host.querySelector('output')!.textContent = JSON.stringify(target.dataset);
    };
    host.addEventListener('click', log);
    return () => host.removeEventListener('click', log);
  });
}
/** The production ancestors a card row appears under: a phrasebook section's card stack, an exchange turn, or a language collection. */
function context(html: string, kind: Context, speaker: Args['speaker'] = 'you'): string {
  if (kind === 'section') return `<section class="book-group"><div class="card-stack">${html}</div></section>`;
  if (kind === 'exchange') return `<section class="book-group"><div class="card-stack"><div class="card-turn" data-speaker="${speaker === 'partner' ? 'partner' : 'you'}" role="group">${html}</div></div></section>`;
  return `<div class="deck-view-list textbook-language-list"><div class="card-stack">${html}</div></div>`;
}
function entryFor(args: Args): LibraryEntry {
  const entry = fixtureEntry(args.type, args.language);
  if (entry.membership) entry.membership.starredAt = args.starred ? FIXTURE_DATE : null;
  if (!args.membership) delete entry.membership;
  if (entry.occurrence && args.speaker !== 'none') entry.occurrence.speaker = args.speaker;
  return entry;
}
const meta = { title: 'Components/Card', tags: ['autodocs'], args: { type: 'phrase', language: 'ja', readings: 'reading', starred: false, membership: true, speaker: 'none', optionSeparator: false, context: 'section', reorder: false }, argTypes: {
  type: { control: 'radio', options: ['phrase', 'word', 'chunk'], description: 'Current v4 card family. A Phrase row is a details button; Word and Chunk rows speak.' }, language: { control: 'select', options: FIXTURE_LANGUAGES, description: 'Schema-valid authored specimen language.' }, readings: { control: 'radio', options: ['reading', 'romanization'], description: 'Production ReadingDisplay mode; Japanese romaji falls back to native readings when absent.' }, starred: { control: 'boolean', description: 'Membership star state, not card-global state.' }, membership: { control: 'boolean', description: 'Without membership the renderer omits the star tray.' }, speaker: { control: 'radio', options: ['none', 'you', 'partner'], description: 'Phrase occurrence speaker; irrelevant for Word/Chunk entries. Also aligns the exchange-turn context.' }, optionSeparator: { control: 'boolean', description: 'Explicit alternative separator ("or"), independent of speaker.' }, context: { control: 'radio', options: ['section', 'exchange', 'browse'], description: 'Actual production ancestor classes: a phrasebook section\'s card stack, an exchange turn inside it, or a language collection.' }, reorder: { control: 'boolean', description: 'Static data-edit-mode treatment only (handle shown, tray hidden); real drag ownership is in Phrasebook interactions.' },
}, parameters: { docs: { description: { component: 'src/components/card.ts: renderCardRow and renderRuby. Each row ends with a speak button (content/speak-card); a Phrase row\'s text is a "Phrase details" button, and other rows speak when tapped. The membership star sits in a tray behind the row that a left swipe or keyboard focus reveals. Valid fixture entries keep occurrence, membership and evidence distinct. This render-only catalog logs action payloads without imitating the content controller; star behavior, speech, details and reordering are exercised in composition/interaction stories.' } } }, render: (args: Args) => mount(context(renderCardRow(entryFor(args), args.readings, { optionSeparator: args.optionSeparator }), args.context, args.speaker), args.reorder) } satisfies Meta<Args>;
export default meta;
type Story = StoryObj<Args>;
export const Playground: Story = {};
export const TypesAndMembership: Story = { render: () => {
  const plainWord = fixtureEntry('word');
  if (plainWord.card.type === 'word') delete plainWord.card.definition;
  const starred = fixtureEntry(); starred.membership!.starredAt = FIXTURE_DATE;
  const noMembership = fixtureEntry(); delete noMembership.membership;
  const cases: [string, LibraryEntry, RenderCardRowOptions?][] = [
    ['Phrase / unstarred', fixtureEntry()], ['Word / definition', fixtureEntry('word')], ['Word / no definition', plainWord], ['Chunk / preserved source', fixtureEntry('chunk')], ['Starred membership', starred], ['No membership / language saved card', noMembership],
  ];
  return mount(cases.map(([label, entry, options]) => `<h2 class="workbench-caption">${escapeHTML(label)}</h2>${context(renderCardRow(entry, 'reading', options), 'section')}`).join(''));
} };
export const StarTrayRevealed: Story = {
  render: () => {
    const starred = fixtureEntry(); starred.membership!.starredAt = FIXTURE_DATE;
    return mount(`<p class="workbench-caption">Unstarred and starred rows with their tray revealed (the left-swipe state, card-row-wrapper--swiped)</p>${context(`${renderCardRow(fixtureEntry())}${renderCardRow(starred)}`, 'section')}<p class="workbench-caption">Tab to a star: keyboard focus reveals its tray the same way</p>${context(renderCardRow(fixtureEntry('word')), 'section')}`);
  },
  parameters: { docs: { description: { story: 'The gesture owner adds card-row-wrapper--swiped after a left swipe; this specimen applies that class to show the revealed tray. Keyboard focus on a star reveals it through :focus-visible.' } } },
  play: async ({ canvasElement }) => {
    canvasElement.querySelectorAll('.card-row-wrapper').forEach((row, index) => { if (index < 2) row.classList.add('card-row-wrapper--swiped'); });
  },
};
export const SpeakersAndExplicitAlternatives: Story = { render: () => {
  const you = fixtureEntry(); you.occurrence!.speaker = 'you';
  const partner = fixtureEntry(); partner.occurrence!.speaker = 'partner';
  return mount(`<p class="workbench-caption">Exchange turns: You with an explicit same-speaker alternative, then Partner</p>${context(`${renderCardRow(you, 'reading', { conversation: true })}${renderCardRow(you, 'reading', { conversation: true, optionSeparator: true })}`, 'exchange', 'you')}${context(renderCardRow(partner, 'reading', { conversation: true }), 'exchange', 'partner')}<p class="workbench-caption">Conversation lines</p>${context(`${renderCardRow(you, 'reading', { conversation: true })}${renderCardRow(partner, 'reading', { conversation: true })}`, 'section')}<p class="workbench-caption">Separator without speaker</p>${context(`${renderCardRow(fixtureEntry())}${renderCardRow(fixtureEntry(), 'reading', { conversation: false, optionSeparator: true })}`, 'section')}`);
} };
export const FiveLanguagesAndReadings: Story = { render: () => {
  const missing = fixtureEntry(); delete missing.card.romanization;
  return mount(`${FIXTURE_LANGUAGES.map((lang) => `<h2 class="workbench-caption">${lang} · native / romanization</h2>${context(`${renderCardRow(fixtureEntry('phrase', lang), 'reading')}${renderCardRow(fixtureEntry('phrase', lang), 'romanization')}`, 'section')}`).join('')}<h2 class="workbench-caption">Japanese missing romanization falls back to ruby</h2>${context(renderCardRow(missing, 'romanization'), 'section')}<section><h2 class="workbench-caption">renderRuby: missing tokens and escaped base/annotation</h2><p class="text-entry">${renderRuby(undefined) || '(No reading tokens)'} · ${renderRuby([['<literal>', '& reading'], [' plain', null]])}</p></section>`);
} };
export const SectionAndBrowseAncestors: Story = { render: () => {
  const book = fixtureBook({ starred: true });
  const options = sectionOptions(book);
  const words = bookTab(book, 'words').sections[0]!;
  const exchange = bookTab(book, 'exchanges').sections[0]!;
  const starred = bookTab(book, 'starred').sections.at(-1)!;
  return mount(`<p class="workbench-caption">Actual renderSection: a word family</p>${renderSection(words, 'words', options)}<p class="workbench-caption">Actual renderSection: an exchange, turn by turn</p>${renderSection(exchange, 'exchanges', options)}<p class="workbench-caption">Actual renderSection: Starred items with context and In context</p>${renderSection(starred, 'starred', options)}<p class="workbench-caption">Actual renderSection (readOnly): language Starred cards without membership</p>${renderSection(words, 'words', { ...options, readOnly: true })}`);
} };
export const ReadingWarning: Story = { render: () => {
  const base = fixtureEntry('phrase', 'zh');
  const { romanization: _unused, ...plain } = base.card as LibraryEntry['card'] & { romanization?: string };
  const card = { ...plain, text: '很高兴见到你。', translation: 'Glad to see you.', reading: [['很高', 'hěn'], ['兴', 'xìng'], ['见', 'jiàn'], ['到', 'dào'], ['你', 'nǐ'], ['。', null]] } as LibraryEntry['card'];
  const entry: LibraryEntry = { ...base, card };
  return mount(`<p class="workbench-caption">A Chinese reading that drops a syllable (高 has none): the card is kept, the token is marked and a note is shown</p>${context(renderCardRow(entry, 'reading'), 'section')}<p class="workbench-caption">Readings off screen: no marker</p>${context(renderCardRow(entry, 'romanization'), 'section')}`);
}, parameters: { docs: { description: { story: 'readingSyllableMismatches from the card schema finds a token whose pinyin cannot give one syllable per Han character. /phrasebook keeps such a card with a reading-mismatch flag.' } } } };
export const ReorderContext: Story = { args: { reorder: true, speaker: 'you' } };
export const LongAndHostileText: Story = { render: () => mount(`<h2 class="workbench-caption">Long text</h2>${context(renderCardRow(textFixtureEntry('long')), 'section')}<h2 class="workbench-caption">Hostile literal text</h2>${context(renderCardRow(textFixtureEntry('hostile')), 'section')}`) };
