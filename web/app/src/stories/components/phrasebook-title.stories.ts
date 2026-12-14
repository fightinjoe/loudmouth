import type { Meta, StoryObj } from '@storybook/html-vite';
import { ARTWORK_COLORS, STAMP_PALETTE_COLORS } from '@catchphrase/card-schema';
import { renderStampTile, type StampColor } from '../../components/stamp-art';
import { STAMP_ARTWORK } from '../support/stamp-artwork';
import { icon } from '../../components/icon';
import { headerIconButton } from '../../components/pane-header';
import { renderPhrasebookBubble, renderPhrasebookTitle } from '../../components/phrasebook-title';
import { renderIllustration } from '../../panes/content-pane-render';
import { escapeHTML } from '../../js/utils';
import { fixtureIllustration, FIXTURE_TITLE, HOSTILE_TEXT, LONG_TITLE } from '../support/fixtures';
import { mountedStory } from '../support/mounted-story';

type Controls = 'stored' | 'none';
type Artwork = 'paper' | 'ready' | 'watercolor';
type Args = { title: string; collapsed: boolean; controls: Controls; artwork?: Artwork; color?: StampColor };

/** The pane-owned controls renderDeckBody passes in: Library left; Settings right for stored phrasebooks. */
function controls(kind: Controls): { leading: string; trailing: string } {
  if (kind === 'none') return { leading: '', trailing: '' };
  return {
    leading: headerIconButton('menu', { action: 'content/menu', label: 'Library' }),
    trailing: `<button type="button" class="icon-button" data-action="content/menu-settings" aria-label="Phrasebook settings">${icon('settings')}</button>`,
  };
}

const THREE_LINE_TITLE = 'Medical Emergencies & Health';

let specimenCount = 0;

/** The fixed titlebar sits over the scrolling lead (artwork, speech bubble, and language pill), whose ancestor class collapses it.
 * Title styles are class-based, so repeated specimens need no #content-pane ancestor. */
function frame(args: Args, caption = ''): string {
  const color = args.color ?? 'forest';
  const idPrefix = `storybook-phrasebook-bubble-${++specimenCount}`;
  const art = args.artwork === 'ready'
    ? `<div class="textbook-pattern textbook-stamps" aria-hidden="true">${renderStampTile({ requestId: `storybook-title-art-${specimenCount}`, color, artwork: STAMP_ARTWORK })}</div>`
    : renderIllustration(args.artwork && args.artwork !== 'paper'
      ? fixtureIllustration(args.artwork, `storybook-title-art-${specimenCount}`) : undefined);
  return `<section class="workbench-specimen">${caption ? `<p class="workbench-caption">${escapeHTML(caption)}</p>` : ''}
    <div data-region="content-body" data-phrasebook-color="${color}" class="${args.collapsed ? 'phrasebook--collapsed' : ''}" style="position:relative;width:100%;max-width:480px;height:412px;overflow:hidden;background:var(--bg-surface)">
      <div class="phrasebook-lead">
        <div class="phrasebook-art" aria-hidden="true">${art}</div>
        ${renderPhrasebookBubble(args.title, idPrefix)}
        <span class="phrasebook-language">Japanese 🇯🇵</span>
      </div>
      ${renderPhrasebookTitle(args.title, { ...controls(args.controls), includeBubble: false })}
    </div></section>`;
}

function mount(html: string): HTMLElement {
  return mountedStory((host) => {
    host.className = 'workbench-gallery';
    host.innerHTML = `${html}<output class="workbench-caption" aria-live="polite">Renderer specimen: click a control to inspect its action payload.</output>`;
    const log = (event: Event): void => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
      if (target) host.querySelector('output')!.textContent = JSON.stringify(target.dataset);
    };
    host.addEventListener('click', log);
    return () => host.removeEventListener('click', log);
  });
}

const meta = {
  title: 'Components/PhrasebookTitle', tags: ['autodocs'],
  args: { title: FIXTURE_TITLE, collapsed: false, controls: 'stored', artwork: 'paper', color: 'forest' },
  argTypes: {
    title: { control: 'text', description: 'Phrasebook name; escaped, up to three lines in the bubble and one in the slim bar.' },
    collapsed: { control: 'boolean', description: 'Ancestor .phrasebook--collapsed on [data-region="content-body"], which the content owner toggles past 150px of landing scroll (and removes below 110px).' },
    controls: { control: 'radio', options: ['stored', 'none'], description: 'Controls supplied by renderDeckBody: Settings for stored phrasebooks, none for language collections.' },
    artwork: { control: 'radio', options: ['paper', 'ready', 'watercolor'], description: 'Header artwork from renderIllustration: the frog paper (missing, pending or failed), the ready stamp lattice, or a watercolor cover saved before stamps.' },
    color: { control: 'select', options: [...STAMP_PALETTE_COLORS, ...ARTWORK_COLORS], description: 'Phrasebook color from STAMP_PALETTE (Expanded 9) or wire ARTWORK_COLORS.' },
  },
  parameters: { docs: { description: { component: 'src/components/phrasebook-title.ts: renderPhrasebookTitle(name, { leading, trailing, includeBubble }) and renderPhrasebookBubble(name) — the fixed slim titlebar and the scrolling speech-bubble title that sits in .phrasebook-lead over the artwork and above the language pill. Styles in src/styles/textbook-content.css; the bubble gradient follows --phrasebook-accent. While the page scrolls, src/panes/phrasebook-scroll.ts sets the bubble and bar opacity and toggles .phrasebook--collapsed with the same math as the library home screen (src/js/header-motion.ts); Interactions/Phrasebook HeaderCollapse exercises it.' } } },
  render: (args: Args) => mount(frame(args)),
} satisfies Meta<Args>;
export default meta;
type Story = StoryObj<Args>;

export const Expanded: Story = {};
export const Collapsed: Story = { args: { collapsed: true } };
export const ThreeLineTitle: Story = {
  args: { title: THREE_LINE_TITLE, artwork: 'ready' },
  parameters: { docs: { description: { story: 'Longer phrasebook title ("Medical Emergencies & Health") fits up to three lines inside the tilted speech bubble without truncation or overlapping the language pill.' } } },
};
export const StampArtwork: Story = {
  args: { artwork: 'ready', color: 'cobalt' },
  parameters: { docs: { description: { story: 'Ready stamp artwork from the committed local fixture behind the expanded title using the Expanded (9) editorial print-ink palette on white with 800-level UI chrome.' } } },
};
export const ExpandedPaletteGallery: Story = {
  parameters: { docs: { description: { story: 'All nine Expanded print-ink stamp palettes (crimson through plum) rendered on white paper with their 800-level speech-bubble and language-pill UI accents.' } } },
  render: () => mount(STAMP_PALETTE_COLORS.map((color) =>
    frame({ title: FIXTURE_TITLE, collapsed: false, controls: 'stored', artwork: 'ready', color }, color)
  ).join('')),
};
export const WatercolorArtwork: Story = { args: { artwork: 'watercolor' } };
export const LongAndHostileTitle: Story = {
  parameters: { docs: { description: { story: 'Long and literal hostile names, expanded and collapsed: escaped, clamped to three lines in the bubble and one in the bar.' } } },
  render: () => mount([
    frame({ title: THREE_LINE_TITLE, collapsed: false, controls: 'stored' }, 'Three-line title · expanded'),
    frame({ title: LONG_TITLE, collapsed: false, controls: 'stored' }, 'Long title · expanded'),
    frame({ title: LONG_TITLE, collapsed: true, controls: 'stored' }, 'Long title · collapsed'),
    frame({ title: HOSTILE_TEXT, collapsed: false, controls: 'stored' }, 'Hostile literal title · expanded'),
    frame({ title: HOSTILE_TEXT, collapsed: true, controls: 'stored' }, 'Hostile literal title · collapsed'),
  ].join('')),
};
