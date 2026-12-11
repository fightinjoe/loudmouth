---
kind: guide
status: current
summary: "Evaluation section entry: offline Bun lanes in evals/ versus paid Node runners in api/evals/, how to run them, outcome criteria and data boundaries."
sources: [evals/pipelines/cli.mjs, evals/pipelines/runner.mjs, evals/rubric.json]
verified: 2026-12-10
---

# Content-quality evaluation

**Goal: fast, reliable, trustworthy initial content.** [Rubric](rubric.md) · [Results](results.md) · [Baseline inputs](baseline.md) · [Defect collection](defects.md) · [Subjective-review skill](../skills/ajw_content_quality_evaluation.md) · [Future quality plan (proposal)](../proposals/phrasebook-quality-plan.md)

## Where evaluations live

| Location | Runtime | What it runs | Method page |
|---|---|---|---|
| `evals/` | Bun, offline | A/B/C/AB lanes for phrasebook English generation, translation and review; prepares requests and evaluates saved responses, never calls providers. Paid dispatch goes through native Prompt Romp. | This page; [calibration preparation](calibration.md) |
| `api/evals/` | Node, paid | `eval-phrase-breakdown.js` (phrase-breakdown prompt), `eval-adversarial.js` (prompt-injection, leakage and baseline cases through setup, generation and translation), `eval-stamp-sheet.js` (one two-ink, eight-stamp sprite sheet per fixture, prompt version and image model, saved under the ignored `api/evals/artifacts/stamp-sheets/`; `--dry-run` prints the prompts; prompt v2 is the production prompt from `api/src/phrasebook-image/prompt.js`) and `eval-native-phrasebook.js` (the current pipeline, arm `A`, against the native-first candidate, arm `K-ds-r`, with prompts and requests in `api/evals/native-phrasebook/`; run from `api/src` with `node --env-file=../.env`), with `judge-native-phrasebook.js` (blind reviews with rubric 3.0 through OpenRouter, or packets for a Claude subagent), `judge-native-readings.js` (reading review), `eval-context-safety.js` (Jev-routed `/context` safety section, inputs in `api/evals/context-safety/`), `eval-context-topics.js` (topics revised after the answers) and `eval-translation-keys.js` (`/phrasebook` translation of frozen English topics: output size, time and cost). All call providers with `api/.env` credentials. `stamp-preview.js` makes no calls: it cuts sheets with the `/phrasebook-image` cutter (`api/src/phrasebook-image/stamps.js`, same seed, so it shows what the API would return) into a sprite of rotated base and accent masks with a JSON config and writes an HTML preview with palettes and a lattice tile under the ignored `api/evals/artifacts/stamp-previews/`. | [Phrase-breakdown evaluation](phrase-breakdown.md); [adversarial eval](../api/operations.md#tests-and-model-evals); [native-first proposal](../proposals/native-phrasebook-generation.md); stamp sheets: `--help` |

The [rubric](rubric.md) judges content for every lane. Results of any run go in the [results ledger](results.md), not in method pages.

The [endpoint baseline inputs](baseline.md) document the proposed Spanish-first context and phrasebook English-generation requests, their captured setup provenance and the staged comparison approach. The new request files are separate from the legacy CLI fixtures below.

Current adapters and authored fixtures use **v4 four-section phrasebooks**: Things to say, Likely exchanges with explicit response options, titled Word families and a linear Example conversation. An English reply is one topic object with no wrapper or title; each exchange turn carries `say` and an optional `or`, and the production parser adds the requested topic title and returns each turn as a line of response options. Translation uses flat phrase/Word arrays; code restores nesting. The [endpoint contract](../api/phrasebook.md) owns bounds, recovery and production behavior.

**No accepted linguistic baseline exists. C is optional and deferred.** Current workflows and fixtures are reusable development tools, not native-speaker gold labels, model rankings or broad reliability certification. Local integration results are in the [results ledger](results.md), not treated as a language-quality acceptance seal; production state is in [API deployment](../api/deployment.md#production).

## Independent workflows

| Lane | Controlled input → output | What it measures |
|---|---|---|
| `a` — English | Canonical learner request → four-section English topic | Structure plus independently reviewed usefulness and intent coverage |
| `b` — translation | Fixed authored English and canonical context → target-language topic | Fidelity, readings, dictionary forms/meanings and supporting evidence, independent of candidate A |
| `c` — optional detection/repair | Fixed bilingual topic, controls and injected defects → findings and proposed/applied patches | Attribution, recognition/false alarms, coverage and preservation; known-location repair separately |
| `ab` — optional integration smoke | Canonical request → actual A output → translation | Technical handoff/association, not a fourth linguistic study |

A/B reuse production prompts and parsers. C uses local evaluation contracts, not a production repair endpoint or selected future architecture. Native `../prompt-romp` is the sole paid dispatch/accounting engine; these adapters do not call providers. Preparing requests does not authorize paid execution, model/prompt changes or deployment. Reusing saved replies adds no new provider observation.

## Run offline

From the repository root, using Bun:

```sh
bun evals/pipelines/cli.mjs validate
bun evals/pipelines/cli.mjs run a --mock
bun evals/pipelines/cli.mjs run b --mock
bun evals/pipelines/cli.mjs run c --mock
bun evals/pipelines/cli.mjs run ab --mock
bun evals/pipelines/cli.mjs run c --mock --context shoes-zh --json
bun test evals/pipelines
```

No credentials, network or default output files. Markdown goes to stdout; `--json` emits structured results. Unknown commands/options/context IDs and invalid inputs fail rather than silently narrowing coverage. Mock provenance is explicit; provider latency, tokens and cost are **not measured**, not zero. These workflows prove parser/routing/association behavior, not multilingual correctness.

### Current fixture provenance

- [`fixtures/baseline-context.json`](../../evals/fixtures/baseline-context.json): three self-contained `/context` requests, each wrapped only with a case ID.
- [`fixtures/baseline-phrasebook-english.json`](../../evals/fixtures/baseline-phrasebook-english.json): four self-contained `/phrasebook` requests for English-generation evaluation. Answers and checklist labels come exclusively from the captured setup choices. No authored English or reviewer notes.
- [`fixtures/captures/baseline-context.json`](../../evals/fixtures/captures/baseline-context.json): three real local HTTP `/context` captures, retained separately from model inputs. The existing CLI still uses the registry below; see [baseline inputs](baseline.md) for selection policy and review scope.
- [`fixtures/contexts.json`](../../evals/fixtures/contexts.json): canonical request registry for `shoes-zh`, `allergy-ja`, `tea-cs`, `lost-bag-uk` and `pottery-es`. Each contains the exact singleton-topic `/phrasebook` request and ordinary/challenge label; all lanes use these IDs.
- [`fixtures/pipeline-cases.json`](../../evals/fixtures/pipeline-cases.json): authored v4 English replies stored in the production raw reply shape, keyed translations, C controls/defects/unresolved cases, mock replies and expected checks. B freezes this English as the production parser normalizes it; C derives its bilingual input from the same normalized topic. The structural migration uses the first two authored example turns as one exchange and groups existing Words under `Topic vocabulary`. Provenance is `authored-structural-v4-migration`; `historicalReplay`, `modelGenerated` and `linguisticCertification` are false. This is not newly generated content or a fresh review of family quality.
- [`fixtures/defects/`](defects.md): real API responses with reviewed content defects, one file per captured request holding the request and only the defective values, added with `scripts/defects.mjs` (owner request, 2026-12-10).
- [`fixtures/regressions.json`](../../evals/fixtures/regressions.json): six distilled regression lessons, including inflected evidence, wrong occurrence selection, ambiguous intent and output-contract errors. Selected examples retain provenance/caveats without retaining complete historical runs.

All subjective expectations are assistant-proposed. Exposed development cases are not unseen holdouts; deliberate challenge frequencies cannot estimate production error prevalence. Meaning, pronunciation and evidence defects can survive schema validation. Broad topic-bucket families and paraphrase-like response options remain possible; continuation after every alternative is unvalidated.

## Prepare requests without dispatch

```sh
bun evals/pipelines/cli.mjs prepare a --context shoes-zh
bun evals/pipelines/cli.mjs prepare b --context shoes-zh
bun evals/pipelines/cli.mjs prepare c --context shoes-zh
bun evals/pipelines/cli.mjs calibration --plan
```

A uses the production English prompt, per-topic model request and response schema. B uses production translation instructions/schema and frozen English. C exposes detection and separate **known-location repair** requests; the latter measures oracle-assisted capability, not whether a detector finds those defects. Never feed fixture answers, mutation descriptions or proposed corrections into detector input.

`calibration --plan` inventories current inputs: five A, five B, twelve C detection and seven known-location replies. It does not reproduce historical requests, dispatch work or grant execution approval. [Calibration preparation](calibration.md) documents reusable native-request preparation with new bindings and a new ignored destination; no frozen run package is retained.

Programmatic helpers in `pipelines/runner.mjs` prepare without dispatch: `loadFixtures()` loads the registry; `prepareComposedTranslation(fixtures, contextId, englishResponse)` builds B from actual A; `createReviewInput(fixtures, contextId, reviewId)` returns the exact C input; `prepareDetectedRepairs(input, detection)` prepares neutral requests for detected handles.

## Evaluate saved responses

Export selected responses to an ignored local workspace, then validate without redispatching:

```sh
bun evals/pipelines/cli.mjs evaluate a --input evals/.runs/selected.json --context shoes-zh
bun evals/pipelines/cli.mjs evaluate b --input evals/.runs/selected.json --context shoes-zh
bun evals/pipelines/cli.mjs evaluate c --input evals/.runs/selected.json --context shoes-zh --json
bun evals/pipelines/cli.mjs evaluate ab --input evals/.runs/selected.json --context shoes-zh
```

Input is `{ "version": 1, "responses": [...] }`. Rows carry `contextId` and raw JSON values or original response strings: `english` for A, `translation` for B, both for AB. An `english` value is the raw reply `{thingsToSay, likelyExchanges: [{title, turns: [{speaker, say, or?}]}], words, exampleConversation}`; its topic title comes from the context's request. AB checks translation against **that row's actual English**, not a substituted fixture. C uses `reviews` rows shaped as `{id, detection, repairs: [{focus: {handle, field, category}, response}]}` for every selected C case. Never replace a missing saved response with a mock. Exports are disposable inputs, not a second ledger.

## Learning-quality assessment

The [rubric](rubric.md) is the readable source for the 0–4 scale, dimensions, outcome classes (failure, warning, not the prompt), priorities, English-generation rules with real examples, translation and repair checks, review-record rules and the dated decision log. It also documents which fields of [`rubric.json`](../../evals/rubric.json) tools read ([machine-readable copy](rubric.md#machine-readable-copy)). Score dimensions separately with exact citations; never average ordinal scores, and record a missing assessment as null.

For future comparisons, freeze inputs, configuration, rubric and decision criteria. Keep source English defects distinct from translation defects. Cite actual expected/received text and identify provider receipts, parser outcomes and assistant/human judgments separately. Material linguistic disagreement stays unresolved pending qualified adjudication. A generator cannot certify its output.

## Step outcomes and criteria

Each [endpoint design](../api-design.md#endpoints) owns its logical checkpoint IDs, bounds and recovery. A/B name evaluation lanes, not individual steps or final endpoint outcomes. Some checkpoints share a function; these guidelines do not claim runtime logs or the offline CLI emit every step. CLI `stage.status: passed|failed` and `structuralPass` summarize combined parser paths, not provider outcomes, complete endpoint outcomes or linguistic verdicts.

| Outcome | Meaning at the named step and scope |
|---|---|
| **Success** | Required output is available and meets that step's criterion. Provider completion proves neither parsing nor accuracy. |
| **Warning** | Usable required output survives supported normalization/recovery, optional enrichment is lost, or a quality concern remains. State the exact transformation/consequence; do not add a call merely to silence it. |
| **Failure** | Required output is missing, unsafe, ambiguous to recover or violates a non-recoverable requirement. Stop dependent work or use only existing recovery. |

`blocked`, `cancelled`, `not run` and `not assessed` are coverage states, not extra grades. Invalid A blocks dependent B; it is not a second independent translation failure. A skipped optional reviewer is not failed. Preserve missing measurements as null.

Keep **attempt**, **endpoint** and **client-operation** scopes separate. A failed attempt can recover to endpoint success with a warning (`failureLevel = 1` where implemented); exhausted required work is endpoint failure (`failureLevel = 2` where implemented). A title/cover failure can degrade creation without failing its text endpoint. HTTP 400 means request rejected before model work; cancellation is not invalid content. Count final requests once, with explicit denominators.

| Step suffix / kind | Success criterion | Warning or failure boundary |
|---|---|---|
| `.request` | Required input, bounds and associations valid | Documented optional defaults may be accepted; invalid required data/client controls reject before calls. Ordinary trimming is not degradation. |
| `.prompt` | Trusted task/context, settings and output contract reach the provider boundary | Disclose supported adapter differences; wrong source, unsafe instruction substitution or invalid configuration must not dispatch. |
| `.call` | Response completes within transport/deadline requirements | Preserve failed attempts if existing retry recovers. Exhausted transport/provider failure fails the step; unknown cost is accounting uncertainty. |
| `.decode` | Supported JSON/image representation decodes | Supported unwrapping may recover; undecodable/unsupported required data fails. An extra JSON key is not a syntax error. |
| `.normalize` | Documented shaping preserves required meaning/association | Cite ignored/clamped data or optional fallback; do not guess missing meaning or hide required defects. Ordinary ID derivation is not a warning. |
| `.align` | Required counts/indexes/source association and UTF-16 spans are valid | Optional association can be discarded only under documented recovery; ambiguous required alignment fails. |
| `.enrich` | Supplied evidence/readings resolve; permitted absence is also success | Optional hints may be omitted with warning; missing required readings or unsafe card fields remain failures. |
| `.validate` | Required content, bounds, speakers and wire/card constraints pass | Attribute supported recovery to normalization/enrichment. Remaining invalid required content fails. |
| `.join` | Every required indexed predecessor is available with topic identity intact | Carry recovery warnings; unavailable/ambiguous predecessors block dependent work. |
| `.assemble` | Complete sections, IDs, evidence and usage preserve association | Missing optional enrichment/unknown cost may remain; missing required groups/refs or partial output fails. |
| `.respond` | Complete contract-valid response delivered with known usage | Preserve existing flags/logs after recovery; exhausted required work returns controlled error. Disconnection is cancellation. |
| `.quality` | Reviewed content supports the named task/fidelity criterion | Awkwardness or uncertain judgment is a warning; a cited contradiction/wrong meaning is a content-check failure, not automatic endpoint failure. |

For each finding name endpoint/lane, context, topic and attempt where known; live call versus replay versus hypothetical example; exact step ID and scope; expected/received/retained values; recovery and consequence; reviewer authority and uncertainty. Report final endpoint outcome only if exercised. A saved parser replay is not a live endpoint. Safety/linguistic severity is separate from runtime levels; a proposed score or “material” label is not an automatic whole-topic rejection threshold.

## C detection and repair contracts

C remains evaluation-only. `pipelines/review-contract.mjs` owns allowlisted input, detection validation and localized patches; `review-composition.mjs` and `repair-application.mjs` own routing and atomic application. `pipelines/contracts/*.schema.json` supplies detection/localized-repair schemas.

- `complete` declares whole-topic review coverage, not correctness. `true` may accompany findings or uncertainty; `false` blocks all corrections even when a finding is accurate. The declaration is not independent proof of review quality.
- `findings` attributes alleged defects by `handle`, `field`, `category`, `severity`, `origin` and `reason`. `e:0` identifies the first Things to say phrase; `d:2` the third example line; `v:0` the first Word in family/item order; `x:0:1:0` the first response in the first exchange's second turn.
- Detector `unresolved` records specific uncertain items to leave unchanged, not every unfixed defect. Correction `unresolvedHandles` records routing/application blocks; incomplete review blocks all handles even with an empty detector uncertainty list.
- Reports separate `exactMatches`, `unmatchedExpectations` and `unmatchedPredictions`. `attributionCandidates` exposes same-handle field/category/severity differences for review, not automatic semantic matches; `semanticRecognition` remains null.
- Known-location repair, detector-gated application and counterfactual reuse of saved patches are different measurements. Correct-control restraint needs an actual repair response. Rejected patches preserve originals but receive no fix credit; unchanged uncertain wording is not an invented miss.
- English intent and immutable source snapshots must survive patches. `reason` explains the repair, not learner teaching; displayed meaning is `card.translation`, meaning identity is `card.senseKey`, and lexical evidence is an exact `sources[].snapshot`/UTF-16 span, not merely a related word.

## Source and data boundary

`pipelines/production.mjs` and `topic-conversion.mjs` adapt current production contracts. Phrase order is Things to say, exchange/turn/option, then example; Words flatten in family/item order. Saved translation fixtures use the keyed production reply (`"key|text"` phrases, keyed Words, `phraseKey` source hints). Review conversion retains exchange titles, turn/response indexes, speaker and family title so nested topics can be reconstructed.

Keep reusable source/contracts/tests, small authored fixtures, rubrics and selected regression lessons. Historical raw responses, run reports, approvals, receipts and experiment snapshots are deleted, not archived or replayable. Old execution approvals cannot authorize reruns. Future payloads stay ephemeral in ignored `.prompt-romp/` or `evals/.runs/`; adapters do not default to raw capture. Do not commit whole runs or append experiment diaries; summarize a run as a [results ledger](results.md) row and record. A selected reviewed regression is a fixture, not a copied run. The [defect collection](defects.md) is such a selection: the request and the defective values of a local capture, never a whole response or a production log.
