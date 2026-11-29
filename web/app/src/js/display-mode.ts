/** True when the app runs from the home screen or as an installed app, not in a browser tab. */
export function isInstalledApp(): boolean {
  const legacy: Navigator & { standalone?: boolean } = navigator;
  return legacy.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

/** iPhone and iPad browsers install only through Share, then Add to Home Screen. */
export function installPlatform(): 'ios' | 'other' {
  const agent = navigator.userAgent;
  // iPadOS reports a Mac user agent; touch support tells them apart.
  return /iPad|iPhone|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1) ? 'ios' : 'other';
}
