---
kind: spec
status: current
summary: Web app architecture — client-only TypeScript PWA, source areas, pane coordination, and where storage and service contracts are owned.
sources: [web/app/src/js, web/app/src/panes, web/app/src/components, web/app/src/styles]
verified: 2026-12-14
---

# Web app architecture

> Client-side TypeScript PWA built with Vite, storing its library in IndexedDB via Dexie. The monorepo's `api/` service supplies generated content; it stores no library.

## Sources of truth

- [Brief](../brief.md) — product scope.
- [Design](../design.md) — creation, browsing, analysis, and Review behavior.
- [Card schema](../card-schema.md) — normative card, versioned-exchange and local-library contracts.
- [API design](../api-design.md) — endpoint contracts and provider policies.
- [Development](development.md#app-structure) — current module map and development commands.
- [Pane Protocol](pane-protocol.html) — pane ownership and interaction mechanics.

## Frontend

The web app is a framework-free, mobile-first SPA. Vite transpiles strict TypeScript and emits static assets plus a PWA service worker. Native iOS is a separate client in the monorepo ([iOS architecture](../ios/architecture.md)).

Production source lives under `web/app/src/`:

- `js/` — startup/router, typed UI state and delegated events, library access, API clients, preferences, language/ability enums, audio, and shared utilities.
- `panes/` — shell initialization and owners of the navigation, content, details, and action layers. The content pane splits loading, rendering, card actions, gestures, and header scroll motion into separate modules; `src/js/header-motion.ts` holds the parallax and crossfade math that the library home screen and the phrasebook page share.
- `components/` — data-to-markup renderers and interactive panels with explicit mount/cleanup.
- `styles/` — tokens, utilities, base rules, component/pane styles, phrase-breakdown styles, and textbook surfaces.

Named state transitions coordinate panes through a typed host. Stable pane roots use delegated click events; mounted action panels manage their own listeners. CSS data attributes express display state. Content gestures own shell reveal, the card-row star-tray swipe, and section-local reorder. Details uses geometric expansion and modal focus management rather than a fifth pane layer.

## Service boundary and local library

The web calls `/context`, `/phrasebook`, `/phrasebook-title`, `/phrasebook-image` and `/phrase-breakdown`; [API design](../api-design.md) owns those contracts and [design](../design.md#guided-creation) owns how creation sequences them. The shared `@catchphrase/card-schema` package (`api/src/schema/index.ts`) validates every server/client exchange.

Every request carries the credentials the API's [protection](../api-design.md#api-protection) requires; the one exception is a development server calling a local API with no Firebase inputs, which sends none ([development](development.md#testing-against-a-local-api)). `web/app/src/js/api-identity.ts` lazily imports and initializes modular Firebase anonymous Auth and reCAPTCHA Enterprise App Check on the first generation action, so the SDK and the reCAPTCHA loader are separate chunks that saved-content use never downloads. Concurrent first requests share one sign-in, and the SDK-persisted identity is reused; a new anonymous user is created only when Firebase no longer has the old one, for example after the [anonymous user cleanup](../api/environment-setup.md#anonymous-user-cleanup) deleted it, never because of an API rejection or quota. A caller waits at most 15 seconds for credentials, and one caller's abort or timeout does not cancel another caller's shared sign-in; if an in-flight sign-in or token acquisition stays stuck for 45 seconds (`CREDENTIAL_RESET_GRACE_MS`), the cached promise resets so subsequent actions can retry cleanly. `web/app/src/js/phrasebook-api.ts` sends the ID token as `Authorization: Bearer` and the App Check token as `X-Firebase-AppCheck` on every POST and raises a structured `ApiError` with status, code, retry guidance and the response's `X-Request-Id`; when the API sent one, the error message ends with `Reference: ` and its first eight characters, so a reported failure can be found in the [API logs](../api/operations.md#structured-diagnostics). It never automatically replays a paid POST and never follows a redirect, which would re-send the POST and its tokens elsewhere; a redirect fails with `REDIRECT_REFUSED`. A 401 or 403 invalidates token acquisition for the next explicit action, not the identity, and a quota error never signs the caller out. An ambiguous network failure warns that allowance may already have been consumed and also invalidates token acquisition, because responses the gateway generates itself (a JWT 401, a 504) carry no CORS headers and reach the browser as network errors (observed on the staging gateway, 2026-11-27). A readable 5xx other than 503 carries the same allowance warning. `web/app/src/js/retry-after.ts` turns a server wait (`retryAfterSeconds`) into the time before which creation and breakdown retries stay disabled. The title fallback and nonfatal covers are unchanged. Missing configuration or failed verification never blocks the local library from rendering. The explicit build inputs that replace a hosted gateway default are in [development](development.md#online-generation-configuration); a production build rejects local, emulator and debug settings, including fully qualified local names such as `localhost.`.

The [card schema](../card-schema.md) owns the wire/card schema versions; [library storage and lifecycle](../library-lifecycle.md) owns the Dexie database and its tables ([library records](../library-lifecycle.md#library-records-and-ownership)), atomic commits ([atomic lifecycle](../library-lifecycle.md#atomic-lifecycle)), namespace isolation and backup ([namespace isolation](../library-lifecycle.md#namespace-isolation-and-backup)), and the device-local breakdown cache, a separate IndexedDB database ([contextual presentation](../library-lifecycle.md#contextual-presentation)). Storage names are defined in `web/app/src/js/storage-config.ts`. `web/app/src/js/library-snapshot.ts` reads and writes the raw storage as a snapshot, for the [library compatibility test](library-test-data.md#library-compatibility-test) and the development-only [test libraries](library-test-data.md#test-libraries) (`web/app/src/js/dev-library.ts`, absent from production and staging builds).

iOS Safari may evict local storage. `web/app/src/js/storage-persistence.ts` asks the browser at most once per page load to make the origin's storage persistent (`navigator.storage.persist()`): after a phrasebook is saved, and at every launch of the installed app, where Safari and Chrome decide without a prompt (Safari grants it mainly to home-screen apps). A refusal or an unsupported browser leaves storage best-effort, and the app does not prompt learners to install it. The anonymous anti-abuse identity is not a library account: there is no cloud sync or server-held backup.

## Constraints and deployment

- Keep the web client framework-free and statically deployable; do not add a separate web backend.
- Preserve PWA installability and offline asset caching.
- Audio uses Web Speech API on mobile; desktop audio is intentionally unsupported.
- Keep code separated by ownership and lifecycle rather than adding generic frameworks.
- The static `dist/` build deploys to a static host; the API runs separately on Cloud Run ([development](development.md#deployment), [API operations](../api/operations.md)).
- Camera/OCR, spaced repetition, push notifications, and multi-device synchronization are outside the current product scope. The service worker is not a background generation worker.
