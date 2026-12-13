---
kind: ledger
status: current
summary: "Launch: Antsy Aphid, the first public launch: web and iOS client work, API protection, staging, monitoring and generation reliability, the launch plan, and business model and positioning, sensitive contexts, privacy and naming; plus dated notes on changes of direction."
verified: 2026-12-10
statuses: [open, in-progress, blocked, done]
---

# Launch: Antsy Aphid

The first public launch: everything that must be done before HatchPhrase is open to the public. Every row gates the launch; work that can ship after it goes to the [backlog](backlog.md). Production deployment state is owned by [API deployment](../api/deployment.md#production). Naming, sections and the release notes written at the end follow [launch milestones](../wiki.md#launch-milestones).

| Section | Open | In progress | Blocked | Done |
|---|---|---|---|---|
| Client › Web | 3 | 0 | 0 | 8 |
| API + Server › Admission control | 7 | 5 | 0 | 13 |
| API + Server › Robustness | 0 | 3 | 0 | 3 |
| API + Server › Staging environment | 0 | 0 | 0 | 4 |
| API + Server › Monitoring | 1 | 3 | 0 | 3 |
| API + Server › Generation reliability | 1 | 0 | 0 | 4 |
| Launch | 0 | 0 | 0 | 3 |
| Product + legal › Privacy | 1 | 1 | 0 | 3 |
| Product + legal › Name | 0 | 0 | 0 | 2 |
| Product + legal › Sensitive contexts | 0 | 0 | 0 | 1 |
| **Total** | **13** | **12** | **0** | **44** |

## Client

### Web

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-15 | open | Protected generation with real reCAPTCHA Enterprise on desktop, physical iPhone Safari and the installed PWA | [details](antsy-aphid/api-protection.md) |
| 2026-11-12 | open | VoiceOver, enlarged-text and thumb-reach checks on physical phones | [details](antsy-aphid/accessibility-pass.md) |
| 2026-11-12 | open | Check iOS Safari gesture conflicts with long press and swipes | [details](antsy-aphid/accessibility-pass.md) |
| 2026-11-29 | done | ~~Rename the web app to HatchPhrase: page title, PWA manifest name and short name, navigation heading~~ | [details](antsy-aphid/name-trademark.md) |
| 2026-11-29 | done | ~~Load the Firebase SDK on the first generation request instead of bundling it in the entry chunk~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-29 | done | ~~Fix web failure handling: gateway-generated 401, 403 and 504 read as connection loss, silent title and image failures, no allowance warning on 5xx, Try again enabled during Retry-After~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-29 | done | ~~Harden the web request layer: refuse redirects on API POSTs and reject trailing-dot local hostnames in production configuration~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-29 | done | ~~Request persistent storage and handle a refusal~~ | [details](antsy-aphid/library-durability.md) |
| 2026-11-29 | done | ~~Decide and ship the install-to-home-screen and backup-reminder prompts~~ | [details](antsy-aphid/library-durability.md) |
| 2026-11-26 | done | ~~Give each environment's web build its six online-generation inputs (operator settings files plus the gateway; Vercel retired)~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | done | ~~Make web CI pass with the build gate: synthetic online-generation inputs for the e2e build and stubbed identity in the Storybook journeys~~ | [details](antsy-aphid/api-protection.md) |

### iOS

| Date | Status | Description | Details |
|---|---|---|---|

## API + Server

### Admission control

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-01 | open | Verify provider prices again and redeploy both environments before the sessions start, so that the pricing verification (30 days, now ending about 2026-12-26) lasts past 2026-12-27 | [details](antsy-aphid/api-protection.md) |
| 2026-11-30 | open | Accept the 2026-11-30 admission and server changes in protected staging: deploy without `--function`, settlement before the response, gateway size and gzip limits, route body limits against real clients, and the operator commands against real Firestore | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | open | Compare the three provider calls admitted per topic per stage with observed retry rates (`llm_call` events) once protected staging has traffic | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | open | Measure the real cost of a six-topic creation and replace the worst-case reserve estimate (bytes counted as tokens, full output cap, 1.25 margin) with a bound based on it | [details](antsy-aphid/api-protection.md) |
| 2026-11-27 | in-progress | Deploy the private runtime and JWT gateway to protected staging and re-audit every hostname, revision and IAM grant | [details](antsy-aphid/api-protection.md) |
| 2026-11-27 | in-progress | Protected staging acceptance on every route with real SDK tokens: rejected evidence causes no provider work | [details](antsy-aphid/api-protection.md) |
| 2026-12-11 | open | One full scripted staging acceptance run (`staging-acceptance.js run`) at the API commit the sessions start with, the forced alert delivered; the 6 to 8 hour window is dropped for the alpha (owner, 2026-12-10) | [details](antsy-aphid/api-protection.md) |
| 2026-11-15 | open | Release the protected web build alone, re-audit every hostname, then resume admission | [details](antsy-aphid/api-protection.md) |
| 2026-11-15 | in-progress | Caller authentication at the gateway | [details](antsy-aphid/api-protection.md) |
| 2026-11-15 | in-progress | Anonymous per-caller quotas | [details](antsy-aphid/api-protection.md) |
| 2026-11-15 | in-progress | Global concurrency and spend limits | [details](antsy-aphid/api-protection.md) |
| 2026-11-12 | open | Verify what the deployed gateway and Cloud Run service expose | [details](antsy-aphid/api-protection.md) |
| 2026-12-10 | done | ~~Review the alpha limits against the creation flow and apply them in staging and production: shared dollar ceilings, global and per-caller concurrency, route weights and the per-caller daily allowance~~ | [details](antsy-aphid/api-protection.md) |
| 2026-12-10 | done | ~~Remove manual reconciliation: settlement always releases concurrency, crashed reservations stop counting after their lease, unknown provider calls settle at a per-call bound, and the admission reserve is sized from the actual request~~ | [details](antsy-aphid/api-protection.md) |
| 2026-12-10 | done | ~~Add an npm script for the Firestore emulator ledger suite, re-run it on the merged code, and run the API tests in CI~~ | [details](antsy-aphid/api-protection.md) |
| 2026-12-10 | done | ~~Provision separate nonproduction and production Firebase projects: app registrations, anonymous Auth, reCAPTCHA Enterprise keys and the Firestore ledger database~~ | [details](antsy-aphid/api-protection.md) |
| 2026-12-08 | done | ~~Audit housekeeping: pin `firebase-admin`, decide `allowScripts` for the Firebase packages~~ | [details](antsy-aphid/api-protection.md) |
| 2026-12-02 | done | ~~Write the scripted staging acceptance run under `scripts/`: every route with real tokens, the rejection cases, 20 simultaneous requests and the uncertain-reservation drill~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-27 | done | ~~Pause or retire the unauthenticated production path and the old service identity's privileges~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-27 | done | ~~Verify provider prices and the image reserve, then record the pricing verification date~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-21 | done | ~~Decide how admission budgets the rate-limit fallback for English generation~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | done | ~~Operator recovery: show reservation IDs in `status` and settlement logs, add a command that clears overshoot, and guard `reconcile` against running reservations~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | done | ~~Detect and release a reservation that commits after the 4.5-second admission timeout~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | done | ~~Keep CPU allocated for post-response settlement in `api/deploy.sh`, or settle before responding~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | done | ~~Give local development a working path under admission: without a Firebase project every request, including OPTIONS, returns 503~~ | [details](antsy-aphid/api-protection.md) |

### Robustness

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-15 | in-progress | Request size and rate bounds on every route | [details](antsy-aphid/api-protection.md) |
| 2026-11-15 | in-progress | Bounded fan-out per request | [details](antsy-aphid/api-protection.md) |
| 2026-11-15 | in-progress | Defined behavior when provider capacity or the spend limit runs out | [details](antsy-aphid/api-protection.md) |
| 2026-12-08 | done | ~~Set Cloud Run `--memory` and `--concurrency` explicitly in `api/deploy.sh` and size them against the per-route body limits~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-17 | done | ~~Enforce the 64 KiB body limit before the Functions Framework parses the body, and answer malformed JSON with the controlled error contract~~ | [details](antsy-aphid/api-protection.md) |
| 2026-11-15 | done | ~~Stop logging learner seeds, raw provider output and error text by default~~ | [details](antsy-aphid/api-protection.md) |

### Staging environment

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-27 | done | ~~Provision `daw-loudmouth-production` and shut down `fightinjoe-loudmouth` after the protected release~~ | [details](antsy-aphid/production-project.md) |
| 2026-11-27 | done | ~~Staging Cloud Run service and API Gateway, deployable with `api/deploy.sh`~~ | [details](antsy-aphid/staging-environment.md) |
| 2026-11-27 | done | ~~Staging web build pointed at the staging gateway~~ | [details](antsy-aphid/staging-environment.md) |
| 2026-11-19 | done | ~~Release procedure that deploys and checks staging before production~~ | [details](antsy-aphid/staging-environment.md) |

### Monitoring

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-10 | in-progress | Alert on pricing verification nearing its 30-day expiry | [details](antsy-aphid/monitoring.md) |
| 2026-12-10 | in-progress | Provision the admission alerts and cloud-invoice budget alert in production, provision staging again to delete the retired minute monitor, and confirm delivery to the notification channel | [details](antsy-aphid/monitoring.md) |
| 2026-12-10 | in-progress | Error-rate and spend alerts, fired in a test | [details](antsy-aphid/monitoring.md) |
| 2026-11-12 | open | Budget caps or alerts in the OpenRouter and Google Cloud accounts | [details](antsy-aphid/monitoring.md) |
| 2026-12-10 | done | ~~Name the budget, privacy and incident owners~~ | [details](antsy-aphid/monitoring.md) |
| 2026-12-08 | done | ~~Log daily and monthly budget use with each accepted admission, point the 50% and 80% alerts at it and retire the minute monitor job~~ | [details](antsy-aphid/monitoring.md) |
| 2026-12-02 | done | ~~Add 100% daily and monthly admission alerts to the monitoring provisioning, which defines 50% and 80% only~~ | [details](antsy-aphid/monitoring.md) |

### Generation reliability

Non-prompt API work that makes `/phrasebook` English generation (DeepSeek v4.1 Flash through OpenRouter, `api/src/llms/openrouter.js`) valid, tolerant and fast enough for production. The endpoint behavior these items change is specified in [POST /phrasebook](../api/phrasebook.md).

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-13 | open | Verify the latency and JSON fixes in production (fixes deployed 2026-11-13) | [details](antsy-aphid/production-verification.md) |
| 2026-11-13 | done | ~~Repair partially invalid English replies: drop, merge or flag broken items, retry only for unusable sections~~ | [details](antsy-aphid/reply-repair.md) |
| 2026-11-13 | done | ~~Route English generation by provider performance through OpenRouter~~ | [details](antsy-aphid/provider-routing.md) |
| 2026-11-13 | done | ~~Tolerate and flag count overruns in English generation~~ | [details](antsy-aphid/count-overruns.md) |
| 2026-11-13 | done | ~~Enforce valid JSON for English generation~~ | [details](antsy-aphid/valid-json.md) |

## Launch

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-11 | done | ~~Write the rollout and rollback steps~~ | [details](antsy-aphid/launch-plan.md) |
| 2026-12-11 | done | ~~Owner approves the launch plan, and the work it creates becomes rows on this page~~ | [details](antsy-aphid/launch-plan.md) |
| 2026-11-12 | done | ~~Choose which clients ship, in what order, and to which first users~~ | [details](antsy-aphid/launch-plan.md) |

## Product + legal

### Business model and positioning

| Date | Status | Description | Details |
|---|---|---|---|

### Privacy

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-09 | in-progress | Delete anonymous users unused for 30 days: client signs in again, daily cleanup job provisioned and dry-run in staging and production (2026-12-10); release the client | [details](antsy-aphid/privacy.md) |
| 2026-11-12 | open | Publish the policy at a stable URL linked from the web app | [details](antsy-aphid/privacy.md) |
| 2026-12-08 | done | ~~Check the policy against the providers' data-retention terms~~ | [details](antsy-aphid/privacy.md) |
| 2026-12-02 | done | ~~Cover the anonymous Firebase identity, App Check and reCAPTCHA signals and the admission ledger in the policy~~ | [details](antsy-aphid/privacy.md) |
| 2026-12-02 | done | ~~Write the privacy policy: on-device library, generation off the device by us and third-party AI services, no other data shared~~ | [details](antsy-aphid/privacy.md) |

### Name

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-27 | done | ~~Trademark search in launch markets, plus App Store and domain availability~~ | [details](antsy-aphid/name-trademark.md) |
| 2026-11-27 | done | ~~Choose the final name and log it in decisions~~ | [details](antsy-aphid/name-trademark.md) |

### Sensitive contexts

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-02 | done | ~~Give safety-critical situations (allergies, medical) a minimal treatment before launch, such as a notice to check those phrases with a native speaker~~ | [details](antsy-aphid/sensitive-contexts.md) |

## Notes

- 2026-12-11: The owner approved the [launch plan](antsy-aphid/launch-plan.md), now a record of this milestone; it replaces the 2026-11-04 coordinated-release policy for this launch. Because use is very low and the app keeps changing up to the first session, every Antsy Aphid release accepts itself (`release.js --auto-accept`): staging after a smoke test of every route, production after verification; the 6 to 8 hour acceptance window is dropped. The owner approved the privacy notice wording.
- 2026-12-10: The owner made Antsy Aphid an alpha: testers get no guarantee that their phrasebooks stay available and there is no compatibility freeze; data guarantees belong to the beta, a future launch, so the eviction check and the compatibility freeze moved to [Launch: Busy Beetle](busy-beetle.md#web). The alpha limits are $10 a day and $50 a month (was $200), applied in both environments. The owner is the only budget, privacy and incident owner; alerts go to `prod@doubleaw.llc` and `staging@doubleaw.llc`. The [launch plan](antsy-aphid/launch-plan.md) was revised with these notes.
- 2026-12-08: The owner retired the minute monitor job after the first week's staging bill showed it cost about $1.55 a day ([decision](../decisions/2026-12-08-retire-minute-monitor.md)). The API now logs budget use on each admission; the "Monitor missing" and "Uncertain reservations" alerts are gone. The staging scheduler is paused until monitoring is provisioned again.
- 2026-12-03: The owner moved the UXR sessions one week, to 2026-12-13 through 2026-12-27, and approved a ledger change before the launch: settlement always releases concurrency, crashed reservations stop counting after their lease, unknown provider calls settle at a per-call bound without an operator, and the admission reserve is sized from the actual request. The first scripted staging run (2026-12-03) showed two provider timeouts holding half the global slots until a manual reconcile.
- 2026-11-30: The owner chose a web-only launch to the first ten people by private link, with the owner alone deciding to stop generation; the iOS app and store listings are not part of Antsy Aphid. The launch supports the owner's 1:1 UXR sessions with trusted testers from 2026-12-06 to 2026-12-20, on the production URL, under a compatibility freeze. The [draft launch plan](antsy-aphid/launch-plan.md) awaits approval; until then the coordinated-release policy of the 2026-11-15 note stands. The rows only the next launch needs moved to [Launch: Busy Beetle](busy-beetle.md) on 2026-12-01: the iOS and store rows and the business model, plus free-text abuse, the load and abuse test and dashboards.
- 2026-11-15: The API protection baseline is in the repository, undeployed. The rows it implements are in progress until it is deployed and accepted in protected staging, and the provisioning, acceptance and release steps from its plan became rows. Its 2026-11-04 release policy (protected web and migrated native clients together, production generation paused until then) predates the 2026-11-13 web launch and awaits the owner's confirmation ([open questions](antsy-aphid/api-protection.md#open-questions)).
- 2026-11-14: The public-launch milestone became Launch: Antsy Aphid, split into sections whose rows are concrete tasks; the generation-reliability milestone became its Generation reliability subsection. Every row gates the launch; later work goes to the backlog (owner decisions).
