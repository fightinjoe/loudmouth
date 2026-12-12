---
kind: record
status: current
summary: Port the web phrasebook experience to the native iOS app and test it on devices against the v4 API.
verified: 2026-12-12
---

# Port the web experience to iOS

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** bring the native iOS app (`ios/Loudmouth/`) to the web experience: guided creation through `/context` → `/phrasebook` with title and cover requests, the phrasebook landing and category sheets, phrase breakdown, stars and starred Review, and the v4 library contracts in the [card schema](../../card-schema.md). Every request goes through `APIClient` with Firebase identity and App Check ([protected requests](../../ios/architecture.md#protected-requests)). Test it on physical devices against the v4 API. On 2026-11-17 the owner set the scope to exactly the web feature set: iOS-only features (backup export and restore, card-batch import, card editing, the Translation action) are removed and the legacy store is deleted without export ([decision](../../decisions.md)). On 2026-12-06 parity was narrowed: the business-model features are iOS-only and are [built separately](business-model-build.md).
- **Why:** owner request, 2026-11-12. The iOS app was a pre-redesign deck-and-card client whose Translation and Generate cards actions called the retired `/translate` and `/generate-cards` routes, which the v4 API does not serve; on 2026-11-15 those calls were replaced by an update-required notice, so the app could not generate until the port.
- **Done when:** the iOS app completes guided creation, browsing, breakdown and Review against a deployed, protected v4 API on a physical device ([native acceptance](ios-protection-acceptance.md)), and intentional differences from web are documented in the [iOS architecture](../../ios/architecture.md) page.

## State

The port was written on 2026-11-17, rebased onto the six-topic limit on 2026-11-27, and updated on 2026-12-12 for full parity with the current API (`/topics`, breakdown grammar/examples, `reading-mismatch` flags, `token`-signed stamp artwork, 1× diagonal stamp tiling, and expanded OKLCH print-ink palettes) and web UX (tilted speech-bubble welcome/library hero, tabbed phrasebook reader with two-state detent header and two-card peek footers, group starring/playback, bottom-sheet breakdown, session state persistence, and `#if DEBUG` local-API support). The architecture and intentional differences from web are on [iOS architecture](../../ios/architecture.md). `ios/LoudmouthCore` passes its `swift test` suite in Debug and Release (78 tests, 641 conformance cases against the TypeScript schema), and the app target compiles cleanly for the iOS Simulator in Debug and Release with Xcode 26.3 ([known gaps](../../ios/development.md#known-gaps)); the feature rows stay in progress until physical device acceptance.
