---
kind: guide
status: current
summary: "API and web deployment: production and staging state, operator settings, the release script and procedure, verification, rollback, and admission control."
sources: [api/deploy.sh, api/.env.deploy.example, api/scripts/deploy-env.sh, api/scripts/deployment-config.js, api/scripts/release.js, api/scripts/verify-deployment.js, api/scripts/staging-acceptance.js, api/scripts/protection-admin.js, api/src/protection/ledger.js, web/app/vite.config.js, web/app/firebase.json]
verified: 2026-12-08
---

# API and web deployment

This page owns deployment state and the recurring release: what runs in each environment, the operator settings, how a commit is released to staging and then production, how a deployment is verified and rolled back, and admission control. Provisioning a new environment once is [environment setup](environment-setup.md); configuration, local development and tests are [API operations](operations.md). Agents release with the [release skill](../skills/ajw_release.md).

Deployment is an explicit operator action and requires explicit owner authorization. Nothing on this page authorizes changing a live project. Staging and production are separate projects with separate explicit project IDs; the service, gateway and identity names are the same in each.

## Production

This section owns production deployment state. Production is `daw-loudmouth-production`. Its first release, on 2026-11-27 from commit `7a1c6af`, deployed the protected API (revision `translation-api-00002-xfc`, gateway config `translation-api-config-20261127-194632`), published the web and resumed admission after staging was accepted at the same commit ([release record](../evals/results/2026-11-27-protected-release.md)). The owner paused production admission again at 20:52 UTC the same day: under the [protection decision](../decisions/2026-11-04-api-protection.md#decision), production generation stays paused until protected web and migrated native clients pass together, and testing happens in [staging](#staging). `release.js production` resumes admission after verification, so a production release before then must be followed by `scripts/deploy-env.sh production node scripts/protection-admin.js pause`. The previous production project, `fightinjoe-loudmouth`, and its Vercel web were shut down the same day (below).

| Component | Production | Deployed by |
|---|---|---|
| API | Cloud Run service `translation-api` (`us-central1`, Node.js 24 base image) in `daw-loudmouth-production` | `api/scripts/release.js production` |
| Gateway | `translation-api-gateway`, `https://translation-api-gateway-7iogzca6.uc.gateway.dev`, the URL the production web build calls | `api/scripts/release.js production` |
| Web | Firebase Hosting, `https://daw-loudmouth-production.web.app` | `api/scripts/release.js production` ([web deployment](../web/development.md#deployment)) |
| iOS | Not released from this repository's current code; its online generation is disabled until the port ([iOS architecture](../ios/architecture.md)) | — |

An API/web contract change makes the live web and API incompatible until both are deployed, so a [release](#releasing) is checked in [staging](#staging) first and then deploys the production API and publishes the web immediately after it. The previous production project, `fightinjoe-loudmouth`, in a personal account, ran the v4 API without protection behind `https://translation-api-gateway-2qqw247r.uc.gateway.dev` (its last deployment is the [2026-11-13 record](../evals/results/2026-11-13-generation-reliability-deploy.md)), with its web on Vercel at `https://loudmouth-gilt.vercel.app`. After the 2026-11-27 release the owner deleted the Vercel project and shut down `fightinjoe-loudmouth` (owner decision 2026-11-26, [move production](../todo/antsy-aphid/production-project.md)); the project is `DELETE_REQUESTED` and can be restored for 30 days. By 20:39 UTC its gateway answered every request with 503, so the unauthenticated path no longer serves. The app had no users, so the address change lost no one's library.

`daw-loudmouth-production` was provisioned on 2026-11-26 and 2026-11-27 ([setup steps](environment-setup.md#setup-sequence) 1 to 9): Firebase with the web app `Loudmouth web (production)` and anonymous sign-in, the Hosting site, Firestore `(default)` in `us-central1`, a score-based reCAPTCHA Enterprise key for the production web domain as that app's App Check provider, the production OpenRouter key, the approved access review and prices, and the admission control document, paused. Only `aaron@doubleaw.llc`, the API's own service accounts and Firebase's service agents hold roles on it. The one-time gateway deployment ran on 2026-11-27 from commit `806dd7a` (revision `translation-api-00001-qzv`, config `translation-api-config-20261127-141312`) and passed `verify-deployment.js`; the first release replaced it the same day.

The [API protection](../api-design.md#api-protection) baseline is released in both LLC projects: the API rejects generation requests without identity and App Check tokens, and each web build carries its environment's Firebase inputs ([web deployment](../web/development.md#deployment)). Not yet done: a re-audit of hostnames, revisions and grants, a monitoring resource, iOS app registration and a native client, and the protected-staging observation window. The remaining work is tracked in [API protection](../todo/antsy-aphid/api-protection.md).

## Staging

This section owns staging deployment state. Staging is a separate nonproduction Google Cloud and Firebase project labeled `environment=staging`, set up by the same [setup sequence](environment-setup.md#setup-sequence) and released by the same script. Its ledger, debug App Check tokens and experimental allowances belong to that project and cannot unlock production.

| Component | Staging | Deployed by |
|---|---|---|
| API | Cloud Run service `translation-api` in the staging project | `api/scripts/release.js staging` |
| Gateway | `translation-api-gateway`, `https://translation-api-gateway-2i140hr4.uc.gateway.dev` | `api/scripts/release.js staging` |
| Web | Firebase Hosting, `https://daw-loudmouth-staging.web.app` | `api/scripts/release.js staging` ([web deployment](../web/development.md#deployment)) |
| iOS | Debug builds select `staging` ([iOS development](../ios/development.md#build-configurations-and-inputs)); no iOS app is registered in the staging project yet | — |

The project is `daw-loudmouth-staging` in the LLC's `double-aw` organization, labeled `environment=staging`, billed to the LLC and operated as `aaron@doubleaw.llc`. Provisioned 2026-11-26 by `api/scripts/provision-environment.js` (Firebase with the web app `Loudmouth web (staging)`, the Hosting site, Firestore `(default)` in `us-central1`, a score-based reCAPTCHA Enterprise key for the staging web domain as that app's App Check provider) with anonymous sign-in, the staging OpenRouter key, the approved access and price review, and the admission control document, paused. The one-time gateway deployment ([setup step 9](environment-setup.md#setup-sequence)) and a test publish of the web ran on 2026-11-26 from an uncommitted feature-branch tree, with commits marked `-dirty`. The first release, on 2026-11-27 from commit `7a1c6af` (revision `translation-api-00004-5hd`, gateway config `translation-api-config-20261127-165900`), replaced both and resumed admission ([release record](../evals/results/2026-11-27-protected-release.md)). [Monitoring](environment-setup.md#monitoring-alerts-and-invoice-budget) was provisioned on 2026-12-02 (a $20 invoice alert); its alerts go to `alert@doubleaw.llc`, where a test alert arrived the same day. Monitoring was provisioned again on 2026-12-08 to retire the minute monitor ([decision](../decisions/2026-12-08-retire-minute-monitor.md)): its job, scheduler and service accounts are deleted, and the operator deleted the Artifact Registry repository `api-monitor`. Commit `4c43ab5`, whose API logs budget use for the new alerts, was released to staging on 2026-12-09 (revision `translation-api-00007-46x`, gateway config `translation-api-config-20261209-020219`) and is not yet accepted; admission was paused again after the release. A first staging project, `loudmouth-staging` in a personal account, was deleted unused on 2026-11-26 ([decisions](../decisions.md)). Progress is tracked in the [staging todo](../todo/antsy-aphid/staging-environment.md).

## Operator settings

Each environment's settings live in a gitignored operator file, `api/.env.staging` or `api/.env.production`, copied from `api/.env.deploy.example`. It holds public registration values, including the web build's five Firebase inputs, the web origin (`WEB_URL`), operator approvals and `CLOUDSDK_CONFIG`, the gcloud configuration directory that holds the operator's login for the environment's account (for the LLC projects, `aaron@doubleaw.llc`), so deployments never run as a personal login. Provider keys live in Secret Manager.

Every operator command runs through `api/scripts/deploy-env.sh <environment> COMMAND…`, for example `scripts/deploy-env.sh staging node scripts/protection-admin.js status` from `api/`. The wrapper replaces the shell's environment with that file (keeping only shell basics and gcloud's `CLOUDSDK_*` settings), so a development shell's project, backend selectors or emulator hosts cannot leak into a deployment, and it refuses a file whose `PROTECTION_ENV` names another environment. It also points Node client libraries at the application-default credentials inside `CLOUDSDK_CONFIG` (`GOOGLE_APPLICATION_CREDENTIALS`) and bills their quota to the environment's project (`GOOGLE_CLOUD_QUOTA_PROJECT`). Commands that expand variables run inside it: `scripts/deploy-env.sh staging bash -c '…'`. The release script calls the wrapper itself. `deploy.sh`, `verify-deployment.js` and the monitoring provisioner also refuse a project whose `environment` label differs from `PROTECTION_ENV`, so one environment's settings cannot be applied to the other's project.

## Releasing

Every release that changes the API or the web goes to staging before production is touched, from the same commit. Both environments must have completed [environment setup](environment-setup.md). Release from `api/` in a clean checkout of a commit on `origin/main`, at a terminal: the script asks the operator to type the environment's name before it changes anything.

1. **Staging.** `scripts/release.js staging`. It checks that the checkout is clean and installed (`node_modules` in `api/src` and `web/app`), the commit is on `origin/main`, the project label, settings and web inputs are valid and the gateway exists. After the typed confirmation it builds the web against the gateway, pauses admission, runs `deploy.sh`, verifies the deployment against this commit, resumes admission, publishes the web to the project's Firebase Hosting site (`web/app/firebase.json`) and checks that the web's `release.json` reports this commit.
2. **Staging acceptance.** Run the [scripted staging acceptance](#staging-acceptance-run). Then, on the staging web, create a phrasebook (`/context`, `/phrasebook`, `/phrasebook-title`, `/phrasebook-image`) and open a phrase breakdown (`/phrase-breakdown`). Every route must succeed with real tokens. Then `scripts/release.js accept staging --notes "…"` with what was checked. A failure stops the release: fix it on `main` and start again at step 1.
3. **Production.** `scripts/release.js production`. Besides the staging checks it refuses unless staging was deployed, verified, served on the web and accepted at this exact commit, the staging web still serves it, and staging still passes verification at it. It then runs the same steps against production, publishing the web immediately after the API, so the live web and API are mismatched for as short a time as possible.
4. **Production acceptance and record.** Repeat step 2 on the production web and record it with `scripts/release.js accept production --notes "…"`. Add the release to the [results ledger](../evals/results.md) with the commit, the revisions, gateway configs and timestamps from `scripts/release.js status`, and the outcome of both acceptances, then update [Production](#production).

Until the protected API is first live in production, step 3 is that coordinated release ([API protection](../todo/antsy-aphid/api-protection.md)).

`deploy.sh` records the deployed commit as the runtime variable `RELEASE_COMMIT`, marked `-dirty` when `api/` has uncommitted changes, and the release script passes the commit to the web build, which writes it to `release.json` (`releaseMarker` in `web/app/vite.config.js`; other builds ask `git`). These are how the script knows which commit each environment is running.

The script keeps each commit's progress in `api/tmp/releases/<commit>.json`: per environment the project, the revision and gateway config it replaced, the new revision and config, and when it was paused, verified, resumed, live on the web and accepted; plus the last run's step, outcome and message. `scripts/release.js status` prints it. With `--signal CHANNEL` the script runs `tmux wait-for -S CHANNEL` when it exits, however it exits, so a waiting agent learns that it finished without polling.

Each step is an ordinary command that can be run by hand through `deploy-env.sh` if the script cannot be used: `bash -c 'cd ../web/app && VITE_API_URL=GATEWAY RELEASE_COMMIT=SHA npm run build'`, `node scripts/protection-admin.js pause`, `./deploy.sh`, `node scripts/verify-deployment.js --commit SHA`, `node scripts/protection-admin.js resume`, then `bash -c 'cd src && npx --no-install firebase deploy --only hosting --config ../../web/app/firebase.json --project "$GCP_PROJECT_ID"'`.

### Rollback

When a step after the pause fails, the script stops, leaves admission paused if it had not resumed, and prints the rollback commands for the revision and gateway config it replaced. Rollback is: `pause`, which stops new work at once; then return traffic to the last verified revision with `gcloud run services update-traffic translation-api --to-revisions=REVISION=100` and the gateway to its config with `gcloud api-gateway gateways update translation-api-gateway --api=translation-api --api-config=CONFIG` (each with `--project` and the region); roll the web back to its previous release in the Firebase console (Hosting, release history); and `resume`. Never roll back by weakening checks.

## Verifying a deployment

`scripts/deploy-env.sh <environment> node scripts/verify-deployment.js [--commit SHA] [--json]`, from `api/`, checks a deployed environment without tokens, generation or ledger changes, and exits nonzero when any check fails. The release script runs it with `--commit`.

- the project carries the matching `environment` label, and the runtime's `PROTECTION_ENV` matches;
- the service and gateway exist, the newest Cloud Run revision is ready and serves all traffic, and the gateway serves the newest config;
- with `--commit`, the revision's `RELEASE_COMMIT` is that commit;
- the admission ledger is readable; the output says whether admission is enabled or paused;
- on all five routes through the gateway, a preflight from each `CORS_ALLOWED_ORIGINS` origin returns 204 allowing that origin, which also shows the revision accepted its protection configuration; a preflight from an unapproved origin returns 403; and a POST without a session returns 401;
- a POST straight to the Cloud Run URL with a forged gateway identity header is refused by invoker IAM.

It prints the gateway URL, revision, config ID and commit. `--describe` prints the live state as JSON without judging it. It does not replace the [inventory](environment-setup.md#inventory-and-prerequisites) audits or the authenticated acceptance in a [release](#releasing).

## Staging acceptance run

`api/scripts/staging-acceptance.js` is the scripted acceptance of protected staging with real tokens ([pre-release evidence](../todo/antsy-aphid/api-protection.md#pre-release-evidence)). Run it from `api/` through `scripts/deploy-env.sh staging`, in a tmux pane, after `release.js staging`. It refuses every environment except staging and asks the operator to type `staging`. It resumes admission when it is paused, runs `pause` and `resume` itself, and pauses again at the end (`--leave-enabled` keeps admission on).

| Command | What it does |
|---|---|
| `plan [--hours N]` | Lists the phases and their checks, the paid requests, the expected cost and the reserve bound. It sends nothing |
| `run [--phase A,B]` | The acceptance phases, about 30 minutes |
| `window [--hours 6-8]` | `run`, then a token refresh every hour, the expired-token checks, the checks around 00:00 UTC and the log analysis. Start it at least 45 minutes before 00:00 UTC |
| `report`, `confirm-alert --notes TEXT` | Summarize the newest results file; record that the owner received the forced alert |

A run makes about 166 paid requests (150 in the quota check) for about $0.04; the window adds about 10. `plan` gives the exact figures.

**Checks that need the logs.** The `logs` phase reads the run's `ledger_outcome`, `admission_outcome` and `reservation_outcome` events. Each admitted reservation runs from its accepted decision to its settlement (the ledger's `at` time, else the log entry time). From these intervals the phase checks that at most `globalConcurrency` requests ran at once during the run, and at most the caller limit (one caller) or the global limit (20 callers) during each `burst` window. The client side of a burst checks only that at least one request was admitted and that every refusal was safe and fast: requests arrive over a few seconds and a title request can end in under one, so more than four can be admitted one after another without more than four running at once (seen on 2026-12-03). The `disconnect` phase aborts a one-topic `/phrasebook` 5 seconds after sending it (`DISCONNECT_MS`), while English generation still runs; the `logs` phase checks that this request was admitted before the abort and settled after it.

**Tokens.** The script signs in anonymously with the Identity Toolkit API and gets App Check tokens from App Check debug tokens, which only staging may have. Tokens stay in memory, and the results file refuses to hold one. Set up once:

1. In the Firebase console of the staging project, App Check, add a debug token to the staging web app. Register a second web app in the project, add a debug token to it, and set its app ID as `ACCEPTANCE_WRONG_APP_ID` in `api/.env.staging`. It must never be in `APP_CHECK_APP_IDS`.
2. Keep both debug tokens in the login Keychain, never in a settings file: `security add-generic-password -s hatchphrase-staging-acceptance -a approved-app -w` and the same with `-a wrong-app`.
3. Never add a debug token in production. A debug token lets its holder get App Check tokens for the staging app until it is deleted in the console; the staging ceilings bound what that can spend.

The wrong-project check reads the public web API key in `api/.env.production` (`--foreign-env-file`) and makes one anonymous sign-in in that project. It sends nothing to that project's API. Without the file, the check is skipped.

**Results.** Each run writes `api/tmp/acceptance/<commit>-<time>.json`: every check, the admitted requests with their reported cost, the latency and the notes, with no token or user ID. The `stale` drill makes a reservation that no request settles, as after a crash. It checks that `reconcile` is refused within the lease, that after the lease the reservation is stale and holds no slot, and that the next title request through the gateway settles it at its full reserve as an estimate without an operator command. That settlement fires the "Expired reservation settled" alert, which needs [monitoring](environment-setup.md#monitoring-alerts-and-invoice-budget); the owner confirms its delivery with `confirm-alert`. The drill then replaces the estimate with zero by `reconcile`, its true cost. `report` prints a note for `release.js accept staging --notes` and the facts for the [results ledger](../evals/results.md). A failure delays the release. A reservation that a failed drill leaves open settles itself after its lease, at the next admission or at `resume`.

**Not covered against a deployed service.** A ledger outage, a provider failure, an overshoot and global budget exhaustion cannot be caused there without changing the deployment, and an unknown cost occurs only when the disconnect falls during a provider call; the Firestore emulator suite (`api/src/test/protection-ledger.integration.js`) and the unit tests cover them. Requests across several instances cannot be forced, and Firestore transaction retries are not logged. Real reCAPTCHA and the SDK's token refresh are covered by the browser acceptance.

## Control and recovery

`node api/scripts/protection-admin.js <command>`, run through `api/scripts/deploy-env.sh <environment>`, uses that file's explicit `GCP_PROJECT_ID` and operator application-default credentials:

- `init` creates the control document, paused, only if it is absent, with the pilot limits in `DEFAULT_CONTROL` (`api/src/protection/ledger.js`). Rerunning never overwrites the control document or counters.
- `pause` rejects new work. It does not cancel calls that have already started.
- `status` reads liability and capacity without changing anything. `activeReservations` counts running requests; `staleReservations` counts listed reservations whose lease ended without a settlement, which hold no slot and settle at the next admission; `uncertainReservations` counts what needs the operator (below): a listed ID with no record, or a record left `uncertain` before 2026-12-03. It also lists up to 50 open reservations, oldest first: ID, route, state, whether the slot is released, reserve, known cost, age, whether the lease expired, whether it was reconciled, and for a settled one whether the charge is an estimate. `missing: true` marks an ID in the control document with no reservation record. It never shows the caller key, and it writes no log.
- `reconcile --reservation ID --terminal-evidence TEXT [--known-cost-micros N]` is no longer part of normal operation: settlement and the expiry sweep close every reservation. It is refused with `RESERVATION_RUNNING` until the lease ends (`LEASE_MS`, 330 seconds after admission), because until then the request can still run. With a known cost it settles an open reservation at that cost, or replaces an estimated charge (`estimated: true`) in the original day and month, once; a cost above the reserve is an overshoot. Without a cost it settles an open reservation at its full reserve as an estimate. The evidence must have at least 20 characters and 3 different words and must not look like a credential (`evidenceAccepted` in `api/src/protection/ledger.js`). Only its hash is stored, but the text stays in shell history, so it must not contain tokens or user text. An expired lease shows only that the local request ended; it never proves that the provider stopped.
- `clear-overshoot --evidence TEXT` clears the overshoot flag that blocks `resume`. It works only while admission is paused, needs evidence under the same rule, stores the time and the evidence hash, keeps all accounting and does not enable admission.
- `resume` first settles every listed reservation whose lease ended, at its full reserve as an estimate. It then needs current verified pricing, no unsafe budget or overshoot, and no listed reservation that is missing, still expired or left uncertain. It adopts the verified pricing version; it never raises budgets or clears an overshoot.

A refused command prints its code and a fixed message, never the evidence. A known overshoot records the full charge, pauses admission and notifies the owner. After evidence-based recovery, `clear-overshoot` clears the flag; accounting history is never erased. A failed settlement leaves the reservation active until its lease ends; then the next admission settles it at its full reserve as an estimate. Work with an unknown bill is settled at once at its attempts' upper bounds, marked `estimated` ([settlement](../api-design.md#api-protection)). Active reservations are never deleted by TTL, and settled records are kept 35 days after their accounting window closes (`RETENTION_MS`). Rollback is `pause` or the last verified secure release, never weakened checks.

### Recovering a stuck reservation

Since 2026-12-03 no reservation waits for an operator in normal operation: settlement releases the slots and charges unknown work its bounds, and a reservation whose lease ended without a settlement is settled at its full reserve by the next admission or by `resume`. What remains for the operator is a damaged ledger, a record the ledger left `uncertain` before 2026-12-03, an overshoot, and the optional correction of an estimate. Run each command from `api/` through `scripts/deploy-env.sh <environment>`.

1. An alert names the problem ([alerts](environment-setup.md#monitoring-alerts-and-invoice-budget)). `Expired reservation settled` needs no action: a request died or its settlement failed, and its full reserve was charged as an estimate; correct it in step 4 if the bill is known. `Ledger failure` with `expire_failed` means the sweep cannot settle a reservation, for example because its record is missing. No alert reports a record left `uncertain` before 2026-12-03: `status` counts them. For an overshoot, go to step 5.
2. Run `node scripts/protection-admin.js status` and find the reservation: a `missing` one, an `uncertain` one, or a stale one that stays listed although admissions run. The logs carry the same ID ([diagnostics](operations.md#structured-diagnostics)): `ledger_outcome` with `rejected` and a `reservationId`, and `reservation_outcome` with `abandon_failed`, `settlement_failed`, `expired` or `expire_failed`. An ID that `status` does not list holds nothing. A `missing` reservation means the ledger is damaged, and nothing can release it: keep admission paused and repair the control document by a reviewed manual change.
3. Wait until `leaseExpired` is `true`. Before that, `reconcile` refuses.
4. Reconcile when you know more than the ledger:
   - An `uncertain` record from before 2026-12-03: reconcile with `--known-cost-micros` when the provider dashboard or the `usage` and `llm_call` logs give the cost, otherwise without a cost, which charges the full reserve as an estimate.
   - An estimated charge whose bill is now known (`estimated: true` in its `reservation_outcome`): reconcile with `--known-cost-micros` to replace the estimate. For `abandon_failed` the admission timed out and no provider work ran, so the cost is 0; cite the log entry as evidence. `reconcile` does not refund the caller's weight.
   - The work can still be running at the provider: do not reconcile. Wait and check again.
5. Overshoot: find the request that caused it (its `reservation_outcome` has `overshoot: true`; `estimated: true` means a bound, not a bill, exceeded the reserve), check its bill and decide whether the reserve needs a change. Then run `node scripts/protection-admin.js clear-overshoot --evidence "…"`.
6. Run `status` again. When nothing that blocks `resume` remains, run `resume`.
