// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkForAppUpdate,
  initPwaUpdates,
  isAppUpdateReady,
  reloadForAppUpdate,
  resetPwaUpdateStateForTests,
} from "../js/pwa-update";

function createFakeRegistration({ waiting = null, installing = null } = {}) {
  const listeners = new Map();
  const registration = {
    waiting,
    installing,
    update: vi.fn(async () => {}),
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    emit(type) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
  };
  return registration;
}

function createFakeWorker(initialState = "installing") {
  const listeners = new Map();
  return {
    state: initialState,
    postMessage: vi.fn(),
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((item) => item !== fn));
    },
    setState(next) {
      this.state = next;
      for (const fn of listeners.get("statechange") ?? []) fn();
    },
  };
}

describe("PWA offline caching and update lifecycle", () => {
  let appEl;
  let swListeners;
  let originalServiceWorker;

  beforeEach(() => {
    resetPwaUpdateStateForTests();
    appEl = document.createElement("div");
    appEl.id = "app";
    document.body.appendChild(appEl);
    swListeners = new Map();
    originalServiceWorker = navigator.serviceWorker;
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller: { scriptURL: "/sw.js" },
        getRegistration: vi.fn(async () => undefined),
        addEventListener(type, fn) {
          const list = swListeners.get(type) ?? [];
          list.push(fn);
          swListeners.set(type, list);
        },
        removeEventListener(type, fn) {
          const list = swListeners.get(type) ?? [];
          swListeners.set(type, list.filter((item) => item !== fn));
        },
      },
    });
  });

  afterEach(() => {
    appEl.remove();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: originalServiceWorker,
    });
    resetPwaUpdateStateForTests();
  });

  it("shows the CSS-driven update banner when a waiting service worker finishes installing and reloads on click", async () => {
    const waiting = createFakeWorker("installed");
    const registration = createFakeRegistration({ waiting });
    const reload = vi.fn();

    const dispose = initPwaUpdates(appEl, {
      register: async () => registration,
      reload,
    });
    await vi.waitFor(() => expect(isAppUpdateReady()).toBe(true));
    expect(appEl.dataset.pwaUpdate).toBe("ready");

    // Clicking Reload sends SKIP_WAITING to the waiting worker and reloads once controllerchange fires.
    document.querySelector('#pwa-update-banner [data-pwa-action="reload"]').click();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    for (const fn of swListeners.get("controllerchange") ?? []) fn();
    expect(reload).toHaveBeenCalledTimes(1);

    dispose();
    expect(appEl.dataset.pwaUpdate).toBeUndefined();
  });

  it("dismisses the update banner cleanly when Later is tapped while keeping update ready for Settings", async () => {
    const installing = createFakeWorker("installing");
    const registration = createFakeRegistration({ installing });
    const dispose = initPwaUpdates(appEl, { register: async () => registration });

    await Promise.resolve();
    expect(appEl.dataset.pwaUpdate).toBeUndefined();

    installing.setState("installed");
    expect(appEl.dataset.pwaUpdate).toBe("ready");

    document.querySelector('#pwa-update-banner [data-pwa-action="dismiss"]').click();
    expect(appEl.dataset.pwaUpdate).toBeUndefined();
    expect(isAppUpdateReady()).toBe(true);

    dispose();
  });

  it("reports update-ready or up-to-date on manual checkForAppUpdate", async () => {
    const registration = createFakeRegistration();
    const dispose = initPwaUpdates(appEl, { register: async () => registration });
    await Promise.resolve();

    expect(await checkForAppUpdate()).toBe("up-to-date");
    expect(registration.update).toHaveBeenCalledTimes(1);

    registration.waiting = createFakeWorker("installed");
    expect(await checkForAppUpdate()).toBe("update-ready");
    expect(appEl.dataset.pwaUpdate).toBe("ready");

    await reloadForAppUpdate();
    expect(registration.waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });

    dispose();
  });
});
