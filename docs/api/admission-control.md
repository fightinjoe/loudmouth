---
kind: guide
status: current
summary: "Staging acceptance runs, admission ledger administration (`protection-admin.js`), and stuck-reservation recovery."
sources: [api/scripts/staging-acceptance.js, api/scripts/protection-admin.js, api/src/protection/ledger.js, api/scripts/deploy-env.sh]
verified: 2026-12-13
---

# Admission control and staging acceptance

Operator runbook for the scripted staging acceptance run and admission ledger administration. Environment state, operator settings, releases, verification and rollback live in [API deployment](deployment.md); one-time provisioning lives in [environment setup](environment-setup.md).

## Staging acceptance run

`api/scripts/staging-acceptance.js` is the scripted acceptance of protected staging with real tokens ([pre-release evidence](../todo/antsy-aphid/api-protection.md#pre-release-evidence)). Run it from `api/` through `scripts/deploy-env.sh staging`, in a tmux pane, after `release.js staging`. It refuses every environment except staging and asks the operator to type `staging`. It resumes admission when it is paused, runs `pause` and `resume` itself, and pauses again at the end (`--leave-enabled` keeps admission on).

| Command | What it does |
|---|---|
| `plan [--hours N]` | Lists the phases and their checks, the paid requests, the expected cost and the reserve bound. It sends nothing |
| `run [--phase A,B]` | The acceptance phases, about 30 minutes |
| `window [--hours 6-8]` | `run`, then a token refresh every hour, the expired-token checks, the checks around 00:00 UTC and the log analysis. Start it at least 45 minutes before 00:00 UTC |
| `report`, `confirm-alert --notes TEXT` | Summarize the newest results file; record that the owner received the forced alert |

A run makes about 167 paid requests (150 in the quota check) for about $0.06; the window adds about 10. `plan` gives the exact figures.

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

- `init` creates the control document, paused, only if it is absent, with the alpha limits in `DEFAULT_CONTROL` (`api/src/protection/ledger.js`). Rerunning never overwrites the control document or counters.
- `apply-limits` writes the limits in `DEFAULT_CONTROL` to an existing control document and records `limitsAppliedAt`. It works only while admission is paused and keeps counters, reservations, pricing and the overshoot flag; the new limits apply from the next `resume`. Run it in each environment after a change to `DEFAULT_CONTROL`.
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
