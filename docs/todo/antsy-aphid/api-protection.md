---
kind: record
status: current
summary: "Protect the public API for anonymous callers: the baseline is in the repository; provisioning, protected staging acceptance, native acceptance and the coordinated release remain."
verified: 2026-12-02
---

# Protect the API for anonymous users

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** make the API safe to serve anonymous users. Admission control: caller authentication at the gateway, anonymous per-caller quotas, global concurrency and spend limits, and app attestation. Robustness under hostile or careless traffic: request size and rate bounds on every route, bounded fan-out per request, behavior when provider capacity or the spend limit is exhausted, and abuse of free-text inputs such as image prompts. The baseline that does this is in the repository ([API protection](../../api-design.md#api-protection)); what remains is provisioning, deployment to a protected staging environment, acceptance there and on devices, and the release.
- **Why:** the live gateway and Cloud Run service still serve unauthenticated generation ([production state](../../api/deployment.md#production)). Every phrasebook request fans out into several paid model calls, so an open endpoint exposes provider spend. An iOS-only launch does not make the API private. The owner asked for robustness work for anonymous users on 2026-11-12; the design and its reasoning are in the [decision record](../../decisions/2026-11-04-api-protection.md).
- **Done when:** the deployed gateway and backend exposure is verified with no unknown bypass path; missing, forged, expired, wrong-project and wrong-app tokens cannot trigger paid work through any public path; the [pre-release evidence](#pre-release-evidence) below is recorded in the [results ledger](../../evals/results.md); a load or abuse test against protected staging shows quotas and spend limits holding; and [API deployment](../../api/deployment.md#production) describes the protected deployment as live.

## State

In the repository and locally verified on 2026-11-04 ([record](../../evals/results/2026-11-04-api-protection-local-verification.md)): backend identity and App Check verification, atomic Firestore reservations, provider work bounds, operator recovery, web credentials and error handling, the native Firebase request layer with retired actions gated, deployment hardening and monitoring provisioning.

Done since 2026-11-26: the LLC projects `daw-loudmouth-staging` and `daw-loudmouth-production` have Firebase web app registrations, anonymous Auth, score-based reCAPTCHA Enterprise keys, the Firestore ledger, approved access reviews and verified prices. On 2026-11-27 commit `7a1c6af` was released from `main` to staging and then production: the protected runtime, JWT gateway and web are deployed in both and pass `verify-deployment.js` and the browser acceptance on every route with real tokens ([release record](../../evals/results/2026-11-27-protected-release.md), [API deployment](../../api/deployment.md)). Both environments' admission is paused (owner, 2026-12-01; each had no spend that day); staging stays paused except when the owner tests. Production had no customers; the owner released to it because the project was new, then paused its admission again the same day and kept the release policy (owner, 2026-11-27): production generation stays paused until protected web and migrated native clients pass together, after the observation window. The same day the unprotected `fightinjoe-loudmouth` project, with its gateway, service and old service identity, was shut down; its gateway has answered 503 since. Not done: rejection of wrong-project, wrong-app and expired tokens and the failure scenarios in [pre-release evidence](#pre-release-evidence) item 2; no post-deployment re-audit of hostnames, revisions and grants; no iOS app registration, App Attest, full Xcode or signing; no monitoring, owner or notification-channel confirmation; no observation window. The ordered operator procedure, including the console steps no script performs, is the [setup sequence](../../api/environment-setup.md#setup-sequence).

## Phases and gates

Phases are sequential where they share a trust boundary. Observation mode is not protection: keep hard cost controls enabled, limit the observation window, and use staging or controlled access. Never leave a permanent unauthenticated legacy route for old mobile builds. Rollback preserves the spending boundary: pause generation, keep quota enforcement, or revert to the last secure release; disabling authentication is not a rollback.

| Phase | Work | Acceptance gate |
|---|---|---|
| 1. Inventory and decisions | Inspect the deployed gateway, Cloud Run IAM and ingress, alternate URLs, existing Firebase resources, billing plans, traffic and model costs. | Written exposure map, no unknown bypass path, explicit budget and environment ownership |
| 2. Admission foundation | Close direct-access bypasses; provision the backend-only ledger; deploy bounded work, shared quotas and reservations, failure behavior and the kill switch. | Concurrent requests cannot overspend the configured allowance; crashes and outages fail safely; rejected work makes no provider calls |
| 3. Client and token integration | Register apps, configure gateway JWT validation in staging, and run both clients against it. | A real iOS device and Safari/PWA complete all endpoint flows with tokens; forged, wrong-project and expired tokens and spoofed headers fail |
| 4. Compatibility and observation | Align the native API routes ([iOS port](../busy-beetle/ios-port.md)); release capable clients; collect admission metrics in a bounded observation period. | Known supported versions can authenticate; documented unsupported-device behavior; measured failure rate, added latency, assessment volume and cost |
| 5. Enforcement release | Enforce identity and App Check on all generation routes; retire unprotected access; publish the quota and error UX and the operational runbook. | Missing tokens cannot trigger paid work through any public path; older unsupported versions receive a clear update requirement |
| 6. Operate and tune | Review rejection and spending signals; adjust allowances; evaluate replay protection or edge filtering only when justified. | Alerts and kill switch exercised; normal creation fits quotas; burst load and monthly spend stay within the chosen envelopes |

## Pre-release evidence

1. Deterministic tests, real Firestore emulator contention, crash and reconciliation tests, actual malformed and oversize-body behavior of the HTTP server, and gateway and direct-hostname spoofing denial, on the merged code.
2. Every protected route with real nonproduction SDK tokens. Missing, wrong-project, wrong-app and expired evidence must produce zero provider work. Approved-origin preflight must not authenticate a subsequent POST. Exercise pauses, provider failures, ledger outage, disconnect and midnight settlement.
3. Desktop, physical iPhone Safari and the installed PWA. Physical App Attest and TestFlight acceptance moved to [Launch: Busy Beetle](../busy-beetle/ios-protection-acceptance.md).
4. A protected staging acceptance window of 6 to 8 hours that spans 00:00 UTC, run after the scripted acceptance (owner, 2026-11-30; the earlier 48-hour observation came from the unapproved [beta delivery plan](../../proposals/beta-delivery-plan.md) and an idle staging environment shows little). Identity, App Check and hard limits stay on. A script exercises every route with real tokens, the rejection cases, 20 simultaneous requests (decisions within five seconds or a safe rejection), a forced alert whose delivery the owner confirms, and an uncertain reservation that is reconciled after its lease. The window covers one UTC midnight (daily allowance reset and settlement) and at least one App Check token refresh. Zero unauthorized paid calls, lost liabilities or overspends; p50 and p95 admission latency and transaction retries are recorded. A failure delays the release; it does not justify disabling protection. Production's first week of sessions, with alerts on, is its observation; a wider audience needs a longer window with real load.
5. Release the web build, re-audit every hostname, revision and config, then explicitly `resume`. No unauthenticated legacy exception survives. Native clients follow in [Launch: Busy Beetle](../busy-beetle.md).

Scenarios to cover while gathering it:

- Valid web and iOS creation, including title and image side calls and on-demand breakdown.
- Missing, malformed, expired, wrong-project and wrong-app tokens.
- Successful preflight followed by a rejected unauthenticated POST.
- Direct Cloud Run request and forged gateway user-info header.
- Many simultaneous requests by one identity and many identities across multiple instances.
- Identity resets, signup bursts and shared-IP legitimate users.
- Ledger outage, process crash after reservation, partial provider failure and unknown usage cost.
- Client disconnect and ambiguous retry without duplicate billable generation.
- iOS production attestation, unsupported devices, Safari/PWA and blocked verification scripts.
- Budget exhaustion, alert delivery, kill switch and recovery without reopening bypasses.

## Acceptance of the 2026-11-30 changes

The ledger, server and logging changes of 2026-11-30 are tested locally only (the API tests, and the Firestore emulator suite, which passes 19 of 19 since 2026-12-02). Staging must show:

- **Deployment.** Cloud Run builds and starts the service from `api/deploy.sh` without `--function`, `--base-image` still works, and an existing service deployed as a function accepts the new deploy. The `verify-deployment.js` checks pass.
- **Settlement.** Under real traffic no settlement is lost, and the added response time of settling before the response is measured (`durationMs` in `admission_outcome` against `ledger_outcome`). A client disconnect during work still settles.
- **Late commit.** Abandon after a ledger timeout is exercised against real Firestore (injected delay), including that a later commit of the abandoned reservation fails and the weight is refunded.
- **Gateway limits.** How the gateway and Cloud Run treat an oversize body and a gzip body, and that the 400, 413 and 415 responses carry CORS headers through the gateway.
- **Body limits against clients.** `BODY_LIMITS` in `api/src/protection/body.js` are per-route byte limits chosen by estimate; the largest real web and iOS requests for every route must fit, in every supported language.
- **Operator commands.** `status`, `reconcile` (lease and evidence guards) and `clear-overshoot` run against real Firestore, and the monitor's service account can run the open-reservation query.
- **Memory.** One hostile-body run, with `--memory` and `--concurrency` set explicitly in `api/deploy.sh`.
- **Emulator suite.** Done 2026-12-02: `api/src/test/protection-ledger.integration.js` passes 19 of 19 under `firebase emulators:exec` (5 of 5 runs), including the 20-client money race, the abandoned late reserve, the lease guard on `reconcile`, `clear-overshoot` and a real connection outage. It still needs an npm script (see the tests finding below).
- **Contention latency.** The emulator runs contending transactions on the control document one at a time, at about 150 to 280 ms each, so 20 simultaneous reserves end after 3 to 7.5 seconds. Under the production 4.5-second admission timer, most of a 20-way burst was rejected safely with `ADMISSION_UNAVAILABLE` and abandoned (no slot or budget leaked); the code before 2026-11-30 behaved the same. A timed-out reserve kept retrying in the background and could commit more than 15 seconds later; the abandon marker blocked it. The race tests now use a 15-second timer so they test decisions, not emulator speed. Whether real Firestore is fast enough is measured by the acceptance run's 20-simultaneous phase on staging.

## First scripted staging run (2026-12-03)

`api/scripts/staging-acceptance.js run` against staging at `e643259` (the API code of `main` on that day): 97 checks passed and 4 failed, 177 admitted requests, $0.039. Every protection check passed: token and App Check rejections at the gateway and API, direct Cloud Run access, every body case with CORS, each route's body limit and the largest field-valid body per route and language, 40 hostile bodies, every route with real tokens, the kill switch, the caller quota at exactly 150 titles, both late-commit orders, ledger decisions within 5 s (p50 43 ms, p95 1.5 s), and the forced alert, which reached the owner by email with the uncertain-reservations alert. Results: `api/tmp/acceptance/e643259b4bb7-2026-12-03T13-07-24-581Z.json` in the main checkout.

- **Two wrong checks.** The burst check counted all admissions instead of concurrent ones (the logs show never more than 4 at once), and the disconnect check aborted after `/context` had already answered.
- **One real finding.** Two `/phrasebook-title` provider calls hit the 15-second timeout; their reservations stayed uncertain and held 2 of the 4 global slots and their reserve until the owner reconciled them (concurrency released, $0.05 each kept as liability). The owner chose to remove manual reconciliation before the launch (row in admission control).

## Native acceptance

Moved to [Launch: Busy Beetle](../busy-beetle/ios-protection-acceptance.md) (owner, 2026-11-30): the first launch ships the web app only.

## Reserve and limit assumptions

How the limits work is specified in [API protection](../../api-design.md#api-protection): the dollar ceilings and global concurrency are shared by all callers, and each caller has only a concurrency limit and a daily allowance in weight units. The values below are the checked-in ones on 2026-11-27 (`DEFAULT_CONTROL` in `api/src/protection/ledger.js`, `buildWorkPlan` in `api/src/protection/policy.js`, `PRICING` in `api/src/pricing.js`, where DeepSeek is now reserved at its routing cap, [decisions](../../decisions.md)). None has been checked against a measured creation, and together they decide how many learners can create at once. They are to be reviewed before protected staging (owner request, 2026-11-17).

| Limit | Scope | Value | Unit |
|---|---|---|---|
| Daily ceiling | All callers | $10 per UTC day | Reserved plus settled dollars |
| Monthly ceiling | All callers | $200 per UTC month | Reserved plus settled dollars |
| Global concurrency | All callers | 4 | Requests in flight |
| Caller concurrency | Each UID | 4 | Requests in flight |
| Caller daily allowance | Each UID | 300 per UTC day | Route weight |

Route weights: `/phrasebook` 10 per topic, `/context` 10, `/phrasebook-image` 8, `/phrase-breakdown` 5, `/phrasebook-title` 2. A six-topic creation with its side calls is about 80 units, so the allowance is between three and four creations per caller per day.

The reserve for one six-topic `/phrasebook` request, the largest allowed, at the default backends:

| Stage | Calls admitted | Calls reserved for | Reserve per call | Subtotal |
|---|---|---|---|---|
| English generation (DeepSeek, at the $0.25/$0.90 routing cap) | 12 | 6 | about $0.0382 | about $0.23 |
| Generation fallback (Flash Lite) | 6 | 6 | about $0.0543 | about $0.33 |
| Translation (Flash Lite) | 18 | 12 | about $0.0543 | about $0.65 |
| Total with the 1.25 margin | 36 | 24 | | $1.51 |

Assumptions to revisit:

- **Input size.** Each attempt is priced at 131,072 input tokens: the 128 KiB byte bound with every byte counted as a token. A generation prompt built from maximum-length request fields measured about 13 KB on 2026-11-15, so this term overstates input by roughly ten times or more and is most of the reserve.
- **Output size.** Each attempt is priced at the full 6,000-token output cap.
- **Calls.** Three provider calls per topic per stage, shared by rate-limit retries, the generation fallback and the bad-reply retry, is an owner judgment ([decision](../../decisions.md), 2026-11-17). No production data on how often retries happen has been compared with it; every call logs an `llm_call` event.
- **Billable calls.** The reserve covers the calls that can be billed, two per topic per stage at the dearest admitted backends, not every admitted call ([decision](../../decisions.md), 2026-11-26). It rests on a provider 429 being free, which has not been checked against provider terms; a billed 429 could exceed the reserve, which pauses admission.
- **Margin.** The 1.25 multiplier is a judgment, not a measurement.
- **Pool against reserve.** One in-flight six-topic creation holds about a seventh of the $10 daily ceiling ($1.51), so four concurrent creations, the global concurrency limit, hold about three fifths of it until they settle, and one that ends without terminal evidence holds its reserve until an operator reconciles it.
- **Concurrency.** Caller and global concurrency are both four and the web flow starts up to four requests for one topic, so one caller can occupy every global slot.
- **Weights.** Weights are not derived from cost, and a failed request keeps its weight.
- **Actual cost.** No real six-topic creation has been costed under admission. The prices were verified by the owner on 2026-11-26 and 2026-11-27 ([pricing row](../antsy-aphid.md#admission-control)).

## Open questions

- **Closed beta.** Anonymous identity plus App Check admits acceptable app clients, not an invitation list. An invite-only beta needs a server-enforced enrollment mechanism, which the baseline does not have ([beta delivery plan](../../proposals/beta-delivery-plan.md)).

## Known gaps in the baseline

- API logs carry no learner text, provider output or error text since 2026-11-30 ([decision](../../decisions/2026-11-30-content-free-api-logs.md)). Collecting seeds for product insight is a separate channel, still to be designed with the privacy policy.
- Free-text abuse such as prompt injection through image prompts is bounded in size only; attestation and quotas do not address it.

## Audit findings on the merged code

A read-only audit of the baseline after it was merged with `main` (2026-11-15, owner request) found the gaps below. Each has a row on the [ledger](../antsy-aphid.md); none is fixed unless its entry says so. Items marked unconfirmed were read from the code or inferred from platform behavior and not reproduced. The capacity lockouts the same audit found (uncertain reservations never released without an operator, and a single failed settlement leaving a reservation active) are tracked by the reserve and limit rows, not here.

Web:

- **CI.** Fixed. The production build still rejects missing online-generation inputs, which made `npm run test:e2e` fail to build and 8 of the 28 Storybook journeys fail with "Online generation is not configured". The end-to-end build now gets synthetic inputs from `web/app/playwright.config.js` ([build](../../web/development.md#build)), and the journeys use stand-ins for API configuration and identity ([workbench](../../web/development.md#component-workbench-storybook)). `.github/workflows/web-app-ci.yml` needed no change. The first `web-app CI` run with the fix ([44540220004](https://github.com/fightinjoe/loudmouth/actions/runs/44540220004), 2026-11-19, commit `73f7689`) passed every step, including 18 end-to-end tests and 28 Storybook journeys.
- **Hosting.** The web is built and published by `api/scripts/release.js` to each environment's Firebase Hosting site, with its six inputs from the environment's operator settings file and gateway ([API deployment](../../api/deployment.md#releasing)); a build without them fails. The old gateway fallback for `VITE_API_URL` is gone.
- **SDK loading.** Fixed 2026-11-27, not yet released: `web/app/src/js/api-identity.ts` imports Firebase dynamically on the first generation request, so the SDK and the reCAPTCHA loader are no longer in the entry bundle (about 493 KB on 2026-11-15).
- **Failure handling.**
  - Responses the gateway generates itself carry no `Access-Control-Allow-Origin`: confirmed on the staging gateway on 2026-11-27 for the JWT 401 (missing and malformed token), so the browser reports a network error and the client shows "connection was lost". Mitigated 2026-11-27, not yet released: a network failure now invalidates token acquisition, so the next explicit attempt refreshes credentials. The message stays the ambiguous-connection warning, because the browser cannot tell a gateway rejection from a lost connection. API Gateway has no setting that adds headers to its own responses (its CORS options only pass preflight to the backend, [OpenAPI extensions](https://docs.cloud.google.com/api-gateway/docs/oasv2-extensions)). Kept by owner decision, 2026-11-27: readable gateway errors are not worth moving token verification out of the gateway; how errors are shown, logged and diagnosed is [backlog work](../backlog/error-messages.md).
  - `/phrasebook-title` and `/phrasebook-image` failures of every class are silent (`web/app/src/components/creation-panel.ts`, `web/app/src/js/phrasebook-illustration.ts`). Kept by owner decision, 2026-11-27: a failed title falls back to the seed, clamped to two lines wherever it shows, and a failed cover shows no error; a designed fallback cover is [backlog work](../backlog/fallback-cover-image.md).
  - Fixed 2026-11-27, not yet released: readable 500, 502 and 504 responses warn that allowance may have been consumed, as the native client does.
  - Fixed 2026-11-27, not yet released: after a 429 or 503 with Retry-After, creation's **Try again** and the breakdown's **Retry** and **Regenerate** stay disabled for the wait (`web/app/src/js/retry-after.ts`).
- **Request hardening.** Fixed 2026-11-27, not yet released: the API `fetch` uses `redirect: 'manual'` and fails a redirect with `REDIRECT_REFUSED` instead of re-sending the POST and its App Check header, and the production configuration check strips trailing dots, so `localhost.` is rejected.

iOS: the build-input finding moved to [Launch: Busy Beetle](../busy-beetle/ios-protection-acceptance.md).

Admission and operation:

- **Operator recovery.** Fixed in the repository, undeployed, 2026-11-30. `status` lists open reservations with their IDs, settlement and ledger logs carry the ID, `clear-overshoot` clears the flag that blocks `resume`, and `reconcile` refuses a running reservation and weak evidence ([recovery procedure](../../api/deployment.md#recovering-a-stuck-reservation)). The emulator suite was updated but not run (no Java).
- **Late commit.** Fixed in the repository, undeployed, 2026-11-30. A reservation that may have committed after a timeout or client failure is abandoned at zero cost and its weight refunded, and a later commit of it fails. Only the real Firestore emulator can prove the transaction ordering.
- **CPU after response.** Fixed in the repository, undeployed, 2026-11-30, by settling before the response is sent (`holdResponse` in `api/src/index.js`; the owner chose it over `--no-cpu-throttling`). Whether a settlement was ever lost on Cloud Run was not confirmed. Staging must show that no settlement is lost and measure the added response time.
- **Tests.** The emulator suite `api/src/test/protection-ledger.integration.js` is in no npm script or workflow and needs Java 21 or later; it passes 19 of 19 since 2026-12-02, with Temurin JDK 21 in `~/.local/jdk` (Homebrew no longer builds a JDK for Intel Macs; MacPorts has `openjdk21-temurin`). Two race tests failed about 1 run in 3 on emulator timing until they got a longer transaction timer (see the contention finding above). No workflow runs the API tests at all.
- **Body limit.** Fixed in the repository, undeployed, 2026-11-30. The API runs its own server (`api/src/server.js`) with per-route byte limits and answers malformed JSON in the error contract, instead of the Functions Framework, which parsed up to 1 GiB (and decompressed gzip) before the router ran. Only a staging release can prove Cloud Run builds and starts the service without `--function`, and how the gateway treats size limits and gzip. Memory under hostile load is unmeasured, and `api/deploy.sh` still sets no `--memory` or `--concurrency`.
- **Housekeeping.** `firebase-admin` is a caret range in `api/src/package.json` while the other Firebase dependencies are exact. `api/config/monitor.Dockerfile` uses Node 22 against the single-runtime Node 24 decision. npm blocks the install scripts of `@firebase/util` and `re2` (API) and `@firebase/util` and `protobufjs` (web), and `allowScripts` does not yet record a decision for them ([earlier decisions](../backlog/npm-install-scripts.md)).
