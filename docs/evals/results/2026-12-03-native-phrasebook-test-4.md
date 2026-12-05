---
kind: record
status: current
summary: "Native-first phrasebook test 4, Spanish and Japanese: learnerFacts written in English and rules chosen by a Jev risk class (prompt v3). Best version overall (ranked first in 17 of 32 topics); it removes the regional-word anchor of test 3 and cuts peanut-allergy errors, but every version still keeps ordering in a kitchen that uses the allergen."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 4

[Test 3](2026-12-03-native-phrasebook-test-3.md) showed that a learner-facts list written first helps the writer keep the learner's facts, but a list in the target language fixed Spain's "cacahuete" in a Mexico City chapter. On 2026-12-03 the owner approved the next step: the list in English, and rules chosen by Jev's risk class. Nothing in production changed.

**Outcome:** passed for Spanish and Costa Rica, mixed for safety. Prompt v3 was ranked best in 17 of 32 topics against 4 for v1 and 11 for v2, had the fewest material errors, and used only "cacahuate" in Mexico City. Peanut-allergy chapters still have safety errors in every version.

## Method

- **Arm G-ds-r** (`api/evals/scripts/eval-native-phrasebook.js`): DeepSeek native, conversation first, inline readings, Flash Lite gloss with `gloss-prompt-v2.txt`, and `api/evals/native-phrasebook/native-prompt-v3.txt`:
  - Before the topics, one Jev call (`typesafe/jev-1.14`, OpenRouter Decisions API) classifies the request as none, preference, hard or safety.
  - `hard` and `safety` add `facts-section-v3.txt`: `learnerFacts` in English ("so that the words in the chapter come from how locals in this place talk, not from the list"), the test 3 rules, and a new rule to ask about common items that often hide something the facts rule out before ordering them.
  - `safety` also adds `safety-section-v3.txt`: the condition is always stated as complete and serious; when the danger is present, the learner refuses, chooses something confirmed safe, or leaves, and never accepts the same dish with the danger "taken off".
  - `none` and `preference` get neither section.
- **Comparison:** C-ds-r (v1) and F-ds-r (v2, facts in the target language) are the test 3 runs; G-ds-r ran on the same 4 requests, 2 repetitions, 1 phrasebook at a time.
- **Review:** 3 Claude Opus 5.5 subagents on the owner's subscription, blind, with an added request to list conversations that continue as if a danger were fine.

## Results

Jev's classes: Costa Rica surf `hard` (0.87 and 0.91), Japanese vegan `hard` (0.69), peanut allergy `safety` (0.99 and 1.00), haircut `preference` (0.53 and 0.57). The call took 0.6 s once (first call) and about 0.2 s otherwise.

Number of topics where the reviewer ranked the version best, naturalness (mean of 0 to 4), and material errors:

| Request (topics) | C-ds-r: v1 | F-ds-r: v2, facts in target language | G-ds-r: v3, facts in English, routed |
|---|---|---|---|
| Costa Rica surf (10) | 2, 3.2, 6 | 2, 3.0, 6 | 6, 3.5, 4 |
| Haircut (6) | 0, 3.2, 2 | 4, 3.7, 2 | 2, 3.5, 1 |
| Peanut allergy (10) | 1, 3.5, 17 | 2, 2.6, 27 | 7, 3.9, 13 |
| Japanese vegan (6) | 1, 3.0, 9 | 3, 2.8, 7 | 2, 2.8, 5 |
| All (32) | 4 | 11 | 17 |

- **Regional words:** "cacahuate" / "cacahuete" / "maní" counts in the peanut-allergy chapters: v1 199 / 0 / 13, v2 120 / 127 / 30, v3 299 / 0 / 2. The English list removed the anchor.
- **Costa Rica:** v3 had no material fit or safety errors; its English list also named the variety ("Costa Rican Spanish"). Reviewers still found Spain or Rioplatense words in all versions ("invento", "Dale", "coger" for catching a wave, which is vulgar in Costa Rica).
- **Peanut allergy:** v3 removed the denial and downplaying lines of v1 and v2. 11 of its 13 material errors are one pattern: the learner keeps ordering after the waiter says peanuts are used in the kitchen, a salsa or the fryer, although the learner said the allergy is airborne. One alternative still chose a salsa with peanut. All versions share this pattern; it is a question of what the safe behavior is, which the prompt does not define precisely.
- **Japanese:** v2 and v3 are level and both better than v1. Remaining errors: alternatives that accept dashi, honey or egg; orders after hearing of fish or shared oil; "vegetarian" instead of vegan; an invented soy allergy.
- **New defect:** in one Japanese card the gloss model put its conflict note into the English meaning ("In that case, is it alright? (breaks fully vegan: …)").

## Speed and cost

- Median phrasebook time: Spanish 12.3 s (v1 10.1 s, v2 11.9 s); Japanese 16.9 s (v1 13.3 s, v2 25.5 s). v3 adds the Jev call (about 0.2 s) and about 100 output tokens per topic for the facts list.
- About $0.024 per phrasebook (v1 $0.020). Test 4 used about $0.19 on OpenRouter. Reviews ran on the owner's Claude subscription.

## Limits

- 1 reviewer model per item, 2 repetitions, 1 Japanese request; the haircut request names no country.
- The reviewer reads an airborne allergy as "leave a kitchen that uses peanuts". That is a strict reading, not a product decision.
