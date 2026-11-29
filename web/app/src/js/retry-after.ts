// setTimeout fires at once for longer delays; a longer wait is re-armed when this one ends.
const MAX_TIMER_MS = 2_147_483_647;

/**
 * When the server allows the next attempt (epoch milliseconds), or null when it asked for no wait.
 * Reads `retryAfterSeconds`, which `ApiError` carries from Retry-After or the error body.
 */
export function retryAllowedAt(error: unknown, now = Date.now()): number | null {
  const seconds = error instanceof Error && 'retryAfterSeconds' in error ? error.retryAfterSeconds : undefined;
  return typeof seconds === 'number' && seconds > 0 ? now + seconds * 1000 : null;
}

export function retryHeld(allowedAt: number | null, now = Date.now()): boolean {
  return allowedAt !== null && now < allowedAt;
}

/** Calls `release` when a held retry may run again; returns a function that cancels the call. */
export function onRetryAllowed(allowedAt: number | null, release: () => void): () => void {
  const now = Date.now();
  if (allowedAt === null || now >= allowedAt) return () => {};
  const timer = setTimeout(release, Math.min(allowedAt - now, MAX_TIMER_MS));
  return () => clearTimeout(timer);
}
