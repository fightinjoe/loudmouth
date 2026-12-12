---
kind: guide
status: current
summary: iOS development — Xcode project, the LoudmouthCore package and its conformance tests, build configurations, protected-request build inputs, bundle identifiers, App Attest and the Firebase SDK pin.
sources: [ios/Config/Protection.xcconfig, ios/Config/Info.plist, ios/Config/Debug.xcconfig, ios/Config/Release.xcconfig, ios/Loudmouth/Loudmouth.entitlements, ios/Loudmouth/Services/APIIdentity.swift, ios/Loudmouth.xcodeproj/project.pbxproj, ios/LoudmouthCore/Package.swift, scripts/ios-conformance-fixtures.mjs]
verified: 2026-12-12
---

# iOS development

How the native app in `ios/` is built, tested and configured to make [protected requests](architecture.md#protected-requests). The architecture is in [iOS architecture](architecture.md). What remains before the app can generate, including device acceptance, is tracked in [API protection](../todo/busy-beetle/ios-protection-acceptance.md) and the [iOS port](../todo/busy-beetle/ios-port.md).

## Projects and tests

`ios/Loudmouth.xcodeproj` builds the app. Its `Loudmouth` folder is a file-system synchronized group, so new Swift files under `ios/Loudmouth/` join the target without project edits. The app links Firebase and the local Swift package `ios/LoudmouthCore` (`XCLocalSwiftPackageReference`). Building the app requires full Xcode; the Command Line Tools cannot build it.

`ios/LoudmouthCore` holds the contract types, strict validators, identity keys, library graph operations, tabbed phrasebook view model and breakdown request helpers. It imports only Foundation, so its tests run without Xcode:

```sh
cd ios/LoudmouthCore && swift test
```

The tests use Swift Testing. `ios/LoudmouthCore/Tests/LoudmouthCoreTests/Fixtures/schema-conformance.json` records how the TypeScript validators in `api/src/schema/index.ts` judge a set of valid and adversarial inputs (outcome, error path and message, identity keys); the Swift validators must agree case for case. After changing the shared schema, regenerate it with `node scripts/ios-conformance-fixtures.mjs` and rerun the tests. The app target has no test target.

## Build configurations and inputs

`ios/Config/Debug.xcconfig` selects the `staging` environment and `ios/Config/Release.xcconfig` selects `production` (`LOUDMOUTH_PROTECTION_ENV`); both include `ios/Config/Protection.xcconfig`, which declares the inputs empty. `Debug.xcconfig` also optionally includes an untracked `ios/Config/Local.xcconfig` (ignored by `ios/.gitignore`) for local development; `Release.xcconfig` does not. Supply protected-environment values through command-line build settings or an operator-owned `-xcconfig`:

| Input | Value |
|---|---|
| `LOUDMOUTH_API_URL` | The protected gateway, as an HTTPS origin only |
| `LOUDMOUTH_FIREBASE_API_KEY` | Registered Firebase iOS app public API key |
| `LOUDMOUTH_FIREBASE_PROJECT_ID` | The environment's Firebase project |
| `LOUDMOUTH_FIREBASE_APP_ID` | The exact allowlisted iOS app ID |
| `LOUDMOUTH_FIREBASE_SENDER_ID` | The Firebase app's sender ID |
| `LOUDMOUTH_FIREBASE_BUNDLE_ID` | The bundle identifier registered for that app |

`ios/Config/Info.plist` is a partial Info.plist (`INFOPLIST_FILE`) that Xcode merges with the generated one. It carries the `Loudmouth*` keys that `APIConfiguration.load` reads, the Firebase settings that turn off App Check token auto-refresh and default data collection, and `NSAppTransportSecurity` with `NSAllowsLocalNetworking = true` (permitting cleartext HTTP only to local/LAN addresses while keeping HTTPS mandatory for public domains), because Xcode drops custom `INFOPLIST_KEY_*` settings it does not know. The display name, HatchPhrase, is `INFOPLIST_KEY_CFBundleDisplayName` in the project. After a build, check with `plutil -p <built app>/Info.plist` that every key holds its value and none still contains `$(`.

In xcconfig syntax write URL schemes as `https:/$()/`, because `//` starts a comment. These Firebase registration values are public and are not credentials; never put service-account keys or debug tokens in a build input, plist or source file. No project ID, app ID, staging bundle, API hostname or registration is checked in. `APIConfiguration.load` in `ios/Loudmouth/Services/APIIdentity.swift` validates the inputs at startup; when they are missing or invalid the app runs with generation unavailable.

## Testing against the local API (Debug only)

To run the iOS app against the local Node API (`api/src/dev.js`, started with `scripts/dev-server.py api`, which runs with `PROTECTION_ENV=local` and requires no Firebase credentials), a `DEBUG` build accepts a local-only origin (`localhost`, `127.0.0.1`, `.local`, `.internal`, or an RFC1918 LAN IP) without Firebase inputs. Local mode is gated behind `#if DEBUG` and completely compiled out of `Release` builds.

Choose any one of three ways (no tracked file changes required):

1. **Untracked `ios/Config/Local.xcconfig`** (best for running from Xcode repeatedly; gitignored and included only by `Debug.xcconfig`):
   ```xcconfig
   LOUDMOUTH_PROTECTION_ENV = local
   LOUDMOUTH_API_URL = http:/$()/127.0.0.1:3001
   ```
   For a physical iPhone on the same Wi-Fi network, replace `127.0.0.1` with your Mac's LAN IP (`ifconfig | grep 'inet '`).
2. **Xcode scheme environment variable** (no rebuild needed): in **Product → Scheme → Edit Scheme… → Run → Arguments → Environment Variables**, set `LOUDMOUTH_LOCAL_API_URL` to `http://127.0.0.1:3001` (Simulator) or `http://<Mac-LAN-IP>:3001` (device).
3. **Command-line `xcodebuild` override**:
   ```sh
   xcodebuild -project ios/Loudmouth.xcodeproj -scheme Loudmouth -configuration Debug \
     -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO \
     LOUDMOUTH_PROTECTION_ENV=local 'LOUDMOUTH_API_URL=http:/$()/127.0.0.1:3001' build
   ```

## Bundle identifiers and signing

The checked-in target's production bundle identifier is `com.fightinjoe.Loudmouth`, with development team `YK882Y8382` (`ios/Loudmouth.xcodeproj/project.pbxproj`). These are target settings, not proof of an Apple or Firebase registration or of signing access. Staging needs a separately registered bundle and Firebase project: override `PRODUCT_BUNDLE_IDENTIFIER` and supply the matching `LOUDMOUTH_FIREBASE_BUNDLE_ID`. The app refuses the production bundle in staging and any other bundle in production.

## App Attest and the debug provider

`ios/Loudmouth/Loudmouth.entitlements` sets `com.apple.developer.devicecheck.appattest-environment` to `production`. Release and TestFlight builds use App Attest only. Only a `DEBUG` build configured for staging can opt into the App Check debug provider with `LOUDMOUTH_APP_CHECK_DEBUG=YES`; register a locally generated debug token only in the nonproduction Firebase project. Simulator and debug-provider results are not App Attest evidence.

## Firebase SDK

FirebaseCore, FirebaseAuth and FirebaseAppCheck are pinned to exactly 12.5.0 (Swift tools 6.0) at revision `793b67f4652e1a39d03fab6650033768afe6d15e`: [release](https://github.com/firebase/firebase-ios-sdk/releases/tag/12.5.0), [tag metadata](https://api.github.com/repos/firebase/firebase-ios-sdk/git/ref/tags/12.5.0), [package manifest](https://github.com/firebase/firebase-ios-sdk/blob/12.5.0/Package.swift). The 13.1.1 manifest requires Xcode 26.2 and Swift 6.2.3; the pin avoids imposing that toolchain migration. No Analytics or client Firestore product is linked.

The transitive pins are in `ios/Loudmouth.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved` (v2 format). Firebase's package-wide dependency graph puts Analytics- and Firestore-related pins in that lockfile; their presence does not add those products to the app.

## Known gaps

- The pins were resolved with the Swift command-line resolver, not Xcode ([local verification record](../evals/results/2026-11-04-api-protection-local-verification.md)). The app target compiles cleanly with Xcode 26.3 for the iOS Simulator in both `Debug` (default empty inputs and `local` API overrides) and `Release` configurations (checked 2026-12-12); no signed device build has been made.
- With empty build inputs the built Info.plist carries the HatchPhrase display name, the staging environment and every `Loudmouth*` key with no `$(` left; that real input values land in it is unconfirmed until a build with an environment's values.
- Only `ios/LoudmouthCore` has tests; SwiftUI views, SwiftData persistence and `PhrasebookAPI` are verified only by running the app.
