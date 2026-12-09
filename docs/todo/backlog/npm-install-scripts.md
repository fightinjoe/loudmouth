---
kind: record
status: current
summary: Approve or decline the install scripts npm 12 blocks (esbuild, fsevents, protobufjs, @firebase/util, re2) and commit the setting.
verified: 2026-12-08
---

# Decide which npm install scripts to allow

Part of the [backlog](../backlog.md).

- **What:** review the install scripts npm blocks, approve or decline each, and commit the setting so every checkout installs the same way: `esbuild` and `fsevents` in `web/app`, `protobufjs` in `api/src`.
- **Why:** npm 12.2.1 on the workstation blocks install scripts that its `allowScripts` setting does not cover; `npm ci` for a new worktree on 2026-11-12 skipped those three. Vite and the API still started, but esbuild's postinstall checks its native binary and the effect of skipping protobufjs's has not been checked. The pinned Node 24 bundles npm 11.19.1, which also skipped all three on 2026-11-13; CI installs with Node 24's bundled npm.
- **Done when:** each package is approved or declined with a reason recorded here, the setting is committed, `npm ci` in both packages runs without the blocked-scripts warning, and the web build and API tests pass.

## Decisions (2026-11-13)

Recorded in the `allowScripts` field of `web/app/package.json` and `api/src/package.json` with `npm approve-scripts` and `npm deny-scripts`; npm 12.2.1 and npm 11.19.1 both honor it.

- **`esbuild`: approved, pinned per version.** Its `postinstall` (`node install.js`) verifies that the platform binary package matches and repairs it if not. Vite and Storybook depend on different esbuild versions, so each installed version has its own entry; an upgrade needs a fresh `npm approve-scripts esbuild`.
- **`fsevents`: denied.** The package ships a prebuilt `fsevents.node` and no `binding.gyp`; npm infers a `node-gyp rebuild` install script that has nothing to build.
- **`protobufjs`: denied.** Its `postinstall` only warns when the consuming package lists protobufjs directly with the wrong version prefix. `api/src` gets it transitively through `@google/genai`, so the script never does anything.

## Decisions (2026-12-08)

The Firebase packages added with API protection brought three more uncovered scripts, found by the audit of the merged baseline ([API protection](../antsy-aphid/api-protection.md#audit-findings-on-the-merged-code)). npm 11.21.2 warns about an uncovered script and still runs it; the decisions below make every checkout install the same way.

- **`@firebase/util`: denied in both packages.** Its `postinstall` reads `FIREBASE_WEBAPP_CONFIG` (Firebase App Hosting's automatic configuration) and does nothing when that variable is unset. HatchPhrase never sets it: the web build gets its Firebase inputs from Vite variables and the API uses application-default credentials.
- **`re2`: denied in `api/src`.** It arrives through `firebase-tools` (a development dependency) and `superstatic`, the Hosting emulator, which loads it inside a `try` and falls back to JavaScript patterns without it. The API runs only the Firestore emulator. Its install script downloads or compiles a native binary with `node-gyp`.
- **`protobufjs`: denied in `web/app` too**, for the same reason as in `api/src`; the web app gets it transitively through `firebase`.

Checked 2026-12-08: a clean `npm ci` in both packages prints no install-script warning and builds no `re2` binary; the API tests, the Firestore emulator suite, the web unit tests and the web build pass.
