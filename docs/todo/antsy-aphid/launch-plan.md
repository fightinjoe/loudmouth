---
kind: record
status: current
summary: "The approved Antsy Aphid launch plan: an alpha, web only, on the production URL for the owner's trusted testers and their 1:1 UXR sessions (2026-12-13 to 2026-12-27), with no data guarantees and no compatibility freeze; alpha limits, owners and alerts, the cut line, automatic release acceptance, stop triggers and rollback."
verified: 2026-12-11
---

# Production launch plan

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** a written plan for the launch: which clients ship and in what order, who the first users are, rollout steps and rollback. Every row of the milestone gates the launch, and work that can ship later goes to the [backlog](../backlog.md) (owner decision, 2026-11-14).
- **Why:** owner request, 2026-11-12. The v4 web and API were live from 2026-11-13, but no page defined what "launched" means. A schedule for an invited beta prepared 2026-11-04 was not approved ([beta delivery plan](../../proposals/beta-delivery-plan.md)).
- **Done when:** the plan exists, the owner has approved it, and the work it creates is on this milestone. Done: drafted 2026-11-30, revised with the owner's notes and approved on 2026-12-10, and published here on 2026-12-11. It supersedes the release policy of the 2026-11-04 [protection decision](../../decisions/2026-11-04-api-protection.md#decision) (production generation paused until protected web and migrated native clients pass together) for this launch.

## Decisions (owner, 2026-11-30 and 2026-12-10)

1. **Purpose: an alpha.** Antsy Aphid is an alpha launch that supports the owner's 1:1 user research (UXR) sessions with trusted testers, from Sunday 2026-12-13 to Sunday 2026-12-27 (moved one week on 2026-12-03, owner). The testers are the first people to use the app.
2. **No data guarantees.** Testers get no guarantee that their phrasebooks stay available: a browser can evict the library, and a later build can stop opening it. Data guarantees belong to the beta, a future launch (owner, 2026-12-10).
3. **Clients: web only.** The protected web app (the PWA) ships. The iOS app, the App Store, TestFlight and any Android shell belong to a future launch.
4. **Where testers live: the production URL** (`https://daw-loudmouth-production.web.app`). The owner chose this over a second Hosting site, which would freeze only the web bundle while it still called the same API, admission ledger and reCAPTCHA key.
5. **No compatibility freeze.** Production web deploys may change the IndexedDB schema, the library backup or stored-record shapes during the sessions without a migration. A compatibility freeze belongs to the beta (owner, 2026-12-10). Each session records the commit shown in `release.json`, so findings can be tied to the build.
6. **Testers are free users.** Pricing is out of this launch.
7. **Access.** A leaked URL is acceptable: the [alpha limits](#alpha-limits) bound illicit use. The owner alone decides to stop generation (`pause`); the owner's LLC has one person, so there is no backup owner.
8. **Feedback** comes through the 1:1 sessions; the owner does not expect prolonged use.

## Alpha limits

Set by the owner on 2026-12-10, in both staging and production (`DEFAULT_CONTROL` in `api/src/protection/ledger.js`; applied to an existing environment with `protection-admin.js apply-limits`, [control and recovery](../../api/admission-control.md#control-and-recovery)):

| Limit | Value |
|---|---|
| Daily ceiling, all callers | $10 per UTC day |
| Monthly ceiling, all callers | $50 per UTC month |
| Requests at a time, all callers | 4 |
| Requests at a time, each caller | 4 |
| Daily allowance, each caller | 300 weight units (three to four six-topic creations) |

One caller can hold all four global slots during a creation, which suits 1:1 sessions. What a creation reserves and costs is in [reserve and limit assumptions](api-protection.md#reserve-and-limit-assumptions).

## Owners and alerts

The owner is the budget, privacy and incident owner, with no backup, and alerts go by email to one address per environment ([owners and alerts](../../api/operations.md#owners-and-alerts), owner 2026-12-10). Each address must receive a test notification before monitoring is provisioned ([monitoring](../../api/environment-setup.md#monitoring-alerts-and-invoice-budget)).

## Cut line

The classification of every row of the milestone, first made on 2026-11-30 and revised on 2026-12-10. **Gate** rows must be done before 2026-12-13. **During** rows are non-breaking and can ship in the window. **After** rows are needed before a wider audience but not for testers. **Out** rows leave this milestone for a future launch or the backlog; on 2026-12-01 they moved to [Launch: Busy Beetle](../busy-beetle.md), except the Travelwolf comparison, which moved with its record.

**Gate**

- Web: real reCAPTCHA protected generation on desktop, physical iPhone Safari and the installed PWA; check iOS Safari gesture conflicts. Done on 2026-11-29: the rename to HatchPhrase, lazy Firebase loading, failure handling, request hardening, persistent storage and the install and backup prompts.
- API admission: re-audit hostnames, revisions and grants; verify what the gateway and Cloud Run expose; protected staging acceptance on every route (wrong-project, wrong-app and expired tokens, failure scenarios); acceptance of the 2026-11-30 changes; one full scripted staging acceptance run at the API commit the sessions start with (the 6 to 8 hour window is dropped for the alpha, owner 2026-12-10); the alpha limits applied; release the web alone and resume admission; close the in-progress rows (authentication, quotas, limits, request bounds, fan-out, exhausted-capacity behavior) by that acceptance. Done: the emulator suite in CI, Cloud Run `--memory` and `--concurrency`, settlement without an operator.
- Monitoring: the alerts and invoice budget with confirmed delivery to the addresses above; an alert on failed generation, fired in a test; budget caps in OpenRouter and Google Cloud; an alert on pricing expiry. Done: the 100% admission alert.
- Privacy and safety: a short privacy policy at a stable URL linked from the web app, covering what testers send, that it goes to us and to third-party AI services (not named, owner 2026-12-01: [privacy](privacy.md)), the anonymous identity and its deletion after 30 days unused; checked against provider retention terms; a minimal notice for allergy and medical situations.
- Launch: this plan approved.
- Calendar: pricing was verified on 2026-11-26 and 2026-11-27 and `PRICING_VERIFIED_AT` expires after 30 days, about 2026-12-26, inside the sessions; then every request returns 503. Verify again and redeploy both environments before the sessions start, so the verification lasts until after 2026-12-27.

**During**

- Accessibility checks on physical phones (VoiceOver, enlarged text, thumb reach); compare observed retry rates with the three-calls assumption; measure the real cost of a six-topic creation and replace the reserve estimate; verify latency and JSON fixes on live traffic.

**After** (moved to [Launch: Busy Beetle](../busy-beetle.md))

- Free-text abuse of image prompts; the load and abuse test against staging; dashboards.

**Out** (a future launch)

- Every [Client › iOS](../busy-beetle.md#ios) row, App Attest and the native build inputs, the web-and-native paired release wording, the App Store and Google Play listing name, and the App Store privacy details (moved 2026-12-01).
- Business model and positioning: channels, growth strategy, pricing, the demo phrasebook count, the paid fair-use cap, more languages, the web and iOS relationship (moved 2026-12-01).
- Data guarantees, for the beta (owner, 2026-12-10): the library eviction check on iOS Safari and the durability guarantees, and the compatibility freeze with its library compatibility fixture.

**Schedule risk.** Acceptance is per commit: the release script requires staging accepted at the exact commit it releases. During the alpha, releases accept themselves (below), so a change costs one staging and one production release, with no browser check.

## Rollout

1. **Automatic acceptance** (owner, 2026-12-10). Usage is very low and the owner changes the app up to the first session, so every Antsy Aphid release runs with `--auto-accept` ([automatic acceptance](../../api/deployment.md#releasing)): staging is accepted when its smoke test passes (every route with real tokens), production when its deployment verified and its web is live. No browser check is required. The full scripted staging run is needed once at the API commit the sessions start with, and again only after an API change.
2. **Release.** Run the [release procedure](../../api/deployment.md#releasing) (`api/scripts/release.js staging --auto-accept`, then `production --auto-accept`, skill `ajw_release`). Admission is paused for each deployment and resumed by the script once verification passes.
3. **Admission on.** Admission stays on through the sessions; the owner pauses it only for a [stop trigger](#alerts-and-stop-triggers).
4. **Sessions.** The owner shares the link with each tester at their session. There are no batches: each session is watched live. Testers are told that the app is an alpha, that their phrasebooks may be lost, and that a library made in Safari does not appear in the Home Screen app.
5. **After 2026-12-27.** Widening beyond the testers is not part of Antsy Aphid; it needs the growth decisions in [business model step 4](../busy-beetle/business-model.md#step-4-growth-strategy).

## Alerts and stop triggers

Alerts fire at 50%, 80% and 100% of the daily and monthly ceilings, on every failed generation (at most one email in 5 minutes), and when the pricing verification has 7 days or fewer left. A spend threshold alone does not pause generation: at 100% admission already refuses new work, so a pause adds nothing there, and the earlier alerts are for the owner to look.

The owner runs `pause` (`node scripts/protection-admin.js pause`) when:

- spend or an alert cannot be explained at once;
- a request without valid evidence causes provider work;
- learner text appears in a log;
- a reservation stays uncertain and `reconcile` cannot settle it.

`pause` stops new work at once and keeps quotas enforced; running work finishes.

## Rollback

The release script's rollback is the plan: [rollback](../../api/deployment.md#rollback). In short: `pause`, return Cloud Run traffic and the gateway to the last verified revision and config, roll the web back in Firebase Hosting, then `resume`. Never roll back by disabling authentication or checks. A rollback does not change a library, which lives on the learner's device; a web rollback to a build that cannot read a newer library is acceptable in the alpha.

## Admission between releases

Both environments are paused today (owner, 2026-12-01), and their limits are equal. A release resumes admission in the environment it deploys, so staging stays on after an `--auto-accept` release until the owner pauses it; production stays on from its release through the sessions.
