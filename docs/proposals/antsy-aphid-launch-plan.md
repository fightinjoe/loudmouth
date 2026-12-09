---
kind: proposal
status: proposal
summary: "Proposed launch plan for Antsy Aphid: a web-only release on the production URL for the owner's trusted testers and their 1:1 UXR sessions (2026-12-13 to 2026-12-27), a compatibility freeze during the sessions, the cut line between gates, work that can ship during the sessions and work that leaves the milestone, plus stop triggers and rollback. Not approved."
verified: 2026-12-03
---

# Antsy Aphid launch plan

Drafted 2026-11-30 for the [launch plan todo](../todo/antsy-aphid/launch-plan.md) from the owner's choices. Anything marked **proposed** is the agent's suggestion and needs the owner's answer. Until the owner approves this page it adopts nothing: the rows of [Launch: Antsy Aphid](../todo/antsy-aphid.md) still describe the milestone, and the 2026-11-04 [protection decision](../decisions/2026-11-04-api-protection.md#decision) (production generation paused until protected web and migrated native clients pass together) still stands.

## Decisions (owner, 2026-11-30)

1. **Purpose.** Antsy Aphid is the launch that supports the owner's 1:1 user research (UXR) sessions with trusted testers, from Sunday 2026-12-13 to Sunday 2026-12-27 (moved one week on 2026-12-03, owner; first planned for 2026-12-06 to 2026-12-20). The testers are the first people to use the app, and many of them have trips coming up, so their phrasebooks and access must not be taken away.
2. **Clients: web only.** The protected web app (the PWA) ships. The iOS app, the App Store, TestFlight and any Android shell are not part of Antsy Aphid and belong to the next launch.
3. **Where testers live: the production URL** (`https://daw-loudmouth-production.web.app`). The owner chose this over a second Hosting site, because a second site would freeze only the web bundle (it would still call the same API, admission ledger and reCAPTCHA key) and would put testers' libraries on a URL they would later have to leave (the library lives in the browser's IndexedDB `loudmouth-topic-v4`, which belongs to one origin; moving takes a manual backup and restore).
4. **Compatibility freeze** from 2026-12-13 until the sessions end: no change to the IndexedDB schema or the backup format without a forward migration, and no breaking change to an API contract. Bug fixes and copy changes may ship. The freeze is in [compatibility rules](#compatibility-freeze) below.
5. **Testers are free users.** Pricing is out of this launch.
6. **Access.** A leaked URL is acceptable: the spend ceilings in [API protection](../api-design.md#api-protection) bound illicit use. The owner alone decides to stop generation (`pause`); there is no backup owner.
7. **Feedback** comes through the 1:1 sessions; the owner does not expect prolonged use.

## Compatibility freeze

Why it needs rules: the web app is an auto-updating PWA, so every production web deploy reaches every tester's installed app, and the library has no migration path (startup "does not read, migrate or delete old databases", [card schema](../card-schema.md)). So from 2026-12-13:

- A change to the IndexedDB schema, the library backup (`LIBRARY_SCHEMA_VERSION`) or a stored-record shape ships only with a forward migration and a test that opens a library saved by the 2026-12-13 build ([library compatibility test](../web/library-test-data.md#library-compatibility-test)).
- An API change keeps every request and response shape the 2026-12-13 web build uses: additions only, or a new `schemaVersion` that the API accepts alongside the old one.
- A production web deploy during the sessions is allowed only for fixes and copy. Visible interface changes ship between sessions, and each session records the commit shown in `release.json`, so findings can be tied to the build.
- The business model for the next launch is built on staging. It does not remove what testers hold: their libraries are local and reading and review need no server. What generation access testers keep when pricing arrives is a decision for that launch, not this one.

## Cut line (draft, for the owner)

The classification of every row of the milestone on 2026-11-30. **Gate** rows must be done before 2026-12-13. **During** rows are non-breaking and can ship in the window. **After** rows are needed before the public launch but not for testers. **Out** rows leave this milestone for the next launch or the backlog; the out rows moved to [Launch: Busy Beetle](../todo/busy-beetle.md) on 2026-12-01, except the Travelwolf comparison, which moved with its record.

**Gate**

- Web: real reCAPTCHA protected generation on desktop, physical iPhone Safari and the installed PWA; check eviction on iOS Safari and state the guarantees (testers must be told that a library made in Safari does not carry to a Home Screen web app); check iOS Safari gesture conflicts; the library compatibility test. Already done on 2026-11-29: the rename to HatchPhrase, lazy Firebase loading, failure handling, request hardening, persistent storage and the install and backup prompts.
- API admission: re-audit hostnames, revisions and grants; verify what the gateway and Cloud Run expose; protected staging acceptance on every route (wrong-project, wrong-app and expired tokens, failure scenarios); acceptance of the 2026-11-30 changes; the emulator suite run once (needs Java); the protected staging acceptance window (6 to 8 hours spanning 00:00 UTC, with a scripted run); review the pilot limits against the creation flow; release the web alone and resume admission; close the in-progress rows (authentication, quotas, limits, request bounds, fan-out, exhausted-capacity behavior) by that acceptance; Cloud Run `--memory` and `--concurrency`.
- Monitoring: the alerts and invoice budget with confirmed delivery; the budget, privacy and incident owner named (the owner); an alert fired in a test; budget caps in OpenRouter and Google Cloud; an alert on pricing expiry (the minute monitor and its uncertain-reservation alert were [retired](../decisions/2026-12-08-retire-minute-monitor.md) on 2026-12-08); **new:** a 100% admission alert (the script defines 50% and 80% only).
- Privacy and safety: a short privacy policy at a stable URL linked from the web app, covering what testers send, that it goes to us and to third-party AI services (not named, owner 2026-12-01: [privacy](../todo/antsy-aphid/privacy.md)) and the anonymous identity; checked against provider retention terms; a minimal notice for allergy and medical situations.
- Launch: this plan approved.
- **New, calendar:** pricing was verified on 2026-11-26 and 2026-11-27 and `PRICING_VERIFIED_AT` expires after 30 days, so about 2026-12-26 every request returns 503, which is now inside the sessions. Verify again and redeploy both environments before the sessions start, so the verification lasts until after 2026-12-27.

**During**

- Load the Firebase SDK lazily; harden the request layer (redirects, trailing-dot hostnames); accessibility checks on physical phones; compare observed retry rates with the three-calls assumption; measure the real cost of a six-topic creation and replace the reserve estimate; verify latency and JSON fixes on live traffic; pin `firebase-admin` and the other audit housekeeping; the emulator suite as an npm script and the API tests in CI; the hands-on Travelwolf comparison (it feeds the UXR).

**After** (moved to [Launch: Busy Beetle](../todo/busy-beetle.md))

- Free-text abuse of image prompts; the load and abuse test against staging; dashboards.

**Out** (moved on 2026-12-01; the owner confirmed the list)

- Every [Client › iOS](../todo/busy-beetle.md#ios) row, App Attest and the native build inputs, the web-and-native paired release wording, the App Store and Google Play listing name, and the App Store privacy details.
- Business model and positioning: channels, growth strategy, pricing for the annual plan and trip pass, the demo phrasebook count, the paid fair-use cap, more languages, the web and iOS relationship, the business model page and its decision. Pricing is free for testers.

**Schedule risk.** On 2026-11-30 the web gate rows are open, and the staging acceptance is per commit: the release script requires staging accepted at the exact commit it releases, so a later web change repeats the staging release and acceptance (not the acceptance window, which tests the API). The owner moved the start to 2026-12-13 on 2026-12-03, after the first scripted run showed that provider timeouts hold slots and budget until an operator reconciles them; the ledger change that removes manual reconciliation ships first. The acceptance window then runs at the final commit, and the production release follows it with time for production acceptance and real-device checks.

## Rollout

1. **Staging accepted.** The release commit passes the staging acceptance, then the 6 to 8 hour acceptance window with alerts confirmed.
2. **Production release.** Run the [release procedure](../api/deployment.md#releasing) (`api/scripts/release.js production`, skill `ajw_release`) at the commit staging accepted. Admission stays paused through the deploy, the verification and the production browser acceptance.
3. **Resume.** The owner resumes admission with `resume` after the production acceptance passes, and keeps it on through the sessions.
4. **Sessions.** The owner shares the link with each tester at their session. There are no batches: each session is watched live.
5. **After 2026-12-27.** Widening beyond the testers is not part of Antsy Aphid; it needs the growth decisions in [business model step 4](../todo/busy-beetle/business-model.md#step-4-growth-strategy).

## Alerts and stop triggers

Alerts fire at 50%, 80% and 100% of the daily and monthly ceilings. A spend threshold alone does not pause generation: at 100% admission already refuses new work, so a pause adds nothing there, and the earlier alerts are for the owner to look.

The owner runs `pause` (`node scripts/protection-admin.js pause`) when:

- spend or an alert cannot be explained at once;
- a request without valid evidence causes provider work;
- learner text appears in a log;
- a reservation stays uncertain and `reconcile` cannot settle it.

`pause` stops new work at once and keeps quotas enforced; running work finishes.

## Rollback

The release script's rollback is the plan: [rollback](../api/deployment.md#rollback). In short: `pause`, return Cloud Run traffic and the gateway to the last verified revision and config, roll the web back in Firebase Hosting, then `resume`. Never roll back by disabling authentication or checks. A rollback does not change a library, which lives on the learner's device; the compatibility freeze is what protects it.

## Open questions

- **Cut line.** The owner confirms or changes the gate, during, after and out lists above, and the date to start the sessions if the gate list does not fit.
- **Staging and production admission** are both paused (owner, 2026-12-01). Staging stays paused except when the owner tests; its ceilings ($10 a day, $200 a month) equal production's.
- **Backup owner.** None; if the owner is unavailable nobody can pause except through the ceilings. Accepted by the owner, 2026-11-30.
