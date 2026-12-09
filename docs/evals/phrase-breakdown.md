---
kind: guide
status: current
summary: "Phrase-breakdown prompt evaluation: the paid Node runner in api/evals, its fixtures, review workflow and priorities."
sources: [api/evals/scripts/eval-phrase-breakdown.js, api/evals/fixtures/phrase-breakdown.json, api/src/phrase-breakdown/prompt.txt]
verified: 2026-12-08
---

# Phrase-breakdown evaluation methodology

## Current decision and scope

The runtime source of truth is `api/src/phrase-breakdown/prompt.txt`. It implements the v2 request, dictionary-Word, explicit-equivalence, and Chunk-target contract. Historical numbered prompt candidates, comparison notes and run captures have been deleted. The retained fixtures and CLI exercise the current contract; they are not evidence of current linguistic quality.

The CLI uses the production provider adapters, v2 request validation, model-output alignment and assembly, and punctuation normalization. It does not require an HTTP server, change runtime instructions, or save cards. Running it makes paid calls using credentials from `api/.env`. Never include credentials in fixtures, prompts, reports, or artifacts. Provider SDK retries may occur; the runner itself does not retry failed calls. A full application smoke check is separate from prompt evaluation.

## Run and compare

Commands below run from the repository root with Node and API dependencies installed.

```bash
# Current production prompt: one call for each of the four fixtures
node --env-file=api/.env api/evals/scripts/eval-phrase-breakdown.js

# Compare a v2-compatible experimental prompt against production; three samples each
node --env-file=api/.env api/evals/scripts/eval-phrase-breakdown.js \
  --prompt=/tmp/phrase-breakdown-v2-candidate.txt --repetitions=3

# A follow-up round of a revised candidate only, compared with an earlier artifact's production records
node --env-file=api/.env api/evals/scripts/eval-phrase-breakdown.js \
  --prompt=/tmp/phrase-breakdown-v2-candidate.txt --candidate-only --repetitions=3

# One fixture with GPT-5.6 Luna through OpenRouter
node --env-file=api/.env api/evals/scripts/eval-phrase-breakdown.js \
  --case=ja-meat-fish --openrouter-model=openai/gpt-5.6-luna

# Any OpenRouter model, without a production adapter (eval only; default reasoning, no JSON mode)
node --env-file=api/.env api/evals/scripts/eval-phrase-breakdown.js \
  --openrouter-model=openai/gpt-5.6-luna --repetitions=3

# Replay a newly saved current-contract result without model calls or revalidation
node api/evals/scripts/eval-phrase-breakdown.js --replay=/path/to/current-run.json
```

Use `--verbose` for roles, explanations, provenance, and review questions. `--fixtures=PATH` selects another JSON fixture array; `--out=PATH` chooses a new artifact path and refuses overwrites. Without `--prompt`, only production is run. Candidate comparisons always use the production prompt as their reference and alternate production/candidate order by repetition; this reduces fixed ordering bias, not all temporal or provider variation. No temperature/seed control is currently supplied by this runner. `--reasoning=minimal` or `low` lowers thinking for the Gemini backends and `--openrouter-model`; Vertex rejects `minimal` for Gemini 3.8 Flash, whose lowest level is `low`. Cost uses the provider's reported charge when it gives one (OpenRouter) and the list rates in `api/src/pricing.js` otherwise; reasoning-token counts are saved beside usage. The latest [model comparison](results/2026-12-05-breakdown-model-comparison.md) used these options.

The current contract has nested `chunks[].words`, explicit `equivalentWordIndex`, dictionary-aligned structured readings, and production source-span assembly. Retired output formats and frozen experimental baseline overrides are not supported.

## How the user and assistant collaborate in the CLI

1. **State the hypothesis before editing.** Name the current production reference, proposed candidate, and the specific behavior to improve. Keep unrelated prompt rules, fixtures, model, and normalization stable when possible. Show exact added/removed instructions or a small before/after schema.
2. **Run it.** Do not substitute predicted outputs for provider responses. One sample is a quick exploration; use at least three per phrase per prompt before claiming improved consistency.
3. **Make the actual content visible.** The terminal defaults to compact chunks and meanings, with each chunk's dictionary Words and explicit Word/Chunk target directly underneath. Do not print a detached vocabulary list that forces the learner to reconstruct source association or equivalence.
4. **Show inputs.** Include the exact source snapshot—target text, occurrence translation, language, and supplied active context. Explain whether inputs are recovered or synthetic. The user should be able to revise the phrase, translation, or context rather than evaluate mysterious requests.
5. **Show normalization honestly.** When chunks are removed, print raw versus normalized boundaries and the removal count. Preserve raw text, failed calls, findings, and post-normalization output. Never hide a bad raw generation, silently repair linguistic content, or discard an unfavorable sample.
6. **Report in the conversation as well.** Tool output can be collapsed. Include grouped actual candidate content in the assistant response, not only a summary or a link to a file. Respect the request for concise comparison: group by phrase and model. For repeated runs, show the problematic phrase's variants, label any displayed representative sample by its number, and account for all other samples' differences. Never cherry-pick the best result as if it were typical.
7. **Separate evidence from judgment.** Preserve model wording in shown outputs; label assistant criticism separately. A mechanical PASS says nothing about correct grammar, useful segmentation, appropriate lexical selection, or a good review card. Explain what FAIL means and whether the provider actually failed versus returned invalid content.
8. **Invite informed evaluation.** Discuss the actual observed tradeoffs and user priorities, not just aggregate scores. Users can edit `api/evals/fixtures/phrase-breakdown.json`; their preference for coherent larger chunks supersedes earlier assumptions that smaller segmentation is always better.
9. **Record the decision.** Report adoption/rejection, known limitations and supporting observations as a row in the [results ledger](results.md). Keep future authorized run inputs and outputs together while reviewing them; past milestone artifacts are not retained here. Do not promote merely because tests pass. On approval, update the API contract, consumers/cache, docs and relevant tests together.

## Evaluation priorities

In order:

1. Coherent, understandable chunks without punctuation-only learning targets; larger constructions are preferable to unnecessary fragmentation.
2. Exact UTF-16 source alignment, explicit occurrence selection for repeated surfaces, and correct parent-child association of Word evidence.
3. Correct equivalence: an unchanged lexical target such as standalone `caluroso` may use a Word target, while inflection or attached particles such as `食べません`/`食べる` and `肉も`/`肉` retain distinct Chunk and Word targets.
4. User-perceived latency around 3–4 seconds or less. Report model-call timings honestly: this CLI measurement excludes HTTP/network-to-app and rendering overhead, and local validation is timed separately. Report mean/median and slowest repeated sample; one fast call is not a guarantee.
5. Useful dictionary-form Words with consistent part of speech and canonical sense keys. Missing secondary vocabulary is less serious than broken segmentation or fabricated source evidence.
6. Accurate contextual meanings, dictionary-aligned readings, and grammatical explanations. Avoid unsupported exhaustive lists, conflicting literal/contextual glosses, and context-insensitive dictionary sense inventories.

Each chunk may carry an optional grammar note and one or two example sentences, generated in the same call ([adopted 2026-12-05](results/2026-12-05-breakdown-grammar-examples.md)); the CLI prints them under the chunk and lists any it dropped as invalid. A separate on-demand Grammar feature, a second model call and grammar fan-out are not part of this flow.

## Fixtures and artifacts

`api/evals/fixtures/phrase-breakdown.json` holds the four fixtures. Each fixture has `id`, a validated v2 `request`, `provenance`, and `review` questions. Review questions are human rubrics, not sent to the model. Requests carry the occurrence translation in `source.snapshot` and only the active phrasebook context. Japanese meat/fish request fields were recovered from a phrasebook; Spanish weather uses a reconstructed translation with no context. Restaurant and soup are explicitly synthetic fixtures. Do not present reconstructed inputs as captured original requests.

Artifacts are written incrementally under ignored `api/evals/artifacts/`. They include exact trusted instructions and serialized input, model/backend, usage and estimated cost, model-call latency, raw responses, validation findings, normalized output, and normalization timing/removal information. Failures remain in the run, and any final finding yields a nonzero exit code. Replay prints recorded findings without revalidating; a recorded PASS is not a fresh check of today's contract.

Keep raw model output even when invalid. Production punctuation cleanup verifies every raw span and removes only punctuation/whitespace-only chunks with empty `words` and a null `equivalentWordIndex`. It preserves dictionary Words on retained chunks and rejects all-empty output, misaligned required readings, malformed or out-of-range equivalence indices, and meaningful source gaps. Unresolved Word evidence hints omit evidence rather than guessing offsets. An in-range Word that fails equivalence checks retains its dictionary card beside an exact-source Chunk target; only verified equivalence produces a Word target. It does not merge clauses, remove arbitrary symbols, invent lexical items, or trust model-generated snapshots or IDs. The validated request snapshot remains untouched.

The milestone cleanup deliberately removed past prompt snapshots, evaluation diaries and raw captures without archiving them. Reconstructed regression inputs remain self-contained and are identified honestly in fixture provenance; they do not depend on deleted files. Fresh paid runs require explicit authorization and must not reuse a historical approval.
