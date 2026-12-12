---
kind: spec
status: current
summary: Native iOS client — current state, LoudmouthCore package, SwiftData library store, protected request layer, Pane Protocol mapping, and intentional differences from web.
sources: [ios/LoudmouthCore/Sources/LoudmouthCore, ios/Loudmouth/LoudmouthApp.swift, ios/Loudmouth/App, ios/Loudmouth/Persistence, ios/Loudmouth/Services, ios/Loudmouth/Screens, ios/Loudmouth/Components]
verified: 2026-12-11
---

# iOS architecture

## Current state

The native iOS app (`ios/Loudmouth/`) is a SwiftUI port of the web experience: guided creation, the phrasebook landing and chapter sheets, phrase breakdown, stars and starred Review, phrasebook settings and JSON export, and language browsing. Behavior is owned by the web [design](../design.md), [journeys](../journeys.md) and [card schema](../card-schema.md); this page owns only how iOS implements them and where it [differs on purpose](#intentional-differences-from-web). The web phrasebook has since replaced the landing and chapter sheets with category tabs, speak buttons on cards and a tap-to-open breakdown, the breakdown gained optional grammar and examples, and the empty web home screen became one speech bubble over a single **Create phrasebook** button without example situations; iOS still implements the earlier landing, chapter sheets, long press and drifting example situations. The feature set is exactly the web one ([decision](../decisions.md), 2026-11-17): there is no backup export or restore, card-batch import, card editing or Translation action. The app target has not yet been compiled with full Xcode or run ([known gaps](development.md#known-gaps)); the port and its device acceptance are tracked in [iOS port](../todo/busy-beetle/ios-port.md).

## Source layout

| Path | Holds |
|---|---|
| `ios/LoudmouthCore` | Foundation-only Swift package: contract types, strict validators, identity keys and `JSONValue` (`Schema` folder); library records, `LibraryGraph` reads and mutations, card order and chapter grouping (`Library` folder); breakdown request and candidate helpers (`Breakdown` folder); stamp colours (OKLCH to sRGB) and the stamp tiling (diagonal tile and lattice fallback, `Artwork` folder). Tested with `swift test` ([iOS development](development.md#projects-and-tests)). |
| `ios/Loudmouth/Persistence` | SwiftData records and the `LibraryStore` actor. |
| `ios/Loudmouth/App` | `LibraryModel` (observable library state) and `PaneRouter` (pane state). |
| `ios/Loudmouth/Services` | `APIClient`, `APIIdentity`, typed `PhrasebookAPI`, `Preferences`, `IllustrationTask`, `TTSService`. |
| `ios/Loudmouth/Screens` | One folder per pane content: Root, Navigation, Phrasebook, LanguageBrowse, Breakdown, Creation, Review, Settings. |
| `ios/Loudmouth/Components` | Shared views: card rows with source context and wrapping ruby text, the wrapping `FlowLayout` used by card rows, breakdown and Review, language display names, and stamp artwork inking and tiling (`StampArt.swift`). |

Core mirrors the TypeScript sources rather than replacing them: `api/src/schema/index.ts` for content types and validation, `web/app/src/js/db.ts` and `web/app/src/js/library-types.ts` for the library, the web chapter model (since replaced on web by the tab model in `web/app/src/js/phrasebook-tabs.ts`) for chapters and `web/app/src/js/phrase-breakdown.ts` for breakdown requests. Generated conformance fixtures hold the validators to the TypeScript results. Text comparisons in Core use exact UTF-16 code units, as JavaScript does, not Swift's canonical string equality; spans and lengths are UTF-16 offsets. Core's breakdown validator (`ios/LoudmouthCore/Sources/LoudmouthCore/Schema/BreakdownValidation.swift`) still allows only the earlier chunk fields, so it rejects the breakdowns the API now returns with `grammar` or `examples` ([phrase breakdown API](../api/phrase-breakdown.md#known-implementation-gaps)).

## Library storage

The library follows the v4 [records and lifecycle](../library-lifecycle.md#library-records-and-ownership) without the backup format.

- **Store:** SwiftData `@Model` classes in `ios/Loudmouth/Persistence/StoredRecords.swift` mirror the seven web tables one to one, keyed by string IDs with no SwiftData relationships; card content, exchange and family metadata, generation, illustration and evidence are stored as JSON encoded with the Core types. The store file is `loudmouth-topic-v4.store` in Application Support. At startup `LibraryStore.open()` deletes the legacy `default.store` files of the pre-v4 app, then loads every record.
- **Graph:** the loaded records form an in-memory `LibraryGraph` (Core). Reads such as entries, groups, review entries and decks are pure functions of it. Each mutation (commit, star, reorder, deck settings, delete, illustration) asks the graph for a `LibraryChangeSet`, writes it to SwiftData in one save, rolling back and leaving the graph untouched on failure, then applies it to the graph. The actor serializes mutations, which stands in for the web's IndexedDB transactions.
- **Illustrations:** a deck's illustration is either a legacy watercolor cover (request ID, prompt, 16:9 image) or stamp artwork (`kind: "stamps"`, request ID, colour, eight stamp subjects, then the sprite and layout once ready), mirroring web. Saved watercolor decks decode and render unchanged; creation requests stamp artwork from the `/context` artwork plan. An update applies only when the request ID and the request content (prompt, or colour and subjects) match, and ready art is never replaced by pending or failed state.
- **Startup:** pending illustrations become failed, as on web. If the store cannot open, the app shows a fixed message instead of crashing and generation and saved content are unavailable.
- **Preferences:** `UserDefaults` under the web key names, `loudmouth-topic-v4.lastDeckId`, `loudmouth-topic-v4.creationLanguage` and `loudmouth-topic-v4.languageAbility.<lang>`.

## Protected requests

Every network request goes through `PhrasebookAPI` (`ios/Loudmouth/Services/PhrasebookAPI.swift`), which encodes the web request bodies, posts them with `APIClient` and validates every response with the Core validators before use. Cancelling the calling Swift `Task` cancels the request, as an `AbortSignal` does on web. Raw validator messages and response bodies are never shown.

- `APIIdentity` (`ios/Loudmouth/Services/APIIdentity.swift`) installs the App Check provider factory before programmatic Firebase configuration at app startup (`ios/Loudmouth/LoudmouthApp.swift`). Missing or invalid build inputs leave Firebase unconfigured and generation unavailable without blocking the library. No `GoogleService-Info.plist` is used.
- Anonymous sign-in and token acquisition are actor-owned, start only on a protected request, share in-flight work and reuse the persisted identity. A quota failure does not sign the caller out. A caller can cancel its 15-second credential wait without cancelling another caller's shared sign-in.
- App Check uses strict App Attest with no DeviceCheck fallback. A device without App Attest cannot generate but keeps its local content. Only a `DEBUG` build configured for staging can use the debug provider.
- `APIClient` (`ios/Loudmouth/Services/APIClient.swift`) accepts only `/context`, `/phrasebook-title`, `/phrasebook`, `/phrase-breakdown` and `/phrasebook-image`. It attaches `Authorization: Bearer` and `X-Firebase-AppCheck`, rejects redirects, uses a 270-second request deadline and never automatically replays a paid POST. Verification, quota, retry-after, paused and ambiguous-network outcomes map to controlled messages; tokens, request bodies and raw server errors are not logged.

Build inputs, bundle identifiers, the Firebase SDK pin and the debug-provider restriction are in [iOS development](development.md).

## Pane Protocol mapping

The iOS UI follows the layer model of the [Pane Protocol](../web/pane-protocol.html): a stage with four fixed layers, bottom to top **shell → content → details → action**, with the same pane names as [web](../design.md#information-architecture). `PaneRouter` (`ios/Loudmouth/App/PaneRouter.swift`) holds which content is shown, whether navigation is revealed, the open breakdown and the open action pane; `RootView` composes the layers with a `ZStack`, offsets and one `.sheet`. Nothing is pushed on a `NavigationStack`.

| Layer | Pane | iOS type | Presentation |
|---|---|---|---|
| **shell** | Navigation pane | `NavigationPaneView` | Bottom of the stage; never moves. Revealed when the content pane slides aside. |
| **content** | Content pane | `PhrasebookView`, `LanguageBrowseView` | Slides aside to reveal navigation. A phrasebook's chapter and Starred sheets are modal surfaces inside this layer, not new layers. |
| **details** | Details pane | `PhraseBreakdownView` | Expanding card over a scrim, opened by a long press on a phrase. |
| **action** | Action pane | `CreationView`, `ReviewView`, `DeckSettingsView`, `JSONExportView` | One `.sheet` bound to `PaneRouter.action`; at most one open, and opening one releases the details pane. |

**Pane** is the universal noun; avoid "screen", "drawer" or "modal" as synonyms. The `Screens` folder name predates the protocol.

## Intentional differences from web

- **Navigation:** the header and creation artwork are drawn natively instead of the web SVGs. Example situations drift until the learner scrolls the list and stay still under Reduce Motion or VoiceOver. There is no "Reload library" button, because the navigation pane observes the in-memory library. As on web, there is no edge swipe over a phrasebook or language browse; their Library buttons reveal navigation.
- **Stamp artwork:** instead of CSS masks, the sprite is decoded and each stamp inked once per phrasebook off the main actor with Core Graphics (base and accent masks filled with the palette colours, converted from OKLCH to sRGB in Core); the phrasebook header tiles the inked stamps with a SwiftUI `Canvas` on the textbook paper and the library thumbnail shows the emblem stamp alone. Pending, failed, missing or undecodable artwork keeps the frog paper.
- **Phrasebook view:** the chapter menu is a native menu without glyphs or arrow-key handling. Reorder mode shows a native list grouped by reorder scope (one topic section, exchange turn or word family) with system drag handles instead of handles in the reading layout. The breakdown opens from a "Phrase details" VoiceOver action as well as the long press, with a haptic; right-click and Shift+F10 do not exist. Under Reduce Motion an "In context" highlight is a static ring for 1.6 seconds.
- **Settings and JSON export:** settings are a native form with menu pickers; rename and delete use system alerts. JSON export adds Copy and the system share sheet, and its JSON is pretty-printed with sorted keys, so key order differs from web while the validated batch is the same.
- **Creation:** there is no "Opening your library…" step, because the library is already in memory. Return in the situation field submits; pasted line breaks stay. The system sheet can be swiped down from anywhere at the top of the scroll. The language picker scales in from the dropdown and absorbs outside taps. VoiceOver focus moves to each new step's title.
- **Review:** a native paging scroll view replaces the web swipe thresholds and rubber-bands at the first and last entry without looping. Peek ends when the finger moves about 10 pt. Source examples use a disclosure group. An empty study set closes the sheet instead of showing an empty message.
- **Breakdown:** the analysis cache lives in memory for the app process instead of the web app's IndexedDB cache, so it does not survive a relaunch. The card grows from the top of the modal rather than from the pressed row, and the row stays visible underneath.
- **Speech:** `AVSpeechSynthesizer` with regional voices (`zh-CN`, `ja-JP`, `uk-UA`, `es-ES`, `cs-CZ`); the web sends bare `es` and `cs`.
- **Artwork:** an artwork request still pending when iOS suspends the app may fail; startup marks pending artwork failed, as a web reload does.
- **Presentation:** system fonts and SF Symbols replace the web fonts and icons; Reduce Motion and VoiceOver replace the web's `prefers-reduced-motion`, keyboard shortcuts and live-region announcements.
