---
kind: record
status: current
summary: "Before-and-after test of asking /phrase-breakdown for optional grammar notes and example sentences: three candidate rounds on the four fixtures; the adopted v3 (1–2 examples per chunk) adds a grammar note per phrase and about 2 examples, at about 0.65 s and $0.001 more per breakdown; invalid extras are dropped instead of failing the analysis."
verified: 2026-12-05
---

# Breakdown grammar notes and examples, before and after

On 2026-12-05 the owner approved asking the `/phrase-breakdown` model for the optional per-chunk `grammar` note and `examples` that the API and web already accepted ([phrase breakdown API](../../api/phrase-breakdown.md)), as drawn in the owner's Figma refinements ([section 1376:37362](https://www.figma.com/design/sn5VMavDDp38gSwsRVRhcS/CatchPhrase?node-id=1376-37362)), and approved the paid runs. The owner also chose to drop an invalid grammar note or example rather than fail the breakdown. Nothing is deployed.

**Outcome:** passed; v3 adopted into `api/src/phrase-breakdown/prompt.txt`.

## Method

- **Runner:** `api/evals/scripts/eval-phrase-breakdown.js` on the four fixtures in `api/evals/fixtures/phrase-breakdown.json`, Gemini 3.5 Flash Lite, three samples per fixture and prompt. Round 1 alternated production and v1 (24 calls); rounds 2 and 3 ran the revised candidate alone with `--candidate-only` (12 calls each) and are compared with round 1's production records from the same day. Total cost $0.166.
- **Candidates:** all add `grammar` and `examples` to the JSON shape and a section 4 with their rules.
  1. **v1:** 1–3 examples per chunk, null for names, numbers and fillers.
  2. **v2:** 2–3 examples for chunks a learner would reuse, none for a single function word, one example may contrast a close alternative, examples must be idiomatic, Japanese and Chinese readings cover the kana and punctuation.
  3. **v3 (adopted):** v2 with 1–2 examples, the second being the contrast when there is one.
- **Review:** the assistant read every sample; judgments below are the assistant's, not a native speaker's.

## Results

| | Old (production) | v1 | v2 | v3 (adopted) |
|---|---|---|---|---|
| Valid runs | 9/12 | 11/12 | 10/12 | 11/12 |
| Call time mean / median / slowest | 2.83 / 2.70 / 4.31 s | 3.45 / 3.28 / 5.19 s | 3.91 / 3.87 / 5.13 s | 3.48 / 3.23 / 5.33 s |
| Input / output tokens per call | 1,175 / 904 | 1,564 / 1,292 | 1,653 / 1,401 | 1,654 / 1,228 |
| Cost per breakdown | $0.0026 | $0.0037 | $0.0040 | $0.0036 |
| Grammar notes / examples per phrase | 0 / 0 | 1.1 / 2.7 | 1.0 / 5.0 | 1.0 / 1.9 |
| Examples dropped as invalid | 0 | 4 | 0 | 0 |

Every invalid run is a Word reading or part-of-speech error, except one v2 reply that was malformed JSON. The restaurant fixture fails 3 of 3 under the old prompt too; the prompts neither cause nor fix it.

## Findings

- **Grammar notes** are accurate in every round, for example "gustar construction: the thing liked is the subject…", "polite negative verb form: -masu becomes -masen", "desu ga: a polite contrast", and "conditional polite desire: gustaría + infinitive".
- **v1** gave examples for function words in the word-by-word Spanish soup split ("La casa es grande" for "la"), rarely contrasted, wrote one ungrammatical example (野菜を入りません for 野菜は要りません), and 4 Japanese examples had readings that did not match their text.
- **v2** removed the function-word examples and showed the mock's contrast (Me gustaría un café / Quiero un café), but doubled the examples and added about 1.1 s; one reading was wrong while aligned (新鮮 read しんせつ), which no check can catch.
- **v3** keeps v2's choices with about 2 examples per phrase, at v1's speed. One example annotates kana with itself (は(は)), which is harmless.
- **Dropping invalid extras** works: v1's 4 misaligned example readings were dropped and the breakdowns were still served.

Latency stays near the 3–4 s target except for the long Spanish soup phrase (4.2 s with v3, 3.7 s before).
