import "../styles/app.css";
import { initRouter } from "./router";
import { initializeLibrary } from "./db";
import { isInstalledApp } from "./display-mode";
import { requestPersistentStorage } from "./storage-persistence";

async function start(): Promise<void> {
  const app = document.getElementById("app");
  if (!app) throw new Error("Missing application root");
  app.textContent = "Initializing library…";
  try {
    if (import.meta.env.DEV) {
      // Developer-only test libraries; production and staging builds drop this branch and its module.
      const { applyDevLibraryFromUrl, installDevTools } = await import("./dev-library");
      await applyDevLibraryFromUrl();
      installDevTools();
    }
    await initializeLibrary();
    initRouter();
    // An installed app is granted persistence silently (Safari grants it mainly there), so ask on every launch.
    if (isInstalledApp()) void requestPersistentStorage();
  } catch (error) {
    const message = document.createElement("p");
    message.setAttribute("role", "alert");
    message.textContent = error instanceof Error ? error.message : String(error);
    const reload = document.createElement("button");
    reload.type = "button";
    reload.textContent = "Reload";
    reload.addEventListener("click", () => window.location.reload());
    app.replaceChildren(message, reload);
  }
}

void start();
