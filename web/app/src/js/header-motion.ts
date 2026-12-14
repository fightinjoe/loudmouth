/**
 * Scroll motion shared by the library home screen and the phrasebook page.
 * The lead artwork moves at half the scroll speed, the speech bubble fades out
 * before the slim title bar fades in (so the two titles never overlap), and the
 * collapsed flag switches with hysteresis so it does not flicker.
 */

/** The artwork moves at this fraction of the scroll speed. */
export const HEADER_PARALLAX = 0.5;
/** The header collapses past this scroll offset (px)... */
export const HEADER_COLLAPSE_PX = 150;
/** ...and expands again below this one. */
export const HEADER_EXPAND_PX = 110;
/** The bubble-to-bar crossfade runs over this many px before the tabs pin. */
export const HEADER_FADE_SPAN = 120;

export interface HeaderMotion {
  collapsed: boolean;
  /** Inline `transform` for the artwork layer ('' at rest). */
  artTransform: string;
  /** Inline `opacity` for the speech bubble. */
  bubbleOpacity: string;
  /** Inline `opacity` for the slim title bar. */
  minibarOpacity: string;
}

function opacity(value: number): string {
  const clamped = Math.max(0, Math.min(1, value));
  return clamped <= 0 ? "0" : clamped >= 1 ? "1" : clamped.toFixed(3);
}

/**
 * Motion for scroll offset `y`, where `snapY` is the offset at which the tabs
 * pin under the title bar and `wasCollapsed` is the current collapsed flag.
 */
export function headerMotion(y: number, snapY: number, wasCollapsed: boolean, reducedMotion: boolean): HeaderMotion {
  const top = Math.max(0, y);
  const collapseAt = Math.min(HEADER_COLLAPSE_PX, snapY);
  const expandAt = Math.min(HEADER_EXPAND_PX, Math.max(0, collapseAt - 40));
  const collapsed = wasCollapsed ? top >= expandAt : top > collapseAt;
  const fadeStart = Math.max(0, snapY - HEADER_FADE_SPAN);
  const progress = Math.max(0, Math.min(1, (top - fadeStart) / Math.max(1, snapY - fadeStart)));
  return {
    collapsed,
    artTransform: !reducedMotion && top > 0 ? `translate3d(0, ${(top * HEADER_PARALLAX).toFixed(1)}px, 0)` : "",
    bubbleOpacity: opacity(1 - progress / 0.55),
    minibarOpacity: opacity((progress - 0.5) / 0.5),
  };
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
