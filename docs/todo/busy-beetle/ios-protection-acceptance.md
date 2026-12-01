---
kind: record
status: current
summary: Register the iOS apps, supply the protection build inputs, and accept App Attest, token refresh and unsupported-device denial on a physical device and TestFlight.
verified: 2026-12-01
---

# iOS protection build and device acceptance

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** make the ported iOS app work against the protected API, then accept it on a device: register the staging bundle and Firebase iOS apps, supply the protection build inputs, build with full Xcode, confirm the build inputs and the HatchPhrase display name reach the built app, and verify fresh and persisted anonymous identity, App Attest and token refresh, unsupported-device denial, no debug bypass in a release build, all five migrated route flows, cancellation and error UX, and saved content staying available while verification is unavailable. The display name is set through `INFOPLIST_KEY_CFBundleDisplayName` ([name record](../antsy-aphid/name-trademark.md)).
- **Why:** Moved from Launch: Antsy Aphid on 2026-11-30: the owner chose a web-only launch for the first trusted testers (see [launch plan](../../proposals/antsy-aphid-launch-plan.md)), so no native client ships then. The protection design still requires native acceptance before any iOS release ([API protection](../antsy-aphid/api-protection.md)).
- **Done when:** A physical device and TestFlight build complete every migrated flow with tokens, unsupported devices keep saved reading and review but cannot generate, and [iOS development](../../ios/development.md) and the [iOS architecture](../../ios/architecture.md) describe the result.

## State

The ported app sends all five routes through the native request layer ([protected requests](../../ios/architecture.md#protected-requests)), but it has not been built with full Xcode or run ([iOS port](ios-port.md)); already-installed clients must update rather than receive a public legacy exception. Acceptance is blocked on a verified Firebase project and app registration with anonymous Auth and App Check configured, a separately registered staging bundle, Apple team and provisioning access, a build of the port, a physical supported device and TestFlight distribution ([build inputs](../../ios/development.md)).

With full Xcode installed and selected, resolve dependencies and build once. Then verify on a physical device: fresh and persisted anonymous identity, App Attest and token refresh, unsupported-device denial, no debug bypass in a release build, all five migrated route flows, cancellation and error UX, and saved-content availability while verification is unavailable.

**Build inputs.** Xcode probably drops custom `INFOPLIST_KEY_*` settings it does not know, so the runtime configuration keys moved to the partial plist `ios/Config/Info.plist` (`INFOPLIST_FILE`, merged with the generated one), which takes their values from `ios/Config/Protection.xcconfig`. Unconfirmed until a full-Xcode build: run `plutil -p` on the built app's `Info.plist` and check that every `Loudmouth*` key holds its value and no `$(` remains, otherwise `APIConfiguration.load()` in `ios/Loudmouth/Services/APIIdentity.swift` throws and Firebase is never configured. App Check token auto-refresh is off (`FirebaseAppCheckTokenAutoRefreshEnabled` in the plist; the code no longer enables it), so tokens refresh only on an explicit action; confirm on a device that this does not break long sessions.
