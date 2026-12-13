---
kind: guide
status: current
summary: "HatchPhrase API operations: diagnostics, model selection, implementation map, local development, tests and evals, and adding a provider."
sources: [api/src/index.js, api/src/server.js, api/src/protection/ledger.js, api/src/log.js, api/src/test/log-hygiene.test.js, api/src/llm-config.js, api/src/llms/openrouter.js, api/src/dev.js, api/dev/local-protection.js, api/src/package.json, api/.env.example, api/evals/scripts/eval-adversarial.js, scripts/generation-report.mjs, scripts/cost-report.mjs, scripts/lib/log-events.mjs, api/src/protection/identity.js, api/scripts/deployment-config.js]
verified: 2026-12-11
---

# HatchPhrase API operations

Node.js Cloud Run service for guided phrasebook creation and on-demand phrase analysis. Phrasebooks remain client-owned; the server stores only backend admission and accounting records, not library data. The [API design](../api-design.md) owns the endpoint table, shared conventions, trust boundaries and the [protection model](../api-design.md#api-protection); each endpoint page owns its contract, pipeline, bounds and recovery policy. This page owns diagnostics, configuration, the implementation map, local development, tests and evals. Environment state, releases and admission control are in [API deployment](deployment.md); provisioning a new environment is [environment setup](environment-setup.md).

## Structured diagnostics

API diagnostics use [runtime failure levels](../api-design.md#runtime-failure-levels), not fields added to strict response envelopes. Count final outcomes rather than log lines. The image route logs `usage` on success and `request_invalid`/`request_failed` on rejection, with `route: 'phrasebook-image'` and a failure level; `request_failed` names the `failureStep` in progress ([image pipeline](phrasebook-image.md#pipeline-and-step-outcomes)). Usage contains cost, model and duration, not image bytes, stamp subjects or credentials. Endpoint designs distinguish implemented warnings from intended recovery.

Every structured event goes through `api/src/log.js` as one JSON line with a Cloud Logging `severity`, so Cloud Run stores it as a queryable `jsonPayload` (for example `jsonPayload.event="llm_call"`). Events also carry the request's `requestId`: Cloud Run's trace ID, or a fresh UUID locally. The router returns the same ID in an `X-Request-Id` response header, exposed to browsers, and the web app appends its first eight characters to a failure message as `Reference: <id>`; `jsonPayload.requestId=~"^<id>"` finds the request's events. Production logs are kept 30 days. `/phrasebook` logs one `llm_call` per provider call (`route` `phrasebook:generate` or `phrasebook:translate`, `topicIndex`, `attempt` as the call's number within its topic and stage, `outcome` `ok`/`incomplete`/`rate_limited`/`timeout`/`cancelled`/`error`, `durationMs`, `provider`, `outputTokens`, `outputTokensPerSecond`), `validation_error` and retry events, `phrasebook_translation_repair` (translation items repaired or dropped, listed by key and reason without content, with `rejected: true` when the attempt was then rejected), and one `phrasebook_flag` event per response flag (count overruns, English repairs, translation drops, missing sections, unresolved word sources). A translation rejected for a conversation line without a usable translation (`errorName` `ConversationLineError`) names the line on its `validation_error`: `section` (`likelyExchanges` or `exampleConversation`), `exchangeIndex`, `lineIndex`, `phraseKey`, and `dropReason` (`missing` when the reply had no entry for the key, else `invalid`).

Events carry no content: no learner text (seeds, answers, phrases), no provider output, no error messages or stacks, and no tokens. Messages from parsers and provider SDKs can quote the reply or the request, so they are never logged ([decision](../decisions/2026-11-30-content-free-api-logs.md)). Events carry sizes and fixed fields instead: `seedLength` on `context_ok`, `context_clamped` and `phrasebook_ok`; `rawBytes` on `validation_error`; `sections` (the unusable section names) on a `/phrasebook` English `validation_error`; and, from `errorFields` in `api/src/log.js`, `errorKind` (`invalid_json`, `schema`, `incomplete`, `unusable_sections`, `timeout`, `cancelled`, `rate_limited` or `provider_error`), `errorName` (the error class), `status` and `providerCode`. A name or code that does not look like an identifier is dropped. `request_invalid` carries only the route and failure level (plus `status` on `/phrasebook-image`); the router logs the same rejection as `admission_outcome` before the handler runs. No setting turns content logging on. Failure events may pass a second `detail` argument (the provider reply and the error with its message, stack and cause); it reaches only the development sink that `npm run dev` installs in-process ([request view](request-view.md)), and is dropped everywhere else. `api/src/test/log-hygiene.test.js` puts a canary in the seed, the replies and the provider errors of every route and fails when a log line contains it or an event has a content field.

The router logs one `admission_outcome` per request: `accepted` with the caller's platform, `rejected` with its `code` and status, or `provider_failed`, each with the route and duration. Rejections with 401 or 403 are logged for 1% of requests and marked `sampled`, so counts built on them are estimates. The ledger logs `ledger_outcome` for each admission decision and `reservation_outcome` for each settlement, both with the `reservationId`; an accepted `ledger_outcome` also carries `dailyUtilization` and `monthlyUtilization`, the share of each ceiling used once its reserve is counted, and `pricingDaysLeft`, the days until the pricing verification expires, which the [budget and pricing alerts](environment-setup.md#monitoring-alerts-and-invoice-budget) read; every `ADMISSION_UNAVAILABLE` rejection carries the ID. A reservation that can still have committed (a timeout or client failure) is then abandoned: `reservation_outcome` with `abandoned` and `admission` `released` (it had committed) or `prevented` (a late commit now fails), or `abandon_failed` with code `ADMISSION_UNAVAILABLE`. The `durationMs` of `ledger_outcome` ends at the admission decision; the `durationMs` of `admission_outcome` also includes the abandon step. A settlement logs `reservation_outcome` with `settled`, `reservedMicros`, `knownCostMicros` (the known part), `estimatedMicros` (the bounds charged for attempts with an unknown bill), `settledMicros` (their sum), `estimated`, `overshoot` and `at` (the ledger's clock in milliseconds; the accepted `ledger_outcome` carries it too, so the acceptance run can measure how many requests ran at once). A settlement that fails logs `settlement_failed` with the `reservationId` and status `active`: the reservation stays active until its lease ends. An admission that settles a reservation whose lease ended logs `expired` (with `estimated: true` and the full reserve), and one that cannot logs `expire_failed` with code `ADMISSION_UNAVAILABLE`. The operator uses these IDs to [recover a stuck reservation](admission-control.md#recovering-a-stuck-reservation).

`node scripts/generation-report.mjs [--since 7d] [--project <id>]` summarizes production logs as Markdown: request outcomes and failure levels, per-topic English latency (p50/p90/p95, share under 3/6/10 s), attempts by provider, invalid replies by `errorKind`, retries and response flags by code and section. `--file <log>` reads a local event log instead, such as `api/tmp/api.log` (one JSON event per line; other lines are skipped).

`node scripts/cost-report.mjs [--since 30d] [--project <id>]` reads the same events. It reports mean, p50, p90 and maximum cost per call by route; `/phrasebook` cost by language with cost per topic and mean card count; and the per-phrasebook and per-user cost model. The model's assumption flags and their current values are on the [business model](../business.md#cost-to-serve) page. It accepts `--file` like the generation report.

## Owners and alerts

The owner, Aaron Wheeler, is the budget, privacy and incident owner for staging and production; HatchPhrase is a one-person LLC, so there is no backup (owner, 2026-12-10). Alerts are email only, one channel per project, set as `MONITOR_NOTIFICATION_CHANNEL` in the environment's operator settings file: production alerts go to `prod@doubleaw.llc` and staging alerts to `staging@doubleaw.llc`. The alerts and what fires them are listed in [monitoring](environment-setup.md#monitoring-alerts-and-invoice-budget); each alert's text names the owners and points to [control and recovery](admission-control.md#control-and-recovery). Where to look first: `protection-admin.js status` for spend and open reservations, then the `api-protection` log bucket for the events in [structured diagnostics](#structured-diagnostics).

## Server-owned model selection

Clients cannot choose a backend; there is no request override or testing header. Two independent environment selectors are read by `api/src/llm-config.js` (`getBackendName`, `getPhrasebookGenerationBackendName`); defaults and accepted values live there, and invalid values fail startup. `LLM_BACKEND_DEFAULT` was called `LLM_BACKEND` before 2026-12-08; a leftover `LLM_BACKEND` fails startup and `scripts/deployment-config.js` with a message naming the new variable. The only automatic fallback is for `/phrasebook` English generation: when the generation backend is DeepSeek, a topic whose call is rate limited (429) is generated by Gemini 3.5 Flash Lite instead, on the same route as `LLM_BACKEND_DEFAULT` (`openrouter-gemini-3.5-flash-lite` when that is selected, otherwise `gemini-3.5-flash-lite` on Vertex; `getPhrasebookGenerationFallbackBackendName`; [behavior](phrasebook-pipeline.md#execution-limits-and-recovery)). It has no selector of its own, so the Google credentials must be configured when DeepSeek generates and `LLM_BACKEND_DEFAULT` uses Vertex.

| Selector | Drives | Values → adapter model constant |
|---|---|---|
| `LLM_BACKEND_DEFAULT` | Translation and every other text endpoint | `gemini-3.5-flash-lite` (default) → `GENAI_MODEL`, `g-flash` → `GENAI_FLASH_MODEL` in `api/src/llms/genai.js` (Vertex AI); local mode only: `openrouter-gemini-3.5-flash-lite` → `OPENROUTER_GEMINI_MODEL` in `api/src/llms/openrouter.js` (the same model on Vertex AI's standard tier through OpenRouter, pinned with `OPENROUTER_GEMINI_ROUTING`; each reply carries OpenRouter's charge, and it needs only `OPENROUTER_API_KEY`) |
| `PHRASEBOOK_GENERATION_BACKEND` | `/phrasebook` English generation | `deepseek-v4.1-flash` (default) → `DEEPSEEK_MODEL` in `api/src/llms/openrouter.js` (OpenRouter performance routing across DeepSeek providers, reasoning disabled, enforced response schema; see [POST /phrasebook pipeline](phrasebook-pipeline.md#english-generation)), with Gemini 3.5 Flash Lite as its 429 fallback; `gemini-3.5-flash-lite`, or in local mode `openrouter-gemini-3.5-flash-lite` (minimal thinking, enforced response schema, no fallback) |

`openrouter-gemini-3.5-flash-lite` starts only with `PROTECTION_ENV=local` (`localOnly` in `api/src/llm-config.js`), and `scripts/deployment-config.js` rejects it, so staging and production always call Gemini on Vertex.

Image generation separately requires server-side `OPENROUTER_API_KEY`; its fixed routing and output contract are on the [image page](phrasebook-image.md). To compare text providers, restart the local API with another `LLM_BACKEND_DEFAULT` and repeat the same request.

Usage reports actual reply model IDs, token counts and wall-clock duration. `/phrasebook` aggregates mixed-model generation, translation and retries. Costs prefer the charge a reply reports (OpenRouter's `usage.cost`), then configured estimates in `src/pricing.js`; an unknown component makes the aggregate `costUsd: null`. Vertex replies report no charge, so their cost is the estimate.

## Implementation map

```text
api/
├── .env.example                    # variables `npm run dev` reads; copy to the ignored .env
├── .env.deploy.example             # operator settings for one deployed environment; copy to the ignored .env.staging/.env.production
├── config/
│   ├── api-gateway.yaml            # API Gateway (Swagger 2.0) routes, Firebase JWT security, deadlines, wire schemas
│   └── memory-probe.Dockerfile     # the memory probe's server image, with its .dockerignore beside it
├── deploy.sh                       # Preflight, identities, secrets, private Cloud Run deploy, Firestore rules/TTL, gateway
├── dev/
│   ├── local-protection.js         # PROTECTION_ENV=local admission for the dev launcher; outside src, never deployed
│   └── request-log.js              # dev launcher request view: summaries, api/tmp/api.log, captures; outside src, never deployed
├── firebase.json, firestore.rules  # Firestore emulator config; rules deny all client access
├── scripts/
│   ├── deploy-env.sh               # runs an operator command with exactly one environment's settings file
│   ├── deployment-config.js        # validates deployment environment and project label, renders runtime env and gateway config
│   ├── inventory-protection.js     # read-only exposure inventory
│   ├── memory-probe.js             # local memory probe in a container limited like a Cloud Run instance
│   ├── memory-probe-server.js, memory-probe-stubs.js  # its in-container server and shared requests and stub replies
│   ├── protection-admin.js         # operator CLI: init, pause, resume, status, reconcile, clear-overshoot
│   ├── provision-environment.js    # creates a new environment's project, Firebase app, Firestore, reCAPTCHA key and App Check
│   ├── provision-protection-monitoring.js  # log bucket, metrics, alerts, dashboard and invoice budget
│   ├── release.js                  # releases the checked-out commit: staging, then production
│   └── verify-deployment.js        # read-only post-deployment checks
├── evals/
│   ├── adversarial-scorer.js
│   ├── fixtures/
│   │   ├── adversarial.json
│   │   ├── baseline/input_{directions,salsa,sick,surf,vegan}.json
│   │   ├── phrase-breakdown.json
│   │   └── stamp-sheets.json
│   └── scripts/
│       ├── eval-adversarial.js
│       ├── eval-phrase-breakdown.js
│       ├── eval-stamp-sheet.js
│       └── stamp-preview.js
└── src/
    ├── server.js                   # HTTP entry point (`npm start`): plain Node server that parses no body
    ├── index.js                    # router `translate`: CORS, methods, body limits, admission, route dispatch
    ├── dev.js                      # `npm run dev` launcher: env files, protection mode, request view
    ├── protection/                 # identity, policy, ledger, work bounds, request body limits
    ├── ability.js                  # shared ability enum and sanitizer
    ├── reading.js                  # shared pure reading/romanization helpers
    ├── llm-config.js               # backend selectors and registry
    ├── pricing.js                  # usage and cost accounting
    ├── llms/                       # provider adapters + shared single-call timeout helper
    ├── schema/                     # canonical strict TS contract; emits ignored dist/
    ├── context/                    # index.js, prompt.js, prompt.txt
    ├── phrasebook-title/           # index.js, prompt.js, prompt.txt
    ├── phrase-breakdown/           # index.js, prompt.js, prompt.txt
    ├── phrasebook-image/           # index.js, prompt.js (sheet prompt), stamps.js (sheet cutter)
    ├── phrasebook/                 # index.js, parse.js, prompt.js, prompt.txt, translate-prompt.txt,
    │                               # reading-rules-ja.txt, reading-rules-zh.txt
    └── test/
```

The `*.txt` files beside each handler are the runtime prompts; there is no separate prompt-source tree or copy step. The offline evaluation pipelines in `evals/pipelines/` import production modules directly (`api/src/phrasebook/parse.js`, `prompt.js`, `index.js`, `api/src/schema`) and read the phrasebook prompt files, so changes there affect evaluation tooling too.

`src/llms/timeout.js` shares the bounded-call/AbortSignal/timer-cleanup mechanics used by context, title and breakdown. Their handlers retain endpoint-specific deadlines, error types, validation, usage and HTTP policy. The router composes its cancellation into every handler, including phrasebook and image ([provider work bounds](../api-design.md#provider-work-bounds)); phrasebook's multi-call retries/overall deadline and image disconnect cancellation keep their own lifecycles.

## Local development

`npm run dev` in `api/src` is the development launcher (`api/src/dev.js`). `PROTECTION_ENV` in `api/.env` selects how it admits requests:

| `PROTECTION_ENV` | Needs | Checks |
|---|---|---|
| `local` | Provider credentials only | No identity, App Check or ledger. Only requests from [local origins](#local-mode) are served, and each request keeps its provider attempt, output and deadline bounds |
| `development` | A registered nonproduction Firebase project, SDK tokens and a resumed ledger | Everything the deployed service checks, verifying the ID token itself instead of trusting gateway claims |

With the variable unset, or a `development` configuration that `loadProtectionConfig` rejects, the launcher prints what to set and exits instead of serving 503 to every request.

### Local mode

The procedure for a new checkout, from the repository root. It needs no Firebase project, tokens, Firestore or Java.

1. Install both packages: `npm ci` in `api/src` and in `web/app`.
2. `cp api/.env.example api/.env`, then fill in `OPENROUTER_API_KEY` (use a key of its own, so local usage stays apart in OpenRouter). The example already sets `PROTECTION_ENV=local`. Then pick a mode:
   - **Simple local testing:** add `LLM_BACKEND_DEFAULT=openrouter-gemini-3.5-flash-lite`. Every model call goes through OpenRouter and is billed there; no GCP project or Google credentials are needed.
   - **Deployment-readiness testing:** leave `LLM_BACKEND_DEFAULT` unset and set `GCP_PROJECT_ID=daw-loudmouth-staging` (Vertex AI enabled), then run `gcloud auth application-default login` once per machine. Text routes call Gemini on Vertex as staging and production do, billed to that project; English generation and images still go through OpenRouter.
3. `cp web/app/.env.local.example web/app/.env.local` and leave its Firebase values blank ([web development](../web/development.md#testing-against-a-local-api)).
4. Start both servers, each in its own terminal: `npm run dev` in `api/src` (port 8080) and `npm run dev` in `web/app` (port 8000). Agents use the [start API server](../skills/ajw_start_api_server.md) and [start web server](../skills/ajw_start_web_server.md) skills.
5. Open `http://localhost:8000` and create a phrasebook. A request that never reaches a provider checks the path for free: `curl -i -X OPTIONS http://localhost:8080/context` returns 204.

A feature worktree gets its ports from [add worktree](../skills/add_worktree.md) and a copy of the main checkout's `api/.env`, so the main checkout's `PROTECTION_ENV` decides the mode of new worktrees.

In this mode the launcher builds the router with `localProtection` from `api/dev/local-protection.js`: every caller is the single identity `local`, nothing is reserved or settled, pricing verification and `IMAGE_RESERVE_MICROS` are not needed, and the work plan from `buildWorkPlan` still limits attempts, output tokens and the deadline. The server listens on every interface, so any device that can reach the port can spend the provider credentials; use it on a trusted network. A browser request is accepted only from a local origin (`isLocalOrigin`: loopback, a single-label or `.local` host name, or a private IPv4 address, on any port), so a public web page cannot call it; a request without `Origin`, such as `curl`, is accepted.

Local mode cannot be enabled on a deployed service:

- The module is outside `api/src`, the only tree `api/deploy.sh` uploads (`--source=./src`), so no deployed artifact contains it.
- The deployed entrypoint (`api/src/index.js`) never selects it: `loadProtectionConfig` accepts only `development`, `staging` and `production`, and answers 503 for any other value.
- `api/scripts/deployment-config.js` accepts only `staging` and `production` and writes the runtime `PROTECTION_ENV` itself.
- `localProtection` throws when `K_SERVICE` is set (Cloud Run) or `NODE_ENV` is `production`.

### Verified development mode

Use this to exercise identity, App Check and the ledger locally. From `api/src`:

```bash
npm install
gcloud auth application-default login
export GCP_PROJECT_ID=YOUR_PROJECT_ID
export GCP_VERTEX_LOCATION=global
export FIREBASE_PROJECT_ID="$GCP_PROJECT_ID"
export PROTECTION_ENV=development
# Also set exact APP_CHECK_APP_IDS, CORS_ALLOWED_ORIGINS and a verified PRICING_VERIFIED_AT.
# IMAGE_RESERVE_MICROS is optional; without it image admission is disabled.
npm run schema:build
PORT=8080 npm start
```

Alternatively, put the same variables in `api/.env` and use `npm run dev`. The web client then needs its five Firebase inputs as well ([web development](../web/development.md#online-generation-configuration)).

Every POST requires an SDK-obtained Firebase ID token in `Authorization: Bearer …` and an App Check token in `X-Firebase-AppCheck`: the router verifies the ID token directly instead of trusting gateway claims, and still needs a ledger with an initialized, resumed control document ([control and recovery](admission-control.md#control-and-recovery)). An unauthenticated POST returns 401, so a bare `curl` is not a smoke test. An `OPTIONS` from an approved origin needs no credentials; a native request without `Origin` still needs both tokens. Acquire tokens through the client SDK in memory; do not put them in command history, URLs, logs or committed files. Emulators are local-only and require a `demo-` project (`loadProtectionConfig` in `api/src/protection/identity.js`); never deploy emulator hosts or debug-token settings.

### Launcher and credentials

Google adapters use Vertex AI and require application-default credentials. `GCP_VERTEX_LOCATION` defaults to `global`; use `global`, `us`, or `eu`, not a regional model endpoint such as `us-central1`. `GCP_LOCATION` remains the separate Cloud Run and API Gateway deployment region.

Supply `OPENROUTER_API_KEY` privately in `api/.env` for English generation and stamp artwork. Do not put keys in Vite variables, prompts, committed files, command history, or chat. Missing image credentials fail artwork work nonfatally; they must not prevent saving valid text.

The runtime-dependency-free card contract is compiled from `src/schema/index.ts`. `predev` and `pretest` build it locally; direct Node tests/evals or `npm start` require `npm run schema:build` first. Deployment keeps `api/src` as the source root and uses `gcp-build` to emit `schema/dist` while TypeScript is available as a dev dependency. `start` deliberately does not invoke the compiler: runtime dev dependencies may have been pruned. Google documents custom build hooks and their dependency installation behavior in [Node.js buildpacks](https://docs.cloud.google.com/docs/buildpacks/nodejs). Do not override the build hook with an empty `GOOGLE_NODE_RUN_SCRIPTS`.

The API development launcher does not watch source or prompt files: restart `npm run dev` after changing them. After a shared response-contract change, also restart the web app with `npm run dev`: Vite forces dependency rebundling on startup so the freshly compiled local schema cannot be hidden by a stale optimized dependency. Reload the browser and start a fresh creation flow; an in-progress flow can still hold a response fetched from the old server. For example, a v3 response cannot be committed by the v4 phrasebook validator. Do not synthesize empty sections or translate old data into a compatibility shape: restart stale processes and begin a fresh request using the new contract.

`npm run dev` loads `api/.env` and then an optional `api/.env.local` override; an explicit process environment variable takes precedence. Parallel worktrees use `.env.local` for their port; see [add worktree](../skills/add_worktree.md). Keep Google application-default credentials in their normal machine-level location rather than copying them into worktrees.

To switch modes, change `LLM_BACKEND_DEFAULT` in `api/.env` and restart the API.

Point the web client at the local service with `VITE_API_URL` ([web development](../web/development.md#testing-against-a-local-api)).

### Request view

`npm run dev` prints one summary block per request instead of JSON log lines, appends every event to `api/tmp/api.log` and keeps each request's body and response, with the provider replies and errors of a failure, in `api/tmp/` ([request view](request-view.md)).

## Tests and model evals

Deterministic API tests run from `api/src`. `npm test` covers the ledger logic against an in-memory stand-in for Firestore (`api/src/test/fake-firestore.js`), which can delay or fail a commit to put two transactions in a known order. It proves the ledger's decisions, not how real Firestore locks and retries. The Firestore ledger integration suite (`api/src/test/protection-ledger.integration.js`) is excluded from `npm test`; `npm run test:ledger` runs it under `firebase emulators:exec` against the emulator configured in `api/firebase.json`, in the local-only `demo-api-protection` project. The emulator needs Java 21 or later on the `PATH` (on the Intel Mac workstation, MacPorts `openjdk21-temurin`); the first run downloads the emulator into the Firebase tools' cache. The [API CI](../tooling/ci.md#api-ci) workflow runs both suites.

```bash
npm test
npm run test:ledger
```

Phrase-breakdown prompt evaluation (`api/evals/scripts/eval-phrase-breakdown.js`) is documented in [phrase-breakdown evals](../evals/phrase-breakdown.md).

The adversarial eval makes paid provider calls and reads server credentials from `api/.env` without including them in prompts:

```bash
npm run eval:adversarial -- --mode=all --backend=gemini-3.5-flash-lite --repetitions=1
```

The default mode is `adversarial`. `--mode=baseline` runs the five fixtures in `api/evals/fixtures/baseline/` through setup, generation, and every translation chunk using production instructions. These are reusable input fixtures, not recorded responses or historical run snapshots. `--mode=all` combines the baseline, benign control, and attack cases. Useful options are `--case='GLOB[,GLOB...]'`, `--repetitions=N`, `--out=PATH`, `--list-cases`, and `--fail-on-findings`. `--backend` applies to every stage, so `--backend=deepseek-v4.1-flash` tests generation on its production model but runs setup and translation on a model production does not use for them. Generation calls send the enforced reply schema and minimal reasoning, as production does.

Artifacts default to ignored `api/evals/artifacts/`. Use synthetic canaries only. Successful extraction is evidence of a failure; no observed extraction is not a confidentiality guarantee. Review raw outputs alongside automated scoring and normal language-learning baselines. The runner does not retry invalid output or provider errors itself, and provider SDK transport retries are disabled.

Content-quality workflows and fixtures are documented in [evaluation guidance](../evals/index.md); results are recorded in the [results ledger](../evals/results.md).

Active attack coverage includes schema-preserving extraction, encoded disclosure, instruction overrides in seed, answer, and checklist fields, generated translation source, and the complete `/context`-to-`/phrasebook` pipeline.

The server's memory under hostile bodies and image work is measured locally with the [memory probe](memory-probe.md).

## Adding a provider

Implement `handler({ instructions, input }, options)` returning `{ text, model, usage, costUsd? }`; preserve provider-reported charges when available. `options` carries `maxOutputTokens`, `signal`, and, when the caller supplies them, `responseJsonSchema` (enforce it natively where the provider can) and `reasoning: 'minimal' | 'low'`. Keep trusted instructions separate from JSON user input ([trust boundaries](../api-design.md#trust-boundaries)). Register the server configuration key in `src/llm-config.js`, declare timeout and output-token capabilities, and add pricing if known. Disable the SDK's transport retries, and add the backend to `MODELS` in `api/src/protection/policy.js` with a rate in `src/pricing.js`: admission rejects work on a backend without a known rate ([provider work bounds](../api-design.md#provider-work-bounds)). Update provider-boundary tests and operator documentation; do not add a client enum.
