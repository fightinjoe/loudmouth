---
kind: guide
status: current
summary: "The big picture in plain words: the pieces a generation request passes through, every limit and where it applies, who bills for what, staging against production, what a release and staging acceptance involve, and a glossary."
sources: [api/src/index.js, api/src/protection/body.js, api/src/protection/ledger.js, api/src/protection/policy.js, api/src/pricing.js, api/deploy.sh, api/config/api-gateway.yaml, api/scripts/staging-acceptance.js]
verified: 2026-12-11
---

# Limits, costs and environments: the big picture

A map for reading the detailed pages. It says what each piece is, where each limit applies and who sends each bill, in plain words. It does not repeat numbers or rules: each section links to the page that owns them, and values that code owns are named by file and symbol. Words in **bold** are in the [glossary](#glossary).

## The pieces

HatchPhrase generates phrasebooks with paid AI models. Everything below exists to let anonymous learners use them without letting anyone else spend the money.

```text
Learner's browser: the web app (web/app)
  │  signs in anonymously with Firebase and gets an App Check token from reCAPTCHA Enterprise
  ▼
API Gateway (Google Cloud): lets a request through only with a valid Firebase sign-in token
  ▼
Cloud Run service translation-api: our API server (api/src)
  │  checks the request, asks the ledger for permission, runs the work, records the cost
  ├──▶ Firestore ledger: shared counters for money, concurrency and each caller's allowance
  ▼
Model providers
  ├── Google Gemini, through Vertex AI in the same Google Cloud project
  └── OpenRouter: DeepSeek for English generation; Gemini 3.1 Flash Lite Image
        (served from Google Vertex) for the stamp sheet behind phrasebook artwork
```

There are two complete copies of this: **staging** and **production**, each its own Google Cloud project ([below](#staging-and-production)). The learner's phrasebooks never reach the server's storage: they stay on the device ([card schema](../card-schema.md)).

## One request, step by step

What happens to one generation request, such as "make a phrasebook", in the order the code runs it (`createTranslate` in `api/src/index.js`). A request that fails a step stops there. No step before the provider call costs model money.

| # | Where | What is checked | When it fails |
|---|---|---|---|
| 1 | Browser | The form's own limits: text lengths, at most `PHRASEBOOK_MAX_TOPICS` topics (`api/src/schema/index.ts`) | Nothing is sent |
| 2 | API Gateway | A valid Firebase sign-in token from this project (`api/config/api-gateway.yaml`) | 401 from the gateway |
| 3 | API server | The browser's site is an approved origin (`CORS_ALLOWED_ORIGINS`) | 403 |
| 4 | API server | The **body**: JSON, UTF-8, not compressed, within the route's byte limit (`BODY_LIMITS`) and 10-second read timeout (`BODY_READ_TIMEOUT_MS` in `api/src/protection/body.js`) | 408, 413, 415 or 400 |
| 5 | API server | **Identity**: the caller's anonymous user ID from the gateway, and an App Check token from our own app (`APP_CHECK_APP_IDS`) | 401 or 403 |
| 6 | API server | The input is valid for the route | 400 |
| 7 | Firestore ledger | **Admission**: generation is not paused, and all five limits have room ([limits](#every-limit-and-where-it-applies)). The ledger then holds the request's **reserve** and **weight** | 503 or 429, with a wait time the web app honors |
| 8 | Model providers | The admitted work runs, within a set number of attempts, input size, output size and time ([provider work bounds](../api-design.md#provider-work-bounds)) | 502, or 503 `PROVIDER_BUSY` with a wait time when providers rate-limit `/phrasebook` |
| 9 | Firestore ledger | **Settlement**: the real cost replaces the reserve, or an upper-bound estimate when the provider did not report one, and the slots are freed | The response is still sent; the ledger cleans up after the **lease** |

The body is read before identity is checked (step 4 before step 5), so even a refused request costs a little server memory. The body limit keeps that small.

## Every limit and where it applies

Limits come in layers. The outer ones stop strangers; the inner ones stop a signed-in caller from using too much; the last ones are alarms.

| Limit | Enforced by | Protects against | Owner of the value |
|---|---|---|---|
| Form limits | Web app | Honest mistakes; not a protection, because a script can skip the app | `api/src/schema/index.ts` |
| Sign-in token required | API Gateway | Scripts that never signed in | `api/config/api-gateway.yaml` |
| App Check token required | API server | Signed-in callers that are not our app | `APP_CHECK_APP_IDS` in the [operator settings](deployment.md#operator-settings) |
| Body byte limit and read timeout per route | API server | Oversized or slow-trickled requests sent to exhaust server memory or slots | `BODY_LIMITS` and `BODY_READ_TIMEOUT_MS` in `api/src/protection/body.js` |
| Daily and monthly dollar ceilings, shared by everyone | Ledger | Runaway model spend | `DEFAULT_CONTROL` in `api/src/protection/ledger.js` |
| Global concurrency: paid requests running at once, everyone together | Ledger | Too much paid work at one time | `DEFAULT_CONTROL` |
| Caller concurrency and caller daily allowance (weight units, not dollars) | Ledger | One person or script taking everything | `DEFAULT_CONTROL`; route weights in `buildWorkPlan` (`api/src/protection/policy.js`) |
| Pause | Ledger | Anything: the operator's off switch for all generation | `protection-admin.js pause` ([control and recovery](admission-control.md#control-and-recovery)) |
| Attempts, input size, output size and time per request | API server | One request fanning out into many provider calls | [Provider work bounds](../api-design.md#provider-work-bounds) |
| Server memory, requests per server copy, instance cap, request timeout | Cloud Run | A server copy running out of memory or time, or runaway autoscaling | `api/deploy.sh` (`--memory`, `--concurrency`, `--max-instances` 2 staging / 4 production, `--timeout`); the sizing is in the [memory probe](../evals/results/2026-12-09-api-memory-probe-stamps.md) |
| Spending caps at the providers | OpenRouter and Google Cloud accounts | The last line, if everything above failed | OpenRouter: a prepaid credit balance shared by every key on the account, and a weekly limit on the staging key; Google Cloud: none yet ([monitoring todo](../todo/antsy-aphid/monitoring.md)) |
| Admission alerts and the invoice alert | Cloud Monitoring and Cloud Billing | Spend nobody noticed. They notify only; they stop nothing | [Monitoring](environment-setup.md#monitoring-alerts-and-invoice-budget) |

The ceilings, concurrency and allowances are stored per environment in the ledger's **control document**, starting from `DEFAULT_CONTROL`; after a change to it, `protection-admin.js apply-limits` copies the new values to each environment. `protection-admin.js status` shows an environment's live values ([control and recovery](admission-control.md#control-and-recovery)). The current alpha values and the assumptions behind them are in [reserve and limit assumptions](../todo/antsy-aphid/api-protection.md#reserve-and-limit-assumptions).

Two different "concurrency" settings are easy to mix up:

- **Ledger concurrency** (global and per caller) counts paid generation requests running at once, across all server copies. It controls money.
- **Cloud Run concurrency** counts every request one server copy handles at once, including the ones it is about to refuse. It controls server load. When it is full, Cloud Run starts another copy.

## Who sends a bill

| Bill from | For | Counted by the ledger? | Cap |
|---|---|---|---|
| OpenRouter | DeepSeek English generation, stamp-sheet images from Gemini 3.1 Flash Lite Image | Yes, as estimated model spend | Ledger ceilings; the account's prepaid credits. When they run out, OpenRouter refuses calls (402) and the routes it serves fail |
| Google Cloud, each project's billing account | Gemini through Vertex AI | Yes, as estimated model spend | Ledger ceilings; no account cap |
| Google Cloud, same account | Cloud Run, API Gateway, Firestore, logs, reCAPTCHA Enterprise assessments above the free allowance, monitoring, builds | No | Invoice alert only |
| Firebase | Anonymous sign-in and App Check | No; no separate fee is expected at this scale | — |

The ledger ceilings bound **estimated model spend**, not the invoice: prices come from `api/src/pricing.js`, verified by the operator every 30 days (`PRICING_VERIFIED_AT`). Infrastructure is not capped, only alerted; staging's first week of cost by service is in the [staging cost measurement](../evals/results/2026-12-08-staging-monitoring-cost.md). Measured costs per phrasebook are in [cost to serve](../business.md#cost-to-serve); the price snapshot behind the design is in the [protection decision](../decisions/2026-11-04-api-protection.md#costs-and-budgeting).

## Staging and production

Both run the same code, released from the same commit, staging first ([releasing](deployment.md#releasing)). Everything else is separate: project, web address, gateway, ledger and its limits, provider keys and alerts. Changing a limit or pausing in one never affects the other.

| | Staging | Production |
|---|---|---|
| Who uses it | The owner and test scripts | Learners, by private link at launch |
| Generation now | Paused except while the owner tests | Paused until the launch release ([production](deployment.md#production)) |
| Test-only access | App Check debug tokens, so scripts can act as the app | None, ever |
| Alerts | Admission alerts and the invoice alert provisioned | Not yet ([monitoring todo](../todo/antsy-aphid/monitoring.md)) |

Current state of each environment is owned by [API deployment](deployment.md#production).

## Release and acceptance in plain words

- **Release** (`api/scripts/release.js`): build the web app, pause generation, deploy the API, **verify** it, resume, publish the web app. Staging always goes first, and production refuses a commit that staging has not accepted ([releasing](deployment.md#releasing)).
- **Verify** (`verify-deployment.js`, automatic in every release): checks without tokens that the right commit is live, the service is private, and requests without a sign-in are refused ([verifying](deployment.md#verifying-a-deployment)).
- **Staging acceptance**: proof, before production, that staging protects and serves correctly with real tokens. It has three parts:
  1. **The scripted run** (`staging-acceptance.js run`, about 30 minutes, a few cents). A script plays both a real learner and an attacker: bad and forged tokens, malformed and oversized bodies, every route working, the pause switch, bursts of simultaneous requests, one caller running out of allowance, and simulated crashes. Then it checks the logs ([staging acceptance run](admission-control.md#staging-acceptance-run)).
  2. **The browser check**: the owner creates a phrasebook and opens a phrase breakdown on the staging web app.
  3. **The acceptance window** before the launch: 6 to 8 hours with protection on, spanning 00:00 UTC so the daily reset and token refresh are exercised ([pre-release evidence](../todo/antsy-aphid/api-protection.md#pre-release-evidence)).

  `release.js accept staging` records that it passed. A failure stops the release; it never justifies turning protection off. During the Antsy Aphid alpha, `release.js --auto-accept` replaces parts 2 and 3: a short smoke test of every route accepts staging, production accepts itself once verified, and the full scripted run is repeated only after an API change ([automatic acceptance](deployment.md#releasing)).

## Glossary

- **Admission.** The ledger's yes or no for one request, decided in one Firestore transaction before any paid work. "Admission rejected" means the ledger said no: paused, or a limit is full.
- **Abandoned reservation.** One whose decision took too long. It is cancelled at zero cost, so a late "yes" cannot slip through.
- **App Check.** Google's proof that a request comes from our real app, not a script. On the web it uses reCAPTCHA Enterprise.
- **Anonymous identity, UID.** A Firebase account with no name or email that the app creates silently. Its UID is what per-caller limits count. A person who clears the browser gets a new one.
- **Body.** The data part of a request, here JSON. An **oversized body** is larger than its route allows. A **hostile body** (a word used in testing) is one sent on purpose to hurt the server: oversized, endless, malformed or sent very slowly.
- **Ceiling.** A dollar limit for all callers together, per UTC day or month.
- **Control document.** The ledger record holding an environment's limits and its paused or enabled state.
- **Gateway.** API Gateway: the public front door. It checks the sign-in token and passes the request to the private Cloud Run service.
- **Identity.** Who is calling: the anonymous UID plus App Check proof. "Identity accepted" means both checks passed.
- **Instance, revision.** An instance is one running copy of the API server; Cloud Run adds and removes them with load. A revision is one deployed version of the code.
- **Lease.** How long a reservation may stay open. After it ends, the next admission settles it at its full reserve.
- **Ledger.** The Firestore collections that count money, running requests and allowances. Clients cannot read or write them.
- **Overshoot.** A request that cost more than its reserve. It is recorded and pauses admission until the operator looks.
- **Pause, resume.** The operator's switch for all generation in one environment. Paused requests get 503.
- **Reserve.** The most a request could cost, held against the ceilings while it runs. It is an upper bound, so it is larger than the usual cost.
- **Settlement.** Replacing the reserve with the real cost, or with an estimate from each call's bounds when the provider did not report one, and freeing the slots.
- **RSS.** The memory a server process holds, as the operating system counts it. Cloud Run stops an instance whose memory passes its limit.
- **Status codes.** 400 bad input; 401 no valid sign-in; 403 wrong app or site; 408 body read timed out; 413 body too large; 415 wrong format; 429 the caller's own limit; 502 the provider failed; 503 paused, a shared limit is full, the ledger is unavailable, or providers are rate-limited (`PROVIDER_BUSY`).
- **Weight.** Allowance units per route, charged at admission. A caller's daily allowance is counted in weight, not dollars.
