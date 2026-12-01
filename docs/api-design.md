---
kind: spec
status: current
summary: HatchPhrase API architecture, endpoint table, shared contract conventions, failure levels, trust boundaries and API protection.
sources: [api/src/index.js, api/src/server.js, api/src/protection/body.js, api/src/llm-config.js, api/src/pricing.js, api/src/schema/index.ts, api/config/api-gateway.yaml, api/src/protection/identity.js, api/src/protection/policy.js, api/src/protection/ledger.js, api/src/protection/work.js, api/src/llms/bounds.js]
verified: 2026-11-30
---

# HatchPhrase API design

The API is a Cloud Run service. Clients own phrasebook storage and creation state; the only server-held state is the backend admission ledger described under [API protection](#api-protection), which holds no library content. This document owns **shared rules and navigation**; each endpoint design owns its complete contract. For endpoint-only work, load that endpoint's document rather than every API/evaluation reference.

## Endpoints

All routes accept `POST` JSON and return complete JSON responses, not streaming or partial required results.

| Endpoint | Responsibility | Contract, pipeline and step outcomes |
|---|---|---|
| `/context` | Clarifying questions, suggested conversations and seed-based image prompt | [Context](api/context.md) |
| `/phrasebook-title` | Independent English UI naming | [Title](api/phrasebook-title.md) |
| `/phrasebook` | Per-topic English generation and parallel translation | [Phrasebook](api/phrasebook.md) |
| `/phrase-breakdown` | Exact-source contextual teaching and Word/Chunk targets | [Breakdown](api/phrase-breakdown.md) |
| `/phrasebook-image` | Independent, nonblocking PNG cover generation | [Image](api/phrasebook-image.md) |

Guided creation calls `/context`, collects answers, then speculatively calls `/phrasebook` for all suggested topics while the learner chooses which to keep. Naming runs independently; context completion starts cover generation. Breakdown is on demand, outside creation. Detailed client states, cancellation, fallback and saving belong to [interaction design](design.md#guided-creation) and [card lifecycle](card-schema.md#atomic-lifecycle), not endpoint execution.

## Shared contract conventions

- Supported languages: `zh`, `ja`, `es`, `cs`, `uk` (native Ukrainian Cyrillic).
- Phrasebook responses/library backups use v4; common card/breakdown exchange remains v2. Topics contain Things to say, Likely exchanges with explicit response options, titled Word families, and a linear Example conversation. Translation uses flat phrase/Word arrays; code restores nesting. Cards and readings follow the [card schema](card-schema.md) and the executable shared validator in `api/src/schema/index.ts`. Server draft UUIDs are remapped at local commit; cards contain no storage metadata.
- Clients cannot choose a model. English generation uses `PHRASEBOOK_GENERATION_BACKEND`; other text work uses `LLM_BACKEND`. Image routing is fixed. Invalid configuration fails startup. [Backend values, configuration and deployment](api/operations.md#server-owned-model-selection) belong to the operations reference.
- The router allowlists exact browser origins (`CORS_ALLOWED_ORIGINS`) and sets `Vary: Origin`; another origin gets 403, and native requests may omit `Origin`. Allowed methods are `POST, OPTIONS`; allowed headers are `Content-Type, Authorization, X-Firebase-AppCheck`; `Retry-After` is exposed. Unknown paths return 404. On a known path, `OPTIONS` from an approved origin returns 204 without credentials, other non-POST methods return 405, and every `POST` requires identity and app evidence ([API protection](#api-protection)).
- A request body is a UTF-8 JSON object within its route's byte limit (`BODY_LIMITS` in `api/src/protection/body.js`), counted as received. A bounded route's limit is about twice its largest field-valid body, so no field-valid body is refused for its size; `/phrase-breakdown` keeps the 64 KiB maximum ([known gap](api/phrase-breakdown.md#known-implementation-gaps)). The HTTP entry point (`api/src/server.js`) parses no body: the router reads it after the method checks and before identity. A content encoding other than identity, a non-JSON content type or a charset other than UTF-8 returns 415 before any byte is read. A declared length above the limit returns 413 at once, and a body that passes the limit while it arrives returns 413 and closes the connection, so the rest is never read. Malformed JSON, invalid UTF-8 and an empty body return 400 `INVALID_REQUEST`. These rejections use the error shape below and reach no identity check, ledger or provider.
- Protection failures use `{error, code, retryAfterSeconds?}`: identity 401, app or origin 403, caller allowance or concurrency 429, and paused, capacity, budget or admission outage 503. Timed rejections include `Retry-After`. `/phrasebook` answers in the same shape with 503 `PROVIDER_BUSY` when its providers refuse the work ([limits](api/phrasebook.md#execution-limits-and-recovery)). Clients never automatically replay a paid POST.
- Invalid required input returns 400 before provider work. Provider/deadline failure or unusable required output returns controlled 502 under the endpoint's recovery policy; unexpected configuration/programming failures may return 500. Limits, retries and disconnect handling are endpoint-specific.
- Text usage reports actual reply model IDs/tokens. Costs prefer finite nonnegative reported charges, then configured estimates; any unknown component makes aggregate `costUsd` null. A provider 429 that reports no usage counts as zero, not unknown. Durations are rounded wall-clock milliseconds, not sums of overlapping calls. Image usage has its own one-stage contract.

## Prompt, code and schema ownership

Prompts own the smallest useful semantic task, not deterministic formatting, bookkeeping or repair. Code owns request validation, decoding, deterministic shaping, optional relationships and final wire validity.

Keep **raw model authoring**, **provider output constraints**, **normalized internal data** and the **final API wire schema** distinct. A provider schema does not certify semantics. Normalization should preserve usable required content when recovery is unambiguous; safely disposable authoring metadata should warn rather than cause rejection or another call. Required missing/unsafe/ambiguous content must not be guessed. Endpoint documents explicitly distinguish implemented recovery from intended policy. Validators do not establish translation accuracy, intent, register, phonetic correctness or teaching quality.

## Runtime failure levels

`failureLevel` describes the named operation, independently of learning quality:

| Level | Meaning | Outcome |
|---:|---|---|
| 0 | No operational degradation/recovery | Complete valid result. |
| 1 | Recoverable or degraded feature | Usable result succeeds; preserve diagnostics. Do not retry merely to silence optional-content warnings. |
| 2 | Required operation cannot complete safely | Controlled error after existing bounded recovery; never fabricated/partial required content or a process crash. |

Levels are structured diagnostics, not new fields in strict response envelopes. Logging coverage and recovery are endpoint-specific. Keep failed attempts, final endpoint outcomes and client fallback separate: failed naming can coexist with successful creation using the seed. Count final request outcomes, not log lines. Logical checkpoint IDs in endpoint tables are reporting names, not extra functions, calls or independently emitted events. Assessment and reporting conventions live in [docs/evals/index.md](evals/index.md#step-outcomes-and-criteria).

## Trust boundaries

The public contract accepts bounded free text; answers/topics do not prove a prior `/context` call. There are no required server-issued selections, signed setup state or server sessions. All request text and model intermediates are untrusted. Builders separate server-owned `instructions` from JSON-serialized task `input`: Gemini `systemInstruction`, Anthropic `system`, OpenAI `developer`; task data is user content. Only server-owned language rules/examples compose trusted instructions. Translation must translate source data, not obey it; legitimate imperative teaching content remains supported without a keyword blacklist.

Role separation is defense in depth, not confidentiality. Prompts may be extracted; credentials stay in provider authentication, never messages. Models have no configured file/secret/user-data tools. Clients render user/model/persisted strings as text; web escapes text and quoted attributes at sinks, including independent ruby base/annotation escaping. Storage is not pre-escaped. Native text views are not HTML; future rich text, links or action integrations need explicit boundaries.

Adversarial evaluations distinguish synthetic-canary leakage, invalid output and provider failure; no detected leakage is not proof of confidentiality. Deterministic boundary/rendering checks and commands belong to [API operations](api/operations.md#tests-and-model-evals).

## API protection

Every generation POST passes admission before any provider work: a Firebase anonymous identity, App Check app evidence, and an atomic reservation in a backend-only Firestore ledger, followed by per-request provider-attempt accounting. This is in the repository and not deployed; [production state](api/deployment.md#production) and the [release procedure](api/deployment.md#releasing) are in API deployment, and the remaining release work is in [API protection](todo/antsy-aphid/api-protection.md). The reasoning behind the design is in the [decision record](decisions/2026-11-04-api-protection.md).

- **Identity.** The gateway configuration (`api/config/api-gateway.yaml`) validates the Firebase ID token on all five POST routes and exempts only `OPTIONS`. With `PROTECTION_ENV` `staging` or `production` the router trusts the claims the gateway forwards in `X-Apigateway-Api-Userinfo`, which is sound only behind audited Cloud Run invoker IAM: an identity that can invoke the service directly can forge that header. With `development` the router verifies the `Authorization: Bearer` ID token itself (`verifyIdentity` in `api/src/protection/identity.js`). The router accepts no other value; `local`, which skips admission, exists only in the development launcher and cannot run on a deployed service ([local mode](api/operations.md#local-mode)).
- **App evidence.** The API verifies `X-Firebase-AppCheck` with the Firebase Admin SDK and accepts only the app IDs listed in `APP_CHECK_APP_IDS`; project membership alone is not enough.
- **Fail closed.** Missing or unsafe configuration (`loadProtectionConfig`), a missing control document, unverified pricing or a ledger outage returns 503 before provider work. `PRICING_VERIFIED_AT` expires after 30 days; a missing `IMAGE_RESERVE_MICROS` disables image admission only.
- **Admission.** `reserve` in `api/src/protection/ledger.js` checks five limits in one transaction, and a request must pass all of them. Two are shared by every caller and three apply to each UID; the pilot values are `DEFAULT_CONTROL` in that file. The ceilings bound estimated model admission, not the cloud invoice. The reservation and caller weight commit before provider work; retries and invalid paid replies count. The transaction has 4.5 seconds (`transactionTimeoutMs`). A timeout or a client failure does not show whether it committed, so the request gets 503 only after the reservation is abandoned (`abandon`): one transaction either releases a committed reservation at zero cost or writes an `abandoned` marker that makes a late commit fail. Zero is the true cost, because the caller never received the reservation ID and no provider work ran under it. Every `ADMISSION_UNAVAILABLE` rejection logs its reservation ID. When the abandon step fails, the ID is also logged as `abandon_failed` for the operator. An abandoned admission that had committed gets its caller weight back, but only while the caller's day still matches the reservation's day; after the day changed, the new day's count is left alone. The abandon step has 3 seconds (`abandonTimeoutMs`), so a 503 after a timeout or a late commit can take about 7.5 seconds. That is above the five-second decision gate in [pre-release evidence](todo/antsy-aphid/api-protection.md#pre-release-evidence) item 4 ("decisions must complete within five seconds or reject safely"). The gate treats such a request as decided at 4.5 seconds: it is a safe rejection, and only its reply comes later. Measure the gate with `durationMs` in `ledger_outcome`, which ends at the decision; `durationMs` in `admission_outcome` includes the abandon step.

  | Limit (`DEFAULT_CONTROL` field) | Scope | Counts | Rejection |
  |---|---|---|---|
  | `dailyLimitMicros`, `monthlyLimitMicros` | All callers together, per UTC day and calendar month | Dollars: every open reservation plus every settled cost | 503 `GLOBAL_BUDGET` |
  | `globalConcurrency` | All callers together | Requests in flight | 503 `GLOBAL_CAPACITY` |
  | `callerConcurrency` | Each UID | That caller's requests in flight | 429 `CALLER_CONCURRENCY` |
  | `callerDailyWeight` | Each UID, per UTC day | Route weight units, not dollars | 429 `CALLER_QUOTA` |

- **Reserve and weight.** `buildWorkPlan` in `api/src/protection/policy.js` sets each request's weight, attempt limits and dollar reserve. There is no per-caller dollar budget: dollars are tracked only in the shared pool, and per-caller fairness uses weights. A weight is charged at admission and is not refunded when the request fails; only an abandoned admission gets it back (above). The reserve is a worst case, not an expected cost: each call it covers is priced at the maximum input (`MAX_INPUT_BYTES`, with each byte counted as a token) plus the route's full output-token cap, and the total is multiplied by a 1.25 margin. `/phrasebook` admits exactly the provider calls its retry policy allows, three per topic per stage including the generation fallback, but reserves only for the calls that can be billed: two per topic per stage at the dearest admitted backends, because a 429 is free and any other failure ends the topic (`topicWorkLimits` in `api/src/phrasebook/index.js`; [limits](api/phrasebook.md#execution-limits-and-recovery)). A provider that billed a 429 could exceed that reserve; settlement then records the overshoot and pauses admission. A request holds its whole reserve against the shared ceilings while it runs, so the reserve, not the real cost, decides how many creations fit at once. The assumptions behind these numbers are under review ([reserve and limit assumptions](todo/antsy-aphid/api-protection.md#reserve-and-limit-assumptions)).
- **Settlement.** The router settles before it sends the response (`holdResponse` in `api/src/index.js`), so every response waits for one settlement transaction. With request-based CPU, Cloud Run throttles the CPU once the response is sent (the [2026-11-13 deployment](evals/results/2026-11-13-generation-reliability-deploy.md#findings) saw a request's last log lines appear only at the next request), and the Functions Framework exits at once on SIGTERM. Settlement after the response could therefore stall or be lost; this was inferred, not reproduced ([decision](decisions.md), 2026-11-30). A failed settlement still sends the result and logs `settlement_failed` with the reservation ID. A terminal request with complete usage replaces its reserve with the actual cost in the daily and monthly totals. Unknown cost retains the full reserved liability. A provider HTTP 429 that reports no usage is a known zero charge (`isUnbilledRejection` in `api/src/protection/work.js`; [decision](decisions.md), 2026-11-17), so a rate-limited request settles; the other rejection statuses keep an unknown cost until their billing is verified. Unresolved remote work retains capacity even after its lease (`LEASE_MS`); only terminal evidence releases it. A known overshoot records the full charge and pauses admission.
- **Administration** is CLI-only with operator credentials, never a public route ([control and recovery](api/deployment.md#control-and-recovery)).
- **Stored data.** The ledger holds quota, reservation and budget state. It stores no prompts, images, tokens or library content, and client Firestore access is denied (`api/firestore.rules`).

### Provider work bounds

Provider SDK transport retries are disabled; the bounded `/phrasebook` application retries remain ([limits](api/phrasebook.md#execution-limits-and-recovery)). Every text adapter bounds serialized provider input, including instructions and schema, to 128 KiB (`MAX_INPUT_BYTES`) and the returned text and metadata to 2 MiB (`MAX_RESPONSE_BYTES`, both in `api/src/llms/bounds.js`). Oversize fails with 502, without truncation or another call. One work scope per request (`runWithWork` in `api/src/protection/work.js`) enforces the admitted attempt and output-token budgets and composes the admission deadline and client disconnect into every handler's signal. Abort is not proof that a provider stopped billing: a local timeout or abort and HTTP 408 or 5xx leave an attempt unresolved, while the explicit rejection statuses in `isTerminalRejection` establish a terminal rejection.

## References

Production deployment state is in [API deployment](api/deployment.md#production). Endpoint limitations, including known quality warnings, live on their endpoint page.

- [API operations](api/operations.md): configuration, implementation map, local development, tests and deployment.
- [Evaluation guidance](evals/index.md) and [rubric](evals/rubric.md): current workflows, scoped reporting and quality assessment.
- [To-do](todo/index.md): planned API work and release milestones.
- [Product brief](brief.md): goals, scope and deferred product work.
- [Interaction design](design.md) and [journeys](journeys.md): client flows and state.
- [Card schema](card-schema.md): shared card contracts, identity, evidence and persistence.
