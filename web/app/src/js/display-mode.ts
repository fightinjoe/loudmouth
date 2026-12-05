/** True when the app runs from the home screen or as an installed app, not in a browser tab. */
export function isInstalledApp(): boolean {
  const legacy: Navigator & { standalone?: boolean } = navigator;
  return legacy.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}
