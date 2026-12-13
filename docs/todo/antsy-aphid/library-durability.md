---
kind: record
status: current
summary: "Reduce the risk of browsers evicting the IndexedDB library: persistent storage, no install message and no library export before launch."
verified: 2026-12-10
---

# Protect the browser library from eviction

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** reduce the chance that a learner loses their library to browser storage eviction: request persistent storage, encourage installing the PWA to the home screen, and decide whether to remind learners to export a backup. Accounts and sync stay out of scope unless the [brief](../../brief.md#open-decisions) decision on durability changes.
- **Why:** owner accepted the suggestion, 2026-11-12. The library lives only in the browser's IndexedDB, with no accounts or sync ([brief](../../brief.md#platform-and-architecture)). [Library storage and lifecycle](../../library-lifecycle.md#namespace-isolation-and-backup) defines a JSON backup, but no screen exports or restores a whole library. WebKit's published policy can delete script-written storage for sites not used for seven days unless they are installed to the home screen (not yet verified for this app).
- **No data guarantees in the alpha (owner, 2026-12-10):** Antsy Aphid makes no guarantee that testers' phrasebooks stay available and has no compatibility freeze (it was planned from 2026-11-30). The eviction check on iOS Safari, the stated durability guarantees and the compatibility freeze moved to the beta: [library data guarantees](../busy-beetle/library-guarantees.md). The [library compatibility test](../../web/library-test-data.md#library-compatibility-test) stays in `npm test` without a fixture; the 2026-12-13 fixture was removed the same day.
- **Done when:** the app requests persistent storage and handles a refusal, and the chosen install and backup prompts ship (both done 2026-11-29).

## Decisions and state

- **No install message** (owner decision, 2026-12-05): the navigation pane no longer shows the "Add HatchPhrase to your home screen" message that the 2026-11-27 decision added for browser tabs; it was removed with the empty home screen redesign ([design](../../design.md#navigation-pane)). The app does not prompt learners to install it.
- **No library export for launch** (owner decision, 2026-11-27): no backup or restore screen and no backup reminder ship before launch. `restoreAllData` and `importCards` in `web/app/src/js/db.ts` have no screen that calls them; the only export is one phrasebook's JSON in the action pane. Removing JSON export and import altogether is [planned](../busy-beetle/remove-json-export-import.md) (owner decision, 2026-12-06).
- **Persistent storage:** requested after a phrasebook is saved and at every launch of the installed app; a refusal leaves storage best-effort ([architecture](../../web/architecture.md#service-boundary-and-local-library)). Built 2026-11-27, not yet released.
- **To check on a device:** an iPhone home-screen app keeps its own storage, separate from Safari's, so phrasebooks made in Safari would not appear in the installed app and, without an export, could not be moved there (not yet verified). The eviction check on iOS Safari should confirm it.
