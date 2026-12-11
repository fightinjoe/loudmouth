export type UpdateCheckResult = "update-ready" | "up-to-date" | "offline" | "unsupported";

const MIN_AUTO_CHECK_INTERVAL_MS = 30_000;

let activeRegistration: ServiceWorkerRegistration | null = null;
let updateReady = false;
let reloadOnControllerChange = false;
let lastCheckAt = 0;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function markUpdateReady(): void {
  if (updateReady) return;
  updateReady = true;
  notifyListeners();
}

function watchInstallingWorker(worker: ServiceWorker | null): void {
  if (!worker) return;
  const checkInstalled = (): void => {
    if (worker.state === "installed" && navigator.serviceWorker?.controller) {
      markUpdateReady();
    }
  };
  worker.addEventListener("statechange", checkInstalled);
  checkInstalled();
}

function attachRegistration(registration: ServiceWorkerRegistration): void {
  activeRegistration = registration;
  if (registration.waiting && navigator.serviceWorker?.controller) {
    markUpdateReady();
  }
  watchInstallingWorker(registration.installing);
  registration.addEventListener("updatefound", () => {
    watchInstallingWorker(registration.installing);
  });
}

/** Whether a new service worker build is downloaded and waiting to activate. */
export function isAppUpdateReady(): boolean {
  return updateReady;
}

/** Activates the waiting service worker and reloads into the new build. */
export async function reloadForAppUpdate(): Promise<void> {
  const waiting = activeRegistration?.waiting;
  if (waiting) {
    reloadOnControllerChange = true;
    waiting.postMessage({ type: "SKIP_WAITING" });
    return;
  }
  window.location.reload();
}

/** Asks the browser to check the server for a newer service worker right now. */
export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (updateReady) return "update-ready";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  if (!activeRegistration) {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return "unsupported";
    const existing = await navigator.serviceWorker.getRegistration();
    if (!existing) return "unsupported";
    attachRegistration(existing);
  }
  const registration = activeRegistration;
  if (!registration) return "unsupported";
  lastCheckAt = Date.now();
  try {
    await registration.update();
  } catch {
    return typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "up-to-date";
  }
  if (registration.waiting) {
    markUpdateReady();
    return "update-ready";
  }
  const installing = registration.installing;
  if (installing) {
    await new Promise<void>((resolve) => {
      const onState = (): void => {
        if (installing.state === "installed" || installing.state === "redundant") {
          installing.removeEventListener("statechange", onState);
          resolve();
        }
      };
      installing.addEventListener("statechange", onState);
    });
    if (registration.waiting) {
      markUpdateReady();
      return "update-ready";
    }
  }
  return updateReady ? "update-ready" : "up-to-date";
}

function maybeAutoCheck(): void {
  if (updateReady || !activeRegistration) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  if (Date.now() - lastCheckAt < MIN_AUTO_CHECK_INTERVAL_MS) return;
  lastCheckAt = Date.now();
  void activeRegistration.update().catch(() => {});
}

export interface PwaUpdateDeps {
  /** Override service worker registration (used by tests; production registers `/sw.js`). */
  register?: () => Promise<ServiceWorkerRegistration | undefined>;
  /** Override page reload when the new service worker takes control (used by tests). */
  reload?: () => void;
}

/**
 * Registers the PWA service worker immediately (never waiting for `window.load`) and mounts a
 * CSS-driven update banner inside `appEl` when a newer server build is downloaded and waiting.
 */
export function initPwaUpdates(appEl: HTMLElement, deps: PwaUpdateDeps = {}): () => void {
  const host = appEl.ownerDocument.body ?? appEl;
  const existing = host.querySelector<HTMLElement>("#pwa-update-banner");
  const banner = existing ?? document.createElement("div");
  if (!existing) {
    banner.id = "pwa-update-banner";
    banner.className = "pwa-update-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    banner.innerHTML = `
      <span class="pwa-update-copy">Update ready</span>
      <button type="button" class="pwa-update-reload" data-pwa-action="reload">Reload</button>
      <button type="button" class="pwa-update-dismiss" data-pwa-action="dismiss" aria-label="Dismiss update notice">Later</button>
    `;
    host.appendChild(banner);
  }

  let dismissed = false;
  const syncBanner = (): void => {
    if (updateReady && !dismissed) {
      appEl.dataset.pwaUpdate = "ready";
      banner.dataset.pwaUpdate = "ready";
    } else {
      delete appEl.dataset.pwaUpdate;
      delete banner.dataset.pwaUpdate;
    }
  };
  listeners.add(syncBanner);
  syncBanner();

  const onBannerClick = (event: Event): void => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-pwa-action]") : null;
    if (!button) return;
    if (button.dataset.pwaAction === "reload") {
      if (button instanceof HTMLButtonElement) button.disabled = true;
      void reloadForAppUpdate();
    } else if (button.dataset.pwaAction === "dismiss") {
      dismissed = true;
      syncBanner();
    }
  };
  banner.addEventListener("click", onBannerClick);

  const onVisibility = (): void => {
    if (document.visibilityState === "visible") maybeAutoCheck();
  };
  const onOnline = (): void => {
    maybeAutoCheck();
  };
  const onControllerChange = (): void => {
    if (!reloadOnControllerChange) return;
    reloadOnControllerChange = false;
    (deps.reload ?? (() => window.location.reload()))();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  const swContainer = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
  swContainer?.addEventListener("controllerchange", onControllerChange);

  const register = deps.register ?? (import.meta.env.PROD && swContainer
    ? () => swContainer.register("/sw.js", { scope: "/" })
    : null);
  if (register) {
    void register().then((registration) => {
      if (registration) attachRegistration(registration);
    }).catch(() => {});
  }

  return () => {
    listeners.delete(syncBanner);
    banner.removeEventListener("click", onBannerClick);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    swContainer?.removeEventListener("controllerchange", onControllerChange);
    delete appEl.dataset.pwaUpdate;
    delete banner.dataset.pwaUpdate;
    if (!existing && banner.parentElement === host) banner.remove();
  };
}

/** Resets module-level state between unit tests. */
export function resetPwaUpdateStateForTests(): void {
  activeRegistration = null;
  updateReady = false;
  reloadOnControllerChange = false;
  lastCheckAt = 0;
  listeners.clear();
}
