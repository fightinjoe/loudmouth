---
kind: guide
status: current
summary: "Library test data for the web app: the library compatibility test and its frozen fixtures, and the development-only test libraries loaded with ?devLibrary=<name>, both in the library snapshot format."
sources: [web/app/src/js/library-snapshot.ts, web/app/src/js/dev-library.ts, web/app/src/js/main.ts, web/app/src/__tests__/library-compat.test.js, web/app/src/__tests__/library-compat/fixture.js, web/app/src/__tests__/library-compat/capture.fixture.js, web/app/vitest.library-fixture.config.js, web/app/package.json]
verified: 2026-12-11
---

# Library test data

Two tools recreate a learner's browser storage from a file: the library compatibility test, which keeps saved libraries opening in later builds, and the test libraries, which fill a development client with data. Both use the library snapshot format of `web/app/src/js/library-snapshot.ts`: the raw IndexedDB rows of the library and the breakdown cache, the Dexie schema and version that wrote them, and the `loudmouth-topic-v4.*` preferences. Commands run in `web/app`; the rest of web development is in [web app development](development.md).

## Library compatibility test

A library that a learner saved must open in every later build, because the library lives only in the browser and has no server copy ([library storage and lifecycle](../library-lifecycle.md#namespace-isolation-and-backup)). `src/__tests__/library-compat.test.js`, part of `npm test`, guards it. Each fixture in `src/__tests__/library-compat/fixtures/` holds the raw IndexedDB rows (the library and the breakdown cache, with their Dexie schema and version) and the `loudmouth-topic-v4.*` preferences that one frozen build wrote, plus what that build read back from them. There is no fixture during the alpha: the owner dropped the compatibility freeze and the 2026-12-13 fixture on 2026-12-10, and the beta captures the first ([library data guarantees](../todo/busy-beetle/library-guarantees.md)); until then the test only checks that each fixture file is named after its build label. For each fixture, the test recreates that storage, opens it with the current code and checks that every phrasebook, card, star, cover and preference reads back the same, that a backup of it validates and restores, that new stars, phrasebooks and deletions work, and that cached breakdowns are still served.

- **Capture a fixture** for a build whose libraries must keep opening: `npm run library-fixture:capture` at that commit. It runs `src/__tests__/library-compat/capture.fixture.js` (config `vitest.library-fixture.config.js`), which builds a representative library with the build's own storage code: Spanish and Japanese phrasebooks with every section, readings, stars, a starred Chunk, standalone and deckless imports, a reorder, a removed card, a deleted phrasebook, watercolor covers (ready and left pending) and stamp-sheet covers (ready and failed), a cached breakdown and preferences. IDs and the clock are seeded, so the same build always writes the same file. `LIBRARY_FIXTURE_LABEL` names it (default `2026-12-13`).
- **Check a fixture** against the current build: `npm run library-fixture:check` fails when the build writes anything different from the committed fixture. Use it at the release commit of a frozen build to confirm the fixture is what that build writes.
- **Never edit a committed fixture.** A storage change must ship with a forward migration that keeps the test passing. When the read API changes shape, change `summarizeLibrary` in `src/__tests__/library-compat/fixture.js` so that it summarizes the same stored library the same way.

Fixtures use the library snapshot format of `src/js/library-snapshot.ts`, which the [test libraries](#test-libraries) share.

## Test libraries

A development client can replace its library with a prepared test library, to test interface changes with data without generating phrasebooks. It is a developer tool, not a learner feature: learners have no way to download or upload a library.

**Only in development.** `src/js/main.ts` imports `src/js/dev-library.ts` only when `import.meta.env.DEV` is true, that is under `npm run dev` (started with [`/ajw_start_web_server`](../skills/ajw_start_web_server.md); [development](development.md#development)). Production and staging builds and `npm run preview` drop that branch at build time, so they contain neither the code nor the libraries (checked on 2026-12-08 by searching a production build for both).

**Load a library.** Open the app with `?devLibrary=<name>` on the checkout's development port (`VITE_DEV_PORT` in `web/app/.env.local`), on this machine or on a phone through the LAN URL, for example `http://localhost:6700/?devLibrary=sample`.

- Before the library opens, the app deletes this browser's library, breakdown cache and `loudmouth-topic-v4.*` preferences for that address, then writes `dev-libraries/<name>.json` exactly as stored, with the schema saved in the file, so the current code opens it as it would open a learner's library.
- It removes the parameter from the address, so a reload keeps the loaded library and any changes made to it.
- `?devLibrary=empty` leaves the library, cache and preferences empty, for testing a first visit.
- An unknown name shows the names that exist.
- In the browser console, `__hatchphraseDev.libraries` lists the names and `__hatchphraseDev.load("<name>")` reloads with one.

**Available libraries** are the files in `web/app/dev-libraries/`, one `.json` file per library, kept outside `src/` beside `e2e/`.

- `sample` is synthetic: four phrasebooks (three Spanish, one Japanese) with every section, readings, stars, a starred Chunk, imported phrases, a removed card, watercolor and stamp-sheet covers in each state, a cached breakdown and preferences. Its watercolor cover is a tiny placeholder that shows as a plain color; its stamp sheet is a real one, from `src/stories/support/stamp-artwork.ts`. `npm run dev-library:sample` writes it again with the current storage code.

**Add a library**, for example one with real generated phrasebooks and covers:

1. Make the phrasebooks in a development client on a computer.
2. In that browser's console, run `await __hatchphraseDev.save("<name>")`. It downloads `<name>.json`.
3. Move the file into `web/app/dev-libraries/`. The running development server lists it from the next page load; load it with `?devLibrary=<name>`.
4. A saved library holds every seed and answer typed into it. Commit only libraries without personal details.

**Relation to the [compatibility test](#library-compatibility-test).** Test libraries and compatibility fixtures share one file format and one loader, the library snapshot of `src/js/library-snapshot.ts`, and `sample` comes from the same builder as the fixtures. They are separate files with separate rules: a test library may be replaced or deleted at any time, while a compatibility fixture is frozen and never edited, and regenerating `sample` never touches a fixture. A test library saved by an older build still loads, because it carries its own schema, as long as the current code can open that schema.
