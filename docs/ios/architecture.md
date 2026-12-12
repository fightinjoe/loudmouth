---
kind: spec
status: current
summary: Native iOS client — current state, LoudmouthCore package, SwiftData library store, protected request layer, Pane Protocol mapping, and intentional differences from web.
sources: [ios/LoudmouthCore/Sources/LoudmouthCore, ios/Loudmouth/LoudmouthApp.swift, ios/Loudmouth/App, ios/Loudmouth/Persistence, ios/Loudmouth/Services, ios/Loudmouth/Screens, ios/Loudmouth/Components]
verified: 2026-12-12
---

# iOS architecture

## Current state

The native iOS app (`ios/Loudmouth/`) is a SwiftUI port of the current web experience: empty home screen with tilted HatchPhrase speech bubble and **Create phrasebook** button, returning-user library with hero parallax and sticky **Phrasebooks** / **Languages** tabs, guided creation (including the `/topics` step, standing creation notice, first-run unselected language picker and `Retry-After` holds), tabbed phrasebooks (**Words**, **Phrases**, **Exchanges**, **Conversation**, and conditional **Starred**) with two-state detent header collapse, 800-level per-phrasebook OKLCH palettes, packed 1× diagonal stamp tiling, peek sections showing two cards plus a `+ N more` footer, group starring and sequential playback, tap-to-open bottom-sheet phrase breakdown with optional grammar and examples, stars and starred Review, phrasebook settings (including **Reorder cards** and **Privacy notice**) and JSON export, and language browsing with the read-only **Starred cards** view. Behavior is owned by the web [design](../design.md), [journeys](../journeys.md) and [card schema](../card-schema.md); this page owns only how iOS implements them and where it [differs on purpose](#intentional-differences-from-web). The feature set is exactly the web one ([decision](../decisions.md), 2026-11-17): there is no backup export or restore, card-batch import, card editing or Translation action. The app target compiles cleanly for the iOS Simulator in both Debug and Release configurations with Xcode 26.3 ([known gaps](development.md#known-gaps)); device acceptance is tracked in [iOS port](../todo/busy-beetle/ios-port.md).

## Source layout

| Path | Holds |
|---|---|
| `ios/LoudmouthCore` | Foundation-only Swift package: contract types, strict validators (including `/topics`, breakdown grammar/examples, `reading-mismatch` flags and `readingSyllableMismatches`), identity keys and `JSONValue` (`Schema` folder); library records, `LibraryGraph` reads (`starredByLang`) and mutations (including exchange and conversation starring), card order and tabbed phrasebook model (`ios/LoudmouthCore/Sources/LoudmouthCore/Library/PhrasebookTabs.swift`); breakdown request and candidate helpers (`Breakdown` folder); stamp colours (OKLCH print-ink palette and sRGB gamut fitting) and stamp tiling (packed 1× diagonal tile and jittered staggered-rows fallback, `Artwork` folder). Tested with `swift test` ([iOS development](development.md#projects-and-tests)). |
| `ios/Loudmouth/Persistence` | SwiftData records (`StoredRecords.swift`) and the `LibraryStore` actor. |
| `ios/Loudmouth/App` | `LibraryModel` (observable library state) and `PaneRouter` (pane, active tab and reorder state). |
| `ios/Loudmouth/Services` | `APIClient`, `APIIdentity`, typed `PhrasebookAPI`, `Preferences`, `IllustrationTask`, `TTSService`. |
| `ios/Loudmouth/Screens` | One folder per pane content: Root, Navigation, Phrasebook, LanguageBrowse, Breakdown, Creation, Review, Settings. |
| `ios/Loudmouth/Components` | Shared views: card rows with trailing sound controls, swipe-left star trays, speaker edges, source context, wrapping ruby text with Chinese mismatch indicators (`CardRowView.swift`), the Figma speech bubble (`SpeechBubbleView.swift`), `FlowLayout`, language display names, and stamp artwork inking and tiling (`StampArt.swift`). |

Core mirrors the TypeScript sources rather than replacing them: `api/src/schema/index.ts` for content types and validation, `web/app/src/js/db.ts` and `web/app/src/js/library-types.ts` for the library, `web/app/src/js/phrasebook-tabs.ts` for tabs and sections, and `web/app/src/js/phrase-breakdown.ts` for breakdown requests. Generated conformance fixtures (`schema-conformance.json`) hold the validators to the TypeScript results across 641 cases. Text comparisons in Core use exact UTF-16 code units, as JavaScript does, not Swift's canonical string equality; spans and lengths are UTF-16 offsets.

## Library storage

The library follows the v4 [records and lifecycle](../library-lifecycle.md#library-records-and-ownership) without the backup format.

- **Store:** SwiftData `@Model` classes in `ios/Loudmouth/Persistence/StoredRecords.swift` mirror the seven web tables one to one, keyed by string IDs with no SwiftData relationships; card content, exchange (`GroupExchange` with optional `starredAt`) and family metadata, generation, illustration and evidence are stored as JSON encoded with the Core types, and `StoredGroup` stores optional `conversationStarredAt`. The store file is `loudmouth-topic-v4.store` in Application Support. At startup `LibraryStore.open()` deletes the legacy `default.store` files of the pre-v4 app, then loads every record.
- **Graph:** the loaded records form an in-memory `LibraryGraph` (Core). Reads such as entries, groups, review entries, `starredByLang` and decks are pure functions of it. Each mutation (commit, card/exchange/conversation star, reorder, deck settings, delete, illustration) asks the graph for a `LibraryChangeSet`, writes it to SwiftData in one save, rolling back and leaving the graph untouched on failure, then applies it to the graph. The actor serializes mutations, which stands in for the web's IndexedDB transactions.
- **Illustrations:** a deck's illustration is either a legacy watercolor cover (request ID, prompt, 16:9 image) or stamp artwork (`kind: "stamps"`, request ID, colour, eight stamp subjects, then the sprite and layout once ready), mirroring web. Saved watercolor decks decode and render unchanged; creation requests stamp artwork from the `/context` artwork plan (forwarding its signed `token`). An update applies only when the request ID and the request content (prompt, or colour and subjects) match, and ready art is never replaced by pending or failed state.
- **Breakdown cache:** `BreakdownCache` (`ios/Loudmouth/Screens/Breakdown/BreakdownCache.swift`) is a separate device-local LRU cache in `Caches/loudmouth-topic-v4-breakdown-cache` (50 recent entries in memory, up to 500 on disk), keyed by `"v1:"` plus canonical request JSON. Every disk read re-validates the raw JSON against the request with `validateBreakdownResponse` and drops invalid entries; deleting a phrasebook purges its cached breakdowns.
- **Startup:** pending illustrations become failed, as on web. If the store cannot open, the app shows a fixed message instead of crashing and generation and saved content are unavailable.
- **Preferences:** `UserDefaults` under the web key names, `loudmouth-topic-v4.lastDeckId`, `loudmouth-topic-v4.creationLanguage`, `loudmouth-topic-v4.languageAbility.<lang>` and `loudmouth-topic-v4.sessionState` (persisting the active shell/nav tab and the phrasebook's active tab, collapsed header state and expanded/collapsed section states).

## Protected requests

Every network request goes through `PhrasebookAPI` (`ios/Loudmouth/Services/PhrasebookAPI.swift`), which encodes and validates the web request bodies, posts them with `APIClient` and validates every response with the Core validators before use. Cancelling the calling Swift `Task` cancels the request, as an `AbortSignal` does on web. Raw validator messages and response bodies are never shown.

- `APIIdentity` (`ios/Loudmouth/Services/APIIdentity.swift`) installs the App Check provider factory before programmatic Firebase configuration at app startup (`ios/Loudmouth/LoudmouthApp.swift`). Missing or invalid build inputs leave Firebase unconfigured and generation unavailable without blocking the library. No `GoogleService-Info.plist` is used.
- Anonymous sign-in and token acquisition are actor-owned, start only on a protected request, share in-flight work (with a 45-second hang-reset window) and reuse the persisted identity, re-signing in anonymously if `AuthErrorCode.userTokenExpired` occurs. A quota failure does not sign the caller out. A caller can cancel its 15-second credential wait without cancelling another caller's shared sign-in.
- App Check uses strict App Attest with no DeviceCheck fallback. A device without App Attest cannot generate but keeps its local content. Only a `DEBUG` build configured for staging can use the debug provider.
- `APIClient` (`ios/Loudmouth/Services/APIClient.swift`) accepts only `/context`, `/topics`, `/phrasebook-title`, `/phrasebook`, `/phrase-breakdown` and `/phrasebook-image`. In protected staging/production configurations it attaches `Authorization: Bearer` and `X-Firebase-AppCheck`; in `DEBUG` builds explicitly pointed at a local dev API (`PROTECTION_ENV=local`, compiled out of `Release`), Firebase is not configured and those headers are omitted. It rejects redirects (returning `REDIRECT_REFUSED` on 3xx), uses a 270-second request deadline and never automatically replays a paid POST. Verification, quota, retry-after, paused and ambiguous-network outcomes map to controlled messages with an 8-character `X-Request-Id` reference when present; tokens, request bodies and raw server errors are not logged.

Build inputs, bundle identifiers, the Firebase SDK pin and the debug-provider restriction are in [iOS development](development.md).

## Pane Protocol mapping

The iOS UI follows the layer model of the [Pane Protocol](../web/pane-protocol.html): a stage with four fixed layers, bottom to top **shell → content → details → action**, with the same pane names as [web](../design.md#information-architecture). `PaneRouter` (`ios/Loudmouth/App/PaneRouter.swift`) holds which content is shown (`phrasebook`, `languageBrowse`, or `languageStarred`), the persisted active category tab, reorder mode, whether navigation is revealed, the open breakdown and the open action pane; `RootView` composes the layers with a `ZStack`, offsets and one `.sheet`. Nothing is pushed on a `NavigationStack`.

| Layer | Pane | iOS type | Presentation |
|---|---|---|---|
| **shell** | Navigation pane | `NavigationPaneView` | Bottom of the stage; never moves. Revealed when the content pane slides aside. |
| **content** | Content pane | `PhrasebookView`, `LanguageBrowseView`, `LanguageStarredView` | Slides aside to reveal navigation. Phrasebook categories are sticky tabs on one scrolling page. |
| **details** | Details pane | `PhraseBreakdownView` | Bottom modal sheet over a scrim (`#eaecf1`, 40 pt top corners, swipe-down to dismiss), opened by tapping a phrase. |
| **action** | Action pane | `CreationView`, `ReviewView`, `DeckSettingsView`, `JSONExportView` | One `.sheet` bound to `PaneRouter.action`; at most one open, and opening one releases the details pane. |

**Pane** is the universal noun; avoid "screen", "drawer" or "modal" as synonyms. The `Screens` folder name predates the protocol.

## Intentional differences from web

- **Navigation:** the speech bubble is drawn natively (`SpeechBubbleShape`) instead of the web SVG. As on web, there is no edge swipe over a phrasebook or language browse; their Library / Back buttons reveal navigation.
- **Stamp artwork:** instead of CSS masks, the sprite is decoded and each stamp inked once per phrasebook off the main actor with Core Graphics (base and accent masks filled with the editorial OKLCH print-ink palette, gamut-fitted and converted from OKLCH to sRGB in Core); the phrasebook header tiles the inked stamps with a SwiftUI `Canvas` on white (88 pt scale, packed 1× diagonal tile when present or jittered staggered-rows fallback) and the 64×64 library thumbnail shows the emblem stamp alone on `#f9fafb`. Pending, failed, missing or undecodable artwork keeps the frog paper.
- **Phrasebook view:** the two-state detent header uses a SwiftUI drag gesture while expanded and unlocks native `ScrollView` scrolling once collapsed, popping back to expanded on a 56 pt top overscroll or downward drag on the minibar/tab bar. Reorder mode (launched from Settings → **Reorder cards**) shows a native grouped list scoped by reorder bucket (one topic section, exchange turn or word family) with system drag handles instead of inline drag overlays. Under Reduce Motion an "In context" highlight is a static ring for 1.6 seconds.
- **Settings and JSON export:** settings are a native form with menu pickers (with no web **App updates** service-worker row); rename and delete use system alerts, and **Privacy notice** opens an in-app sheet adapted for iOS App Attest and on-device storage. JSON export adds Copy and the system share sheet, and its JSON is pretty-printed with sorted keys, so key order differs from web while the validated batch is the same.
- **Creation:** there is no "Opening your library…" step, because the library is already in memory. Return in the situation field submits; pasted line breaks stay. The system sheet can be swiped down from anywhere at the top of the scroll. VoiceOver focus moves to each new step's title.
- **Review:** a native paging scroll view replaces the web swipe thresholds and rubber-bands at the first and last entry without looping. Peek ends when the finger moves about 10 pt. Source examples use a disclosure group. An empty study set closes the sheet instead of showing an empty message.
- **Breakdown cache:** stored as per-entry JSON files with an LRU index in the app's `Caches` directory instead of IndexedDB.
- **Speech:** `AVSpeechSynthesizer` with regional voices (`zh-CN`, `ja-JP`, `uk-UA`, `es-ES`, `cs-CZ`); the web sends bare `es` and `cs`. Sequential exchange/conversation playback queues utterances directly on `AVSpeechSynthesizer`.
- **Artwork:** an artwork request still pending when iOS suspends the app may fail; startup marks pending artwork failed, as a web reload does.
- **Presentation:** system fonts and SF Symbols replace the web fonts and icons; Reduce Motion and VoiceOver replace the web's `prefers-reduced-motion`, keyboard shortcuts and live-region announcements.
