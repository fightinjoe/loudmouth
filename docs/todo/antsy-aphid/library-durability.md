---
kind: record
status: current
summary: "Reduce the risk of browsers evicting the IndexedDB library: persistent storage and a home-screen install message; no library export before launch."
verified: 2026-11-29
---

# Protect the browser library from eviction

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** reduce the chance that a learner loses their library to browser storage eviction: request persistent storage, encourage installing the PWA to the home screen, and decide whether to remind learners to export a backup. Accounts and sync stay out of scope unless the [brief](../../brief.md#open-decisions) decision on durability changes.
- **Why:** owner accepted the suggestion, 2026-11-12. The library lives only in the browser's IndexedDB, with no accounts or sync ([brief](../../brief.md#platform-and-architecture)). The [card schema](../../card-schema.md#namespace-isolation-and-backup) defines a JSON backup, but no screen exports or restores a whole library. WebKit's published policy can delete script-written storage for sites not used for seven days unless they are installed to the home screen (not yet verified for this app).
- **Done when:** the app requests persistent storage and handles a refusal, the chosen install and backup prompts ship, eviction behavior on iOS Safari is checked on a device, and the [card schema](../../card-schema.md) states the durability guarantees.

## Decisions and state

- **Install message** (owner decision, 2026-11-27): whenever the app runs in a browser tab rather than from the home screen, the navigation pane shows a message encouraging installation that says it helps keep the library ([design](../../design.md#navigation-pane)). Built 2026-11-27, not yet released.
- **No library export for launch** (owner decision, 2026-11-27): no backup or restore screen and no backup reminder ship before launch. `restoreAllData` and `importCards` in `web/app/src/js/db.ts` have no screen that calls them; the only export is one phrasebook's JSON in the action pane.
- **Persistent storage:** requested after a phrasebook is saved and at every launch of the installed app; a refusal changes nothing beyond the install message ([architecture](../../web/architecture.md#service-boundary-and-local-library)). Built 2026-11-27, not yet released.
- **To check on a device:** an iPhone home-screen app keeps its own storage, separate from Safari's, so phrasebooks made in Safari would not appear in the installed app and, without an export, could not be moved there (not yet verified). The eviction check on iOS Safari should confirm it.
