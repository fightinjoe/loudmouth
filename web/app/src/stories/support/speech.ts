import type { Lang } from '@catchphrase/card-schema';
export { ttsText } from 'storybook:actual/tts';

export interface SpeechEvent {
  kind: 'speak' | 'cancel';
  text?: string;
  lang?: Lang;
}
export const speechEvents: SpeechEvent[] = [];
export const ttsAvailable = true;

function record(event: SpeechEvent): void {
  speechEvents.push(event);
  window.dispatchEvent(new CustomEvent('workbench:speech', { detail: event }));
}
export function speakAll(texts: readonly string[], lang: Lang): void {
  cancel();
  for (const text of texts) record({ kind: 'speak', text, lang });
}
export function speak(text: string, lang: Lang): void {
  speakAll([text], lang);
}
export function cancel(): void {
  record({ kind: 'cancel' });
}
export function resetSpeech(): void {
  speechEvents.length = 0;
}
