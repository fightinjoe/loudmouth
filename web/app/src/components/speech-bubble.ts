/** Floating tilted speech-bubble outline from Figma (1343:16317 / home-bubble.svg). */
export const SPEECH_BUBBLE_PATH =
  "M387.389 126.838C387.389 147.888 371.073 165.337 350.07 166.748L136.227 182.125C131.299 188.662 117.526 211.199 141.491 233.611C100.783 229.556 87.3664 193.639 84.8538 185.575L58.0697 187.375C34.9754 188.926 15.3892 170.611 15.389 147.465L10.0938 69.6062C8.59845 47.6202 25.1672 28.5661 47.1479 26.9939L339.22 6.10367C361.361 4.52007 380.556 21.2674 381.99 43.4183L387.389 126.838Z";

export interface SpeechBubbleOptions {
  className: string;
  idPrefix: string;
  topStopColor?: string;
  bottomStopColor?: string;
  topStopClass?: string;
  bottomStopClass?: string;
}

/** Shared inlined speech-bubble SVG used by both the landing home screen and phrasebook headers. */
export function renderSpeechBubble({
  className,
  idPrefix,
  topStopColor,
  bottomStopColor,
  topStopClass,
  bottomStopClass,
}: SpeechBubbleOptions): string {
  const topStop = `<stop${topStopClass ? ` class="${topStopClass}"` : ""}${topStopColor ? ` stop-color="${topStopColor}"` : ""}/>`;
  const bottomStop = `<stop offset="1"${bottomStopClass ? ` class="${bottomStopClass}"` : ""}${bottomStopColor ? ` stop-color="${bottomStopColor}"` : ""}/>`;
  return `<svg class="${className}" preserveAspectRatio="none" overflow="visible" viewBox="0 0 397.389 247.611" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <filter id="${idPrefix}-shadow" x="0" y="0" width="397.389" height="247.611" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
        <feFlood flood-opacity="0" result="BackgroundImageFix"/>
        <feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/>
        <feOffset dy="4"/>
        <feGaussianBlur stdDeviation="5"/>
        <feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0"/>
        <feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow_${idPrefix}"/>
        <feBlend mode="normal" in="SourceGraphic" in2="effect1_dropShadow_${idPrefix}" result="shape"/>
      </filter>
      <linearGradient id="${idPrefix}-fill" x1="197.389" y1="3.2306" x2="197.389" y2="233.611" gradientUnits="userSpaceOnUse">
        ${topStop}
        ${bottomStop}
      </linearGradient>
      <path id="${idPrefix}-shape" d="${SPEECH_BUBBLE_PATH}"/>
      <clipPath id="${idPrefix}-clip"><use href="#${idPrefix}-shape"/></clipPath>
    </defs>
    <g filter="url(#${idPrefix}-shadow)">
      <use href="#${idPrefix}-shape" fill="url(#${idPrefix}-fill)"/>
      <path d="${SPEECH_BUBBLE_PATH}" stroke-width="8" stroke="white" clip-path="url(#${idPrefix}-clip)"/>
    </g>
  </svg>`;
}
