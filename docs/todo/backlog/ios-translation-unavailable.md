---
kind: record
status: current
summary: Support the planned Translation unavailable line form in LoudmouthCore validation and the iOS phrasebook views.
verified: 2026-12-04
---

# iOS: translation unavailable and soft-check flags

Part of the [backlog](../backlog.md).

- **What:** Once [translation unavailable](translation-unavailable.md) defines the response form, add it to LoudmouthCore validation and types and show Translation unavailable in the iOS phrasebook, deck and Review views, with conformance fixtures shared with web. The flags the soft checks use today (`content-dropped`, `section-missing`, `vocab-source-missing`) are already in `ios/LoudmouthCore/Sources/LoudmouthCore/Schema/PhrasebookValidation.swift`, so they need no iOS change.
- **Why:** Owner request 2026-12-03: app compatibility for the soft translation checks is a todo for iOS. The native client validates responses strictly with its own Swift copy of the schema ([iOS architecture](../../ios/architecture.md)), so a new line form or flag fails there until it is added.
- **Done when:** The iOS app accepts and shows responses with the Translation unavailable form; LoudmouthCore conformance tests cover it; docs/ios/architecture.md is updated.
