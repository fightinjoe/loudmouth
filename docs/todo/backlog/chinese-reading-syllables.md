---
kind: record
status: current
summary: Chinese translation readings sometimes miss or add a pinyin syllable; fix the cause in the translation prompt or reading rules, now that such cards are flagged and kept.
verified: 2026-12-10
---

# Chinese readings with one syllable per hanzi

Part of the [backlog](../backlog.md).

- **What:** Change the Chinese reading instructions (`api/src/phrasebook/reading-rules-zh.txt`, possibly `api/src/phrasebook/translate-prompt.txt`) or the reply format so the translation model gives every hanzi its own bracketed syllable, for example 很[hěn]高[gāo]兴[xìng], never 很高[hěn] or 一[yībàn]. Candidates: an explicit wrong-and-right example in the reading rules, or pinyin as a separate per-character field that code aligns. Measure before and after with the `reading-mismatch` flag rate on Chinese phrasebooks and on the requests in the [defect collection](../../evals/defects.md) (`node scripts/defects.mjs check`). Editing prompt `*.txt` files needs owner approval and before-and-after evaluations of behavior, latency and tokens (`AGENTS.md`). Also check whether `/phrase-breakdown` Word and example readings show the same defect; none of the local breakdowns of 2026-12-10 did.
- **Why:** Owner report, 2026-12-10: the breakdown of 很高兴再次见到你们。 showed 很高 read as hěn, without gāo. The reading came from `/phrasebook`: the inline parser (`parseInlineReading` in `api/src/reading.js`) reads 很高[hěn] as one token, and validation only required an annotation on each Han token. Owner decision 2026-12-10: keep such cards, flag them (`reading-mismatch`, found by `readingSyllableMismatches` in `api/src/schema/index.ts`), mark them in the app, and fix the cause in the prompt later ([readings](../../api/phrasebook.md#readings-and-japanese-pronunciation)). Each of the three local Chinese phrasebooks of 2026-12-10, translated by `gemini-3.5-flash-lite`, had 3 to 9 flagged cards.
- **Done when:** A before-and-after evaluation on Chinese phrasebooks, including the defect collection requests, shows fewer `reading-mismatch` flags without worse readings, latency or tokens; the run is in the evals results ledger, and docs/api/phrasebook.md (readings) describes the adopted rule.
