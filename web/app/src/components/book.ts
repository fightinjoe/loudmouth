import type { Deck, DeckIllustration } from '../js/library-types';
import { LANG_FLAGS, LANG_NAMES } from '../js/lang';
import { escapeHTML } from '../js/utils';
import { renderStampEmblem } from './stamp-art';

export interface BookOptions {
  deck: Pick<Deck, 'id' | 'name' | 'lang' | 'illustration'>;
  /** Optional count retained for callers; the library card renders title and language only. */
  subtitle?: string;
}

/** The emblem stamp or a saved watercolor cover when ready; otherwise the neutral fallback in CSS. */
function renderThumbnail(illustration?: DeckIllustration): string {
  if (illustration?.state !== 'ready') return '<span class="nav-book-thumbnail" aria-hidden="true"></span>';
  if (illustration.kind === 'stamps') {
    return `<span class="nav-book-thumbnail" data-artwork="stamps" aria-hidden="true">${renderStampEmblem(illustration)}</span>`;
  }
  return `<span class="nav-book-thumbnail" aria-hidden="true"><img class="nav-book-art" src="${escapeHTML(illustration.image.dataUrl)}" alt="" loading="lazy" decoding="async"></span>`;
}

/** One library phrasebook card; its owner handles navigation and artwork errors. */
export function renderBook({ deck }: BookOptions): string {
  return `<button type="button" class="nav-book" data-action="nav/open-deck" data-deck-id="${escapeHTML(deck.id)}">
      <span class="nav-book-meta"><strong>${escapeHTML(deck.name)}</strong><small>${escapeHTML(LANG_FLAGS[deck.lang])} ${escapeHTML(LANG_NAMES[deck.lang])}</small></span>
      ${renderThumbnail(deck.illustration)}
    </button>`;
}

/** Register on the tile owner in capture phase: image errors do not bubble. */
export function handleBookImageError(event: Event): void {
  const image = event.target;
  if (image instanceof HTMLImageElement && image.classList.contains('nav-book-art')) image.dataset.failed = 'true';
}
