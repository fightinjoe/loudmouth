---
kind: record
status: current
summary: Remove the web app's JSON export and import (phrasebook Export JSON, card-batch import, full-library backup and restore), because the paid model does not offer content export.
verified: 2026-12-06
---

# Remove JSON export and import from the web app

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Remove every way to move library content in or out of the web app as JSON: the Export JSON row in the phrasebook settings (`web/app/src/components/deck-settings.ts`), the JSON action pane (`openJsonPanel` and `toImportJson` in `web/app/src/components/json-panel.ts`, used by `web/app/src/panes/action-pane.ts`), card-batch import (`importCards`) and full-library backup and restore (`exportAllData`, `restoreAllData`) in `web/app/src/js/db.ts`, with their tests and stories. Storybook fixtures load libraries through `restoreAllData` (`web/app/src/stories/support/fixtures.ts`), so they need another seeding path. The native iOS app already has no backup, restore or card-batch import (2026-11-17 decision in [decisions](../../decisions.md)).
- **Why:** Owner decision, 2026-12-06: no JSON export, removed together with import. Under the [business model](../../business.md#limits-and-abuse), generated content is the server's paid output; a lapsed learner keeps it only in a read-only archive view, and the model does not offer content export. Today the only learner-facing export is one phrasebook's JSON in the action pane; `restoreAllData` and `importCards` have no screen ([library durability](../antsy-aphid/library-durability.md#decisions-and-state)).
- **Open questions:** Whether the [library compatibility test](../../web/library-test-data.md#library-compatibility-test), which checks that a frozen build's library still backs up and restores, depends on the backup format, and if so what replaces it. No build is frozen until the beta ([library data guarantees](library-guarantees.md)).
- **Done when:** The web app has no JSON export or import code or screen; Storybook and tests seed libraries another way; the [card schema](../../card-schema.md) no longer specifies content batches or full-library backup as learner-facing formats, and [journeys](../../journeys.md), [design](../../design.md) and the [brief](../../brief.md#implemented-capabilities) no longer mention them.
