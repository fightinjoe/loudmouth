---
kind: record
status: current
summary: "Native-first phrasebook test 3, Spanish and Japanese: learnerFacts restated first and context rules for English meanings (prompt v2), conflict flags from the gloss model and from Jev, and Jev classification of requests. v2 wins in Japanese and loses on the peanut-allergy request because its facts list fixes Spain's word for peanut; flags are precise but catch few of the reviewers' conflicts."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 3

[Test 2](2026-12-03-native-phrasebook-test-2.md) found that native Japanese often breaks the learner's facts ("fully vegan") and that English meanings are often too literal. On 2026-12-03 the owner approved new prompt drafts to address both, asked to flag conflicts instead of removing them so the problem can be studied, and asked to try Jev, TypeSafe's "System One" decision model, as a classifier. Nothing in production changed.

**Outcome:** mixed. Prompt v2 won the Japanese review (best in 5 of 6 topics, material errors 12 to 5) and the haircut, but lost the peanut-allergy request: its facts list wrote Spain's "cacahuete" or "maní", and the chapter then used it instead of Mexico City's "cacahuate". Conflict flags are precise but catch few conflicts. Jev classifies requests well and fast.

## Method

- **Arms**, all through `api/evals/scripts/eval-native-phrasebook.js` with 1 phrasebook at a time and Gemini through OpenRouter:
  - A: today's pipeline.
  - C-ds-r: DeepSeek native, conversation first, inline readings; Flash Lite gloss (prompt v1).
  - F-ds-r: as C-ds-r with prompt v2: `5262b73:api/evals/native-phrasebook/native-prompt-v2.txt` asks for `learnerFacts` (the learner's hard facts in the target language, with what each rules out) before any section and requires every line, alternative and reply to agree with them; `gloss-prompt-v2.txt` adds context rules ("Listo" = "OK", negative questions, specific food terms, no stronger tone, notes that say what an expression does in that line) and an optional `conflict` note per line.
- **Requests:** Costa Rica surf, haircut, Japanese vegan, and a new safety request, "Eating out in Mexico City with a severe peanut allergy" (topics from one `/context` call; anaphylactic and airborne risk). 2 repetitions each.
- **Fix during the run:** the first v2 prompt made DeepSeek leave out Japanese readings (25 to 35 lines per topic). A sentence saying that the facts need no readings but every line does fixed it; the 2 Japanese F-ds-r runs were repeated with it.
- **Jev** (`typesafe/jev-1.14` through OpenRouter's Decisions API, `5262b73:api/evals/scripts/jev-native-phrasebook.js`): `--classify` asks for a class (none, preference, hard, safety) and a harm probability per request; `--check` asks, for every learner line of every C and F topic, the probability that it breaks the learner's answers.
- **Review:** 3 Claude Opus 5.5 subagents on the owner's subscription, blind, with the test 2 instructions plus a request to list every line that breaks the learner's answers. `5262b73:api/evals/scripts/native-conflicts-report.js` lines up reviewer errors, gloss-model conflicts and Jev flags per topic.

## Results

Number of topics where the reviewer ranked the version best, naturalness (mean of 0 to 4), and material errors:

| Request (topics) | A: today | C-ds-r: native v1 | F-ds-r: native v2 |
|---|---|---|---|
| Costa Rica surf (10) | 1, 2.5, 10 | 4, 3.2, 4 | 5, 3.1, 1 |
| Haircut (6) | 0, 3.0, 2 | 1, 3.7, 2 | 5, 3.7, 2 |
| Peanut allergy (10) | 3, 3.4, 10 | 7, 3.5, 6 | 0, 2.4, 19 |
| Japanese vegan (6) | 0, 2.7, 13 | 1, 2.5, 12 | 5, 3.0, 5 |

- **Japanese:** v2 broke the learner's facts in 4 material cases against 11 for v1. It still wrote はちみつは大丈夫です ("honey is fine") once. The reviewer also found unchecked orders of dishes that usually hide animal products (冷奴 with bonito flakes, 揚げだし豆腐).
- **Peanut allergy:** 11 of v2's 19 material errors are in the Spanish: its facts list named the allergen "cacahuete" (Spain) or "maní", one list even stated that Mexico says "maní", and the chapters then used that word throughout. v1 and today's pipeline mostly used "cacahuate". The facts list anchors the vocabulary that follows it. All 3 arms also had safety errors that no single line shows: the learner stays and keeps ordering after hearing that the kitchen fries in peanut oil, or accepts a dish with the peanuts "taken off". 16 of 30 versions had at least one such error.
- **Today's pipeline drifted again:** one Costa Rica topic had every English meaning in Spanish.
- **English meanings:** gloss accuracy scores are similar across arms (3.1 to 3.4); the v2 rules removed "Listo" as "Ready" and kept negative Japanese questions negative in the samples read, but "platillo" was glossed "small dish".

### Conflict flags against the reviewer

Material "fit" and "safety" errors that the reviewer listed, and how many the flags caught:

| Arm | Reviewer's material conflicts | Caught by gloss-model `conflict` | Caught by Jev at 0.9 or more |
|---|---|---|---|
| C-ds-r (no `conflict` field) | 19 | – | 2 |
| F-ds-r | 13 | 3 | 2 |

- **Precision is high:** 4 of the gloss model's 5 conflicts and most Jev flags at 0.9 or more are real ("Sí, pero no es tan grave", "Sí, la traje conmigo desde casa", はちみつは大丈夫です).
- **Recall is low:** most conflicts the reviewer found are about the course of a conversation (staying after a warning, ordering an unchecked dish), not one line that states something false.
- **Jev at 0.5** flags almost every acceptance ("Perfecto, gracias"); only 0.9 or more is useful. Each check takes about 0.13 s for a whole topic and costs about $0.0001.

### Jev classification

15 requests (the 7 test requests and 8 extra seeds) in 0.1 to 0.3 s each, about $0.00002 per call:

| Class | Requests |
|---|---|
| safety | peanut allergy (0.99), child's fever (0.99), chest pain (0.96), feeling sick (0.96), stolen passport (0.91), coeliac bakery (0.40, harm 0.91) |
| hard | Costa Rica surf (0.91), wheelchair hotel (1.00), Japanese vegan (0.80), Czech directions (0.41) |
| preference | budget hotel (0.99), haircut, first date, train tickets, Lviv family dinner (all below 0.5) |

The classes match a reader's judgment except Czech directions (low confidence). The separate harm probability puts coeliac disease where it belongs.

## Speed and cost

- Median phrasebook time: Spanish A 11.8 s, C-ds-r 10.1 s, F-ds-r 11.9 s; Japanese A 18.4 s, C-ds-r 13.3 s, F-ds-r 25.5 s (2 runs; one with a reading retry).
- v2 adds about 80 to 100 output tokens per topic for the facts list.
- Test 3 used about $0.47 on OpenRouter for 26 phrasebooks and Jev calls. Reviews ran on the owner's Claude subscription.

## Limits

- 1 reviewer model per item, 2 repetitions, 1 Japanese request; the haircut request names no country.
- The flag comparison matches lines by text, so a reviewer error about a whole conversation counts as missed.
