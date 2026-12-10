---
kind: record
status: current
summary: "Reduce the risk of browsers evicting the IndexedDB library: persistent storage, no install message and no library export before launch."
verified: 2026-12-05
---

# Protect the browser library from eviction

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** reduce the chance that a learner loses their library to browser storage eviction: request persistent storage, encourage installing the PWA to the home screen, and decide whether to remind learners to export a backup. Accounts and sync stay out of scope unless the [brief](../../brief.md#open-decisions) decision on durability changes.
- **Why:** owner accepted the suggestion, 2026-11-12. The library lives only in the browser's IndexedDB, with no accounts or sync ([brief](../../brief.md#platform-and-architecture)). [Library storage and lifecycle](../../library-lifecycle.md#namespace-isolation-and-backup) defines a JSON backup, but no screen exports or restores a whole library. WebKit's published policy can delete script-written storage for sites not used for seven days unless they are installed to the home screen (not yet verified for this app).
- **Compatibility freeze (owner, 2026-11-30):** from 2026-12-13, while the owner runs 1:1 research sessions with trusted testers, the IndexedDB schema and the backup format change only with a forward migration, and API contracts used by that build do not break ([launch plan](../../proposals/antsy-aphid-launch-plan.md#compatibility-freeze)). A test opens a library saved by the 2026-12-13 build in later builds: the [library compatibility test](../../web/library-test-data.md#library-compatibility-test). Its fixture `web/app/src/__tests__/library-compat/fixtures/2026-12-13.json` was captured again on 2026-12-09 at commit `7c2eb63`, after the merge that added stamp-sheet covers, and includes both cover kinds; at the commit released for the sessions, `npm run library-fixture:check` must pass, or the fixture is captured again there. A library made in Safari does not carry over to a Home Screen web app, so the testers are told which to use.
- **Done when:** the app requests persistent storage and handles a refusal, the chosen install and backup prompts ship, eviction behavior on iOS Safari is checked on a device, the [card schema](../../card-schema.md) states the durability guarantees, and the compatibility test exists and passes.

## Decisions and state

- **No install message** (owner decision, 2026-12-05): the navigation pane no longer shows the "Add HatchPhrase to your home screen" message that the 2026-11-27 decision added for browser tabs; it was removed with the empty home screen redesign ([design](../../design.md#navigation-pane)). The app does not prompt learners to install it.
- **No library export for launch** (owner decision, 2026-11-27): no backup or restore screen and no backup reminder ship before launch. `restoreAllData` and `importCards` in `web/app/src/js/db.ts` have no screen that calls them; the only export is one phrasebook's JSON in the action pane. Removing JSON export and import altogether is [planned](../busy-beetle/remove-json-export-import.md) (owner decision, 2026-12-06).
- **Persistent storage:** requested after a phrasebook is saved and at every launch of the installed app; a refusal leaves storage best-effort ([architecture](../../web/architecture.md#service-boundary-and-local-library)). Built 2026-11-27, not yet released.
- **To check on a device:** an iPhone home-screen app keeps its own storage, separate from Safari's, so phrasebooks made in Safari would not appear in the installed app and, without an export, could not be moved there (not yet verified). The eviction check on iOS Safari should confirm it.
