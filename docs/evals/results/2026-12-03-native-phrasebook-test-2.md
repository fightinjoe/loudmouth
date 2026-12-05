---
kind: record
status: current
summary: "Native-first phrasebook test 2 for Spanish and Japanese: speed measured one phrasebook at a time, readings written by the generator, a one-call DeepSeek arm, and blind reviews. Native generation with 2 calls is as fast as today in Spanish and preferred by reviewers; one call is cheaper but not faster; Japanese needs a rule that keeps the learner's facts."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 2

[Test 1](2026-12-03-native-phrasebook-comparison.md) left 3 questions for the [native-first proposal](../../proposals/native-phrasebook-generation.md): where Japanese readings must come from, whether conversation-first order is better, and how fast the native pipeline is without parallel load. On 2026-12-03 the owner asked to add a fourth: whether one call per topic can replace the 2 calls. Nothing in production changed.

**Outcome:** mixed. For Spanish, DeepSeek native with 2 calls was as fast as today and reviewers preferred it in most topics. Japanese is a tie on overall preference: native text has no spelling errors but often breaks the learner's "fully vegan" answer. One call per topic was 3 to 4 times cheaper but not faster.

## Method

- **Runner:** `api/evals/scripts/eval-native-phrasebook.js`, as in test 1, run with 1 phrasebook at a time. From the second part on, Gemini calls go through OpenRouter (owner request: one place for costs); arm A then uses the production pipeline with its Gemini translation call on OpenRouter.
- **New arms:**
  - **B-ds-r, C-ds-r:** DeepSeek writes the target text with inline readings for `ja` and `zh` (`api/evals/native-phrasebook/native-reading-ja.txt`, `native-reading-zh.txt`); Flash Lite adds only the English and, for `ja`, romanization (`gloss-romanization-ja.txt`). B uses today's field order, C conversation first. A topic with a kanji or hanzi left without a reading earns one more generation call.
  - **E-ds:** DeepSeek writes text, readings and English in one call per topic (`combined-addendum.txt` with `combined-romanization-ja.txt`); topics still run in parallel.
- **Reviews:**
  - Part 1: Claude Opus 5.5 and GPT-5.6 Sol through OpenRouter, blind, on test 1 output (A, B-ds, C-ds), with `api/evals/scripts/judge-native-phrasebook.js` and `5262b73:api/evals/native-phrasebook/judge-prompt.txt`. It stopped at 49 of 88 reviews when the OpenRouter key reached its weekly limit; Spanish and Japanese were complete.
  - Part 2: one Claude Opus 5.5 subagent per language on the owner's subscription, with the same instructions. The script writes blind packets with random letters and keeps the key apart (`--write-packets`, `--import-packets`).
- **Scope:** Spanish (Costa Rica surf, haircut) and Japanese (vegan ordering); part 1 of the speed measure covered all 6 requests.

## Speed

Median phrasebook time with 1 phrasebook at a time:

| Request | A: today | B-ds / C-ds-r: native, 2 calls | E-ds: native, 1 call |
|---|---|---|---|
| All 6 requests (part 1) | 10.4 s | 10.3 s (B-ds), 11.0 s (C-ds) | – |
| Costa Rica surf | 11.7 s | 10.6 s | 12.4 s |
| Haircut | 7.6 s | 7.1 s | 17.0 s |
| Japanese vegan | 14.6 s | 17.3 s | 17.3 s |

Where the time goes:

- Each topic is 2 calls in a row; a phrasebook ends with its slowest topic. DeepSeek's writing call takes 4 to 5 s in Spanish (about 900 tokens against about 700 in English today); the Flash Lite English call takes 3 to 4 s.
- Japanese readings written by DeepSeek raise its output to about 1,100 tokens (6.6 s against 3.8 s). A missing reading reruns the whole topic: 4 reruns in 3 Japanese phrasebooks.
- One call writes target text and English together, about 1,700 to 2,600 tokens, so it takes 7.6 to 13 s: as long as the 2 calls together.
- Slow DeepSeek hosts: 6 of 170 calls in part 2 took 15 to 41 s, 5 of them in the one-call arm, where outputs are longer. One such call sets the time of its phrasebook.
- In test 1 the native arms looked 21% slower; that came from running 4 phrasebooks at once.

## Japanese and Chinese readings

| Arm | Phrasebooks OK | Missing readings | Okurigana written twice | Agreement with kuromoji |
|---|---|---|---|---|
| A: Flash Lite writes Japanese with readings | 2 of 2 (`ja`) | 3 cards | 0 | 95% |
| B-ds: Flash Lite annotates DeepSeek's text | 2 of 2 | 0 | 4 | 88% |
| B-ds-r: DeepSeek writes inline readings | 6 of 6 (`ja`, `zh`) | 0 | 0 | 95% |
| C-ds-g38: Gemini 3.8 Flash annotates | 4 of 6 | 0 | 14 | 80% |

The disagreements of B-ds-r with kuromoji that were read by hand are kuromoji errors (一人, 何名様, 他). Mandarin pinyin from DeepSeek had correct neutral tones (肚子 dù zi, 舒服 shū fu), where the pinyin-pro library did not. The "written=reading" pairs format of the annotation arms also fails on words with okurigana inside (召し上がります, お飲み物), which is a parser limit. **Readings must come from the model that writes the text.**

## Quality

Number of topics where a reviewer ranked the version best, and naturalness (mean of 0 to 4):

| Review | Today | Native, today's order | Native, conversation first | Native, 1 call |
|---|---|---|---|---|
| Spanish, part 1 (2 reviewers, 32 reviews) | 4, 2.4 | 6, 3.1 | 22, 3.3 | – |
| Spanish, part 2 (1 reviewer, 16 reviews) | 1, 2.6 | – | 10, 3.8 (with readings rule) | 5, 3.8 |
| Japanese, part 1 (2 reviewers, 12 reviews) | 4, 2.9 | 5, 3.0 | 3, 3.1 | – |
| Japanese, part 2 (1 reviewer, 6 reviews) | 2, 2.7 | – | 2, 3.0 | 2, 3.0 |

Serious ("material") errors found by the reviewers:

| Review | Today | Native, 2 calls | Native, 1 call |
|---|---|---|---|
| Spanish, part 2 | 10 (7 in the Spanish, such as Spain's "invento" and the calque "tabla divertida") | 3 | 7 (3 English meanings: "traje de baño" as wetsuit) |
| Japanese, part 2 | 9 (5 in the Japanese, 4 in the English) | 7, all against the learner's facts | 8 (4 against the learner's facts) |
| Japanese, part 1 | 14 Japanese typos (みりく, 使かって, 分かち合いました, 食び物) | 14 to 16 against the learner's facts | – |

- **Spanish:** native output wins clearly in Costa Rica (9 of 10 surf topics for the 2-call arm in part 2). Reviewers name the reasons: usted from a shop worker, colones, local words (bloqueador, ahorita, mae, qué chiva), and no Spain Spanish. The haircut request names no country; all versions assumed Spain, and the one-call arm won 4 of 6 there.
- **Japanese:** a tie. Today's errors are Gemini's spelling errors in Japanese. Native errors are DeepSeek ignoring "fully vegan": asking for ベジタリアン food, accepting butter, egg or dashi. DeepSeek writing English today made fewer such errors (4 to 5), so writing in Japanese seems to take its attention from the learner's facts.
- **English meanings:** the Flash Lite gloss is sometimes literal ("Listo" as "Ready") or has a wrong note ("mae" called a greeting). The one-call arm made its own errors ("traje de baño" as wetsuit in 3 versions).

## A defect in today's pipeline

In one Japanese topic of arm A, Flash Lite's translation skipped one line and padded the end with the literal word "words". From that line on, every English meaning sits on the wrong card and the speakers look swapped. The counts matched, so validation passed. The native pipeline cannot shift this way, because the English is added to text that already exists.

## Cost

- Per phrasebook: today $0.010 to $0.024, native 2 calls $0.011 to $0.022, native 1 call $0.003 to $0.006.
- Test 2 runs through OpenRouter: about $0.40 for 33 phrasebooks with Gemini on OpenRouter. The part 1 reviews cost $4.34 on OpenRouter and used up its weekly key limit; the part 2 reviews ran on the owner's Claude subscription.

## Limits

- 1 or 2 reviewer models, not native speakers. Part 2 has 1 reviewer.
- 3 repetitions per arm and request at most; slow-host outliers move medians in small samples.
- Japanese is 1 request (vegan ordering), which makes the learner's-facts problem very visible.
