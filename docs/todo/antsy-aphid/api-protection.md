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
4. Dropped for the Antsy Aphid alpha (owner, 2026-12-10): one full scripted staging run at the API commit the sessions start with replaces it, and releases accept themselves ([launch plan](launch-plan.md#rollout)). As planned before: a protected staging acceptance window of 6 to 8 hours that spans 00:00 UTC, run after the scripted acceptance (owner, 2026-11-30; the earlier 48-hour observation came from the unapproved [beta delivery plan](../../proposals/beta-delivery-plan.md) and an idle staging environment shows little). Identity, App Check and hard limits stay on. A script exercises every route with real tokens, the rejection cases, 20 simultaneous requests (decisions within five seconds or a safe rejection), a forced alert whose delivery the owner confirms, and an uncertain reservation that is reconciled after its lease. The window covers one UTC midnight (daily allowance reset and settlement) and at least one App Check token refresh. Zero unauthorized paid calls, lost liabilities or overspends; p50 and p95 admission latency and transaction retries are recorded. A failure delays the release; it does not justify disabling protection. Production's first week of sessions, with alerts on, is its observation; a wider audience needs a longer window with real load.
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
- **Operator commands.** `status`, `reconcile` (lease and evidence guards) and `clear-overshoot` run against real Firestore with the operator's login, including the open-reservation query.
- **Memory.** One hostile-body run, with `--memory` and `--concurrency` set explicitly in `api/deploy.sh`, reading the revision's memory in Cloud Run metrics. Local probes found that generated images, not request bodies, decide memory: maximum-size FLUX covers left no margin at the default 512 MiB ([2026-12-08](../../evals/results/2026-12-08-api-memory-probe.md)), and the stamp sheets that replaced them peak at 373 to 384 MiB with hostile load and at most 390 MiB ([2026-12-09](../../evals/results/2026-12-09-api-memory-probe-stamps.md)); `api/scripts/memory-probe.js` repeats the measurement ([memory probe](../../api/memory-probe.md)); `api/deploy.sh` sets `--memory=1Gi` and `--concurrency=80` since 2026-12-08 (owner).
- **Emulator suite.** Done 2026-12-02: `api/src/test/protection-ledger.integration.js` passes 19 of 19 under `firebase emulators:exec` (5 of 5 runs), including the 20-client money race, the abandoned late reserve, the lease guard on `reconcile`, `clear-overshoot` and a real connection outage. It runs as `npm run test:ledger` since 2026-12-08 (see the tests finding below).
- **Contention latency.** The emulator runs contending transactions on the control document one at a time, at about 150 to 280 ms each, so 20 simultaneous reserves end after 3 to 7.5 seconds. Under the production 4.5-second admission timer, most of a 20-way burst was rejected safely with `ADMISSION_UNAVAILABLE` and abandoned (no slot or budget leaked); the code before 2026-11-30 behaved the same. A timed-out reserve kept retrying in the background and could commit more than 15 seconds later; the abandon marker blocked it. The race tests now use a 15-second timer so they test decisions, not emulator speed. Whether real Firestore is fast enough is measured by the acceptance run's 20-simultaneous phase on staging.

## First scripted staging run (2026-12-03)

`api/scripts/staging-acceptance.js run` against staging at `e643259` (the API code of `main` on that day): 97 checks passed and 4 failed, 177 admitted requests, $0.039. Every protection check passed: token and App Check rejections at the gateway and API, direct Cloud Run access, every body case with CORS, each route's body limit and the largest field-valid body per route and language, 40 hostile bodies, every route with real tokens, the kill switch, the caller quota at exactly 150 titles, both late-commit orders, ledger decisions within 5 s (p50 43 ms, p95 1.5 s), and the forced alert, which reached the owner by email with the uncertain-reservations alert. Results: `api/tmp/acceptance/e643259b4bb7-2026-12-03T13-07-24-581Z.json` in the main checkout.

- **Two wrong checks.** The burst check counted all admissions instead of concurrent ones (the logs show never more than 4 at once), and the disconnect check aborted after `/context` had already answered.
- **One real finding.** Two `/phrasebook-title` provider calls hit the 15-second timeout; their reservations stayed uncertain and held 2 of the 4 global slots and their reserve until the owner reconciled them (concurrency released, $0.05 each kept as liability). The owner chose to remove manual reconciliation before the launch. Done in `14887a7` (2026-12-03): settlement always releases concurrency and the next admission after a lease settles a dead request at its full reserve. Staging accepted it at `4c43ab5` on 2026-12-09, including the stale-reservation drill ([staging state](../../api/deployment.md#staging)).

## Native acceptance

Moved to [Launch: Busy Beetle](../busy-beetle/ios-protection-acceptance.md) (owner, 2026-11-30): the first launch ships the web app only.

## Reserve and limit assumptions

How the limits work is specified in [API protection](../../api-design.md#api-protection): the dollar ceilings and global concurrency are shared by all callers, and each caller has only a concurrency limit and a daily allowance in weight units. A plain-language map is in [limits and costs](../../api/limits-and-costs.md). The figures below were computed from the code on 2026-12-09 (`DEFAULT_CONTROL` in `api/src/protection/ledger.js`, `buildWorkPlan` in `api/src/protection/policy.js`, `topicWorkLimits` in `api/src/phrasebook/index.js`, `PRICING` and `callBoundMicros` in `api/src/pricing.js`) at the deployment's default backends (DeepSeek V4.1 Flash for English generation, Gemini 3.5 Flash Lite on Vertex AI for the fallback, translation and the single-call routes). Together they decide how many learners can create at once. The owner asked for them to be reviewed against the creation flow (2026-11-17) and set them as the alpha limits on 2026-12-10, lowering the monthly ceiling from $200 to $50; both environments' control documents took them the same day ([alpha limits](launch-plan.md#alpha-limits)).

| Limit | Scope | Value | Unit |
|---|---|---|---|
| Daily ceiling | All callers | $10 per UTC day | Reserved plus settled dollars |
| Monthly ceiling | All callers | $50 per UTC month | Reserved plus settled dollars |
| Global concurrency | All callers | 4 | Requests in flight |
| Caller concurrency | Each UID | 4 | Requests in flight |
| Caller daily allowance | Each UID | 300 per UTC day | Route weight |

Route weights: `/phrasebook` 10 per topic, `/context` 10, `/phrasebook-image` 8, `/phrase-breakdown` 5, `/phrasebook-title` 2. A six-topic creation with its side calls is 80 units, so the allowance is between three and four creations per caller per day; each phrase breakdown takes 5 more.

Since 2026-12-03 each reserve is built from the actual request: admission builds the route's prompt and measures it, so the reserve is the sum of the billable calls' bounds (measured input bytes plus 512 framing tokens at the input rate, plus the output cap at the output rate), times 1.25. Per topic of a typical six-topic Spanish `/phrasebook`:

| Stage | Calls admitted per topic | Calls reserved for | Bound per reserved call |
|---|---|---|---|
| English generation | 3: two DeepSeek, one Gemini fallback | 2, dearest first: one Gemini, one DeepSeek | Gemini about $0.019, DeepSeek about $0.009 (prompt about 13 KB, 6,000-token output cap) |
| Translation (Gemini) | 3 | 2 | About $0.031 each (54 KB input allowance, of which 48,000 bytes for the English, `TRANSLATION_SOURCE_BYTES`; 6,000-token cap) |

That is about $0.091 per topic, $0.55 for six, and $0.68 with the margin. The largest request the schema allows (every field at its limit, in the characters that encode longest) reserves $0.93.

| Route | Reserve, typical | Reserve, largest request |
|---|---|---|
| `/phrasebook`, six topics | $0.68 | $0.93 |
| `/context` | $0.009 | $0.009 |
| `/phrasebook-title` | $0.0014 | $0.0019 |
| `/phrase-breakdown` | $0.016 | $0.037 |
| `/phrasebook-image` | `IMAGE_RESERVE_MICROS`, an operator setting: about $0.034 per stamp sheet times 1.25, $0.0425 (`api/.env.deploy.example`) | The same |

One typical creation (`/context`, title, six-topic phrasebook, image) holds about $0.73 while it runs.

Assumptions to revisit:

- **Translation input.** Each translation is reserved for 48,000 bytes of generated English, the 6,000-token generation cap at 8 bytes per token. Real English is much smaller (the largest real translation prompt in `api/src/test/work.test.js` uses under half of it), so this allowance is the largest term of the reserve.
- **Bytes as tokens.** Every input byte is priced as a token, a true bound for every configured tokenizer (the comment on `callBoundMicros`), which overstates real input several times, most for English.
- **Output size.** Each reserved call is priced at its full 6,000-token output cap.
- **Calls.** Three provider calls per topic per stage, shared by rate-limit retries, the generation fallback and the bad-reply retry, is an owner judgment ([decision](../../decisions.md), 2026-11-17). No production data on how often retries happen has been compared with it; every call logs an `llm_call` event.
- **Billable calls.** The reserve covers the calls that can be billed, two per topic per stage at the dearest admitted backends, not every admitted call ([decision](../../decisions.md), 2026-11-26). It rests on a provider 429 being free, which has not been checked against provider terms; a billed 429 could exceed the reserve, which records an overshoot and pauses admission.
- **Margin.** The 1.25 multiplier is a judgment, not a measurement.
- **Pool against reserve.** Four concurrent six-topic creations, the global concurrency limit, hold about $2.70 of the $10 daily ceiling at typical requests and $3.70 at the largest, until they settle. A request that dies is no longer held for an operator: after its lease (330 seconds) the next admission settles it at its full reserve as an estimate.
- **Reserve against cost.** The measured cost of a six-topic phrasebook was $0.019 in Spanish and $0.042 in Japanese on 2026-11-13 ([cost to serve](../../business.md#cost-to-serve)), so the typical reserve is roughly 15 to 35 times the real cost. Settlement charges the real cost, so the ceilings limit spend at its true size; the reserve limits only how much can be in flight at once. No six-topic creation has been costed under admission; staging acceptance records the cost per run, not per creation.
- **Concurrency.** Caller and global concurrency are both four and the web flow starts up to four requests for one topic, so one caller can occupy every global slot.
- **Weights.** Weights are not derived from cost, and a failed request keeps its weight.
- **Prices.** The rates in `api/src/pricing.js` and the image price are verified by the operator every 30 days (`PRICING_VERIFIED_AT`); the next verification before the sessions is a row in [admission control](../antsy-aphid.md#admission-control).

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

- **Operator recovery.** Fixed in the repository, undeployed, 2026-11-30. `status` lists open reservations with their IDs, settlement and ledger logs carry the ID, `clear-overshoot` clears the flag that blocks `resume`, and `reconcile` refuses a running reservation and weak evidence ([recovery procedure](../../api/admission-control.md#recovering-a-stuck-reservation)). The emulator suite was updated but not run (no Java).
- **Late commit.** Fixed in the repository, undeployed, 2026-11-30. A reservation that may have committed after a timeout or client failure is abandoned at zero cost and its weight refunded, and a later commit of it fails. Only the real Firestore emulator can prove the transaction ordering.
- **CPU after response.** Fixed in the repository, undeployed, 2026-11-30, by settling before the response is sent (`holdResponse` in `api/src/index.js`; the owner chose it over `--no-cpu-throttling`). Whether a settlement was ever lost on Cloud Run was not confirmed. Staging must show that no settlement is lost and measure the added response time.
- **Tests.** Fixed 2026-12-08. `npm run test:ledger` runs the emulator suite `api/src/test/protection-ledger.integration.js` (20 of 20 on the merged code, 2026-12-08; it needs Java 21 or later, [tests](../../api/operations.md#tests-and-model-evals)), and the [API CI](../../tooling/ci.md#api-ci) workflow runs `npm test` and the suite on every change under `api/`. Two race tests failed about 1 run in 3 on emulator timing until they got a longer transaction timer (see the contention finding above). Every API CI run on `main` has passed both steps since the first, on `49a525a` (2026-12-09); the run on `d6bf448` (2026-12-10) passed 20 of 20 emulator tests.
- **Body limit.** Fixed in the repository, undeployed, 2026-11-30. The API runs its own server (`api/src/server.js`) with per-route byte limits and answers malformed JSON in the error contract, instead of the Functions Framework, which parsed up to 1 GiB (and decompressed gzip) before the router ran. Only a staging release can prove Cloud Run builds and starts the service without `--function`, and how the gateway treats size limits and gzip. Memory was measured locally on 2026-12-08 and, after the switch to stamp sheets, on 2026-12-09 ([memory probe](../../evals/results/2026-12-09-api-memory-probe-stamps.md)), and `api/deploy.sh` sets `--memory=1Gi` and `--concurrency=80` since then, undeployed.
- **Housekeeping.** Fixed 2026-12-08, undeployed. `firebase-admin` is pinned exactly in `api/src/package.json`, like the other Firebase dependencies. `allowScripts` denies the install scripts of `@firebase/util` and `re2` (API) and `@firebase/util` and `protobufjs` (web), with the reasons in the [install-script decisions](../backlog/npm-install-scripts.md#decisions-2026-12-08).
