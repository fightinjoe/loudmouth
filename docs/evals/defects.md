---
kind: guide
status: current
summary: "The defect collection in evals/fixtures/defects: real API responses with reviewed content defects, how to add one with scripts/defects.mjs and how tests and comparisons use it."
sources: [scripts/defects.mjs, api/src/test/defect-collection.test.js, api/src/schema/index.ts]
verified: 2026-12-10
---

# Defect collection

`evals/fixtures/defects/` holds real API responses with content defects that a person reviewed: one JSON file per captured request. It exists so that tests, model comparisons and prompt changes can be checked against defects the app has actually produced (owner request, 2026-12-10). It is a selection of reviewed regressions, not an archive of runs ([source and data boundary](index.md#source-and-data-boundary)).

## Entry

Each file `<id>.json` keeps the captured request whole and, from the response, only the defective values:

| Field | Holds |
|---|---|
| `id` | Kebab-case name, also the file name: date, endpoint, language and a short subject, for example `2026-12-10-phrasebook-zh-visiting-inlaws-readings` |
| `endpoint`, `capture`, `capturedAt`, `recordedAt` | The route, the `api/tmp/` capture name it came from, and when it was captured and added |
| `model` | `usage.model` of the response |
| `reportedBy`, `summary` | Who found it and what is wrong, in one line |
| `prompts` | SHA-256 of the endpoint's prompt files when the entry was added, to tell later whether a prompt changed since |
| `request` | The exact request body, so the request can be sent again to another model or prompt |
| `defects[]` | `category` (kebab-case), `location` (`response` or `request`), `pointer` (JSON pointer into that body), `received` (the value there), optional `expected`, `note`, and `detector` when a deterministic check found it |

A defect in the request (`location: request`) is one the endpoint received rather than made, such as a phrase reading from `/phrasebook` shown by `/phrase-breakdown`. Entries come only from local development captures, never from production logs, which carry no content ([structured diagnostics](../api/operations.md#structured-diagnostics)). Remove personal details from a request before adding it.

## Categories and detectors

| Category | Meaning | Detector |
|---|---|---|
| `reading-mismatch` | A Chinese reading token whose pinyin cannot give one syllable per Han character, such as `["很高", "hěn"]` | `readingSyllableMismatches` in `api/src/schema/index.ts`, the check behind the `reading-mismatch` flags of [POST /phrasebook](../api/phrasebook.md#wire-response-and-source-evidence) and [POST /phrase-breakdown](../api/phrase-breakdown.md#wire-response-alignment-and-evidence) |
| `explanation-wrong` | Teaching text that states something false about the phrase | None: reviewed by a person |
| `equivalence-missed` | A `/phrase-breakdown` chunk that is exactly one of its Words, but the model left `equivalentWordIndex` null; `received` is the target the server built then | None: since 2026-12-10 the server picks the Word itself ([equivalence](../api/phrase-breakdown.md#equivalence-and-target-choice)), so this measures the model, not the app |

Add a category when a new kind of defect is collected. A detector is a deterministic function registered in `DETECTORS` in `scripts/defects.mjs`.

## Use the tool

Run from the repository root; the detectors need the built card schema (`npm run schema:build` in `api/src`).

```sh
node scripts/defects.mjs scan                    # captures in api/tmp that a detector flags
node scripts/defects.mjs add --capture api/tmp/<capture> --id <id> --summary "<one line>" \
  --reported-by owner --detected                 # new entry with every detected defect
node scripts/defects.mjs add --capture api/tmp/<capture> --id <id> \
  --pointer /chunks/0/explanation --category explanation-wrong \
  --note "<why it is wrong>" [--expected '<json>'] # one reviewed defect; --location request for the request body
node scripts/defects.mjs check                   # validate entries; detector coverage per category
node scripts/defects.mjs list
```

`add` with an existing `id` appends defects to that entry. `api/src` keeps captures for seven days ([request view](../api/request-view.md#files)), so add a defect soon after it is seen.

## Use the collection

- **Tests:** `api/src/test/defect-collection.test.js` fails if a collected defect with a detector is no longer caught. API CI runs it when an entry changes ([CI](../tooling/ci.md#api-ci)).
- **Model and prompt comparisons:** send each entry's `request` to the candidate, then run the category's detector, or review by hand, on the value at the same location. Record the run in the [results ledger](results.md), not in the entries.
- `check` lists the defects a detector misses; a reviewed miss is a reason to improve the detector or add one.
