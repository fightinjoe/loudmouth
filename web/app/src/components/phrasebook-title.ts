import { escapeHTML } from "../js/utils";
import { renderSpeechBubble } from "./speech-bubble";

export interface PhrasebookTitleOptions {
  /** Library and settings controls; supplied by the pane so actions stay pane-owned. */
  leading: string;
  trailing: string;
  /** Include the speech bubble inside the fixed titlebar; pass false when the pane scrolls it in .phrasebook-lead. */
  includeBubble?: boolean;
  /** Optional SVG id prefix when rendering multiple bubbles in one document (e.g. Storybook specimens). */
  bubbleIdPrefix?: string;
}

/** Floating tilted speech-bubble title; placed inside .phrasebook-lead so it scrolls 1:1 into the fixed header. */
export function renderPhrasebookBubble(name: string, idPrefix = "phrasebook-bubble"): string {
  const title = escapeHTML(name);
  const bubble = renderSpeechBubble({
    className: "phrasebook-bubble",
    idPrefix,
    topStopClass: "phrasebook-bubble-top",
    bottomStopClass: "phrasebook-bubble-bottom",
  });
  return `<div class="phrasebook-bubble-wrap">${bubble}<h1 class="phrasebook-title">${title}</h1></div>`;
}

/**
 * Fixed title layer: the slim header bar and navigation controls. The scrolling
 * speech bubble disappears into this bar as the reader scrolls down.
 */
export function renderPhrasebookTitle(
  name: string,
  { leading, trailing, includeBubble = true, bubbleIdPrefix }: PhrasebookTitleOptions,
): string {
  const title = escapeHTML(name);
  return `<header class="phrasebook-titlebar" data-region="book-header">
    <div class="phrasebook-minibar" aria-hidden="true"><span>${title}</span></div>
    ${includeBubble ? renderPhrasebookBubble(name, bubbleIdPrefix) : ""}
    <div class="phrasebook-controls">${leading}<div class="phrasebook-tools">${trailing}</div></div>
  </header>`;
}
