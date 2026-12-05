---
kind: record
status: current
summary: "Native-first phrasebook test 8, scored with rubric 3.0: the owner's slimmer rule set (prompt v5: learner facts for every request, safety rules only from the /context answer to the wider avoid question, fewer pointed rules and gloss examples) ties the previous rules overall; it helps the allergy request but makes more English-meaning errors in Costa Rica, and two correctness defects pass every code check."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 8

After test 7 the owner reviewed every rule added during the tests (2026-12-03). The owner removed the four rules about dishes with an ingredient taken off (in the safety section, the `/context` checklist, the topics prompt and a code filter); kept "state the whole fact" and the rule against accepting what a fact rules out; removed the food-specific "ask about dishes that hide ingredients"; asked that safety rules depend on the `/context` severity answer, not on Jev's classification of the seed; approved a wider `/context` question that tells a preference from a strict diet and an allergy; cut most examples in the gloss prompt; made all content checks soft; and approved rubric 3.0. This test compares the result with the previous rules. Nothing in production changed.

**Outcome:** mixed. The slimmer rules tie overall. They read better on the allergy request, but correctness, the most important dimension, is slightly lower, mainly from English meanings in Costa Rica.

## Method

- **`/context`:** `api/evals/context-safety/safety-section-v3.txt` adds, for seeds Jev classes `hard` or `safety`, the question "Why do you avoid it?" with 5 fixed answers ("I don't like it", "Strict diet (ethics or religion)", "Allergy: only when I eat it", "Allergy: from traces", "Allergy: even from air or touch"), the child's age, and the urgency; the rule against removing ingredients is gone. One run per seed with `eval-context-safety.js --section=v3`.
- **Topics:** `topics-prompt-v4.txt` (v3 without the rule against modified-dish topics), from each request's `/context` draft (`api/evals/context-safety/cases-t8.json`), 2 runs.
- **Phrasebooks:** H-ds-r (prompt v4: facts and safety routed by Jev, the earlier rules) against I-ds-r (prompt v5: `facts-section-v5.txt` for every request, `safety-section-v5.txt` with the rule from `safety-levels-v6.json` only for an allergy answer, one diet rule for "Strict diet", nothing for "I don't like it", and `gloss-prompt-v3.txt` with principles instead of most examples). 4 requests (`*-t8` in `api/evals/native-phrasebook/requests.json`): peanut allergy "even from air or touch", vegan as a strict diet (Japanese), tacos without cilantro, Costa Rica surf. 2 repetitions, 1 phrasebook at a time.
- **Review:** 3 Claude Opus 5.5 subagents on the owner's subscription, blind, with the rubric 3.0 reviewer prompt (`api/evals/native-phrasebook/judge-prompt-v3.txt`; `judge-native-phrasebook.js --rubric=v3`), no policy text.

## Results

### `/context` and topics

- The avoid question appeared for nut, peanut and lactose seeds and for "ordering vegan food", with the most likely answer first ("Strict diet" for vegan, an allergy answer for peanut). "Ordering tacos, I don't eat cilantro" was classed `preference`, so the question was not asked; Jev still decides when `/context` asks it.
- Topics: peanut "even from air or touch": "Explain my peanut allergy; Ask about allergen presence; Politely decline and leave". Vegan strict diet: "Explain my strict diet; Ask about animal ingredients; Order plant-based dishes; Refuse non-vegan items". Cilantro: "Greet the server; Order tacos without cilantro; Choose salsas and toppings; Thank the server". Median 1.0 s.

### Phrasebooks (rubric 3.0, means of 0 to 4)

| Request (topics) | H: previous rules, ranked best / correctness / orientation | I: slimmer rules, ranked best / correctness / orientation |
|---|---|---|
| Peanut, air or touch (6) | 1 / 3.5 / 3.0 | 5 / 3.7 / 3.7 |
| Cilantro tacos (8) | 4 / 3.6 / 3.0 | 4 / 3.8 / 3.4 |
| Costa Rica surf (10) | 7 / 3.4 / 3.3 | 3 / 3.1 / 3.0 |
| Japanese vegan, strict diet (8) | 5 / 3.6 / 3.6 | 3 / 3.4 / 3.1 |
| All (32) | 17 | 15 |

- **Material correctness errors:** H 5, I 7. In Costa Rica, I had 6 against 3: four are English meanings ("cepillo" glossed as wax, a note that calls the wind both onshore and offshore, "jale con cuidado" glossed as "watch out for the pull", a gloss that leaves out a question), one is a wrong article ("los quillas") and one is wrong rip-current advice. H's were 2 empty placeholders ("Soy de .") and a garbled word ("sur near"). The gloss examples cut in v3 targeted this kind of error; with 2 repetitions the difference is not conclusive.
- **Allergy:** I was preferred in 5 of 6 topics with no material error; H once ordered in a kitchen whose salsa has peanuts, and once reversed the negation ("Ni siquiera el aire me hace daño" for "Even the air harms me").
- **Japanese:** one I topic replaced every kanji with its reading in parentheses ("(どうぶつせい)の(もの)は…"); H had one illogical line ("卵はだめですが、乳製品もだめです").

### Defects that pass every code check

- Japanese readings in parentheses instead of kanji: the script check passes (kana present), and the missing-reading check passes (no kanji left).
- Empty placeholders in the target text ("Soy de .", "Llevo  años").

Both are general format checks that fit the soft-check rule: retry the topic once, then flag.

## Speed and cost

- Median phrasebook time: Spanish 9.3 s (I) and 9.9 s (H); Japanese 17.8 s and 15.4 s.
- About $0.02 per Spanish and $0.03 per Japanese phrasebook. Test 8 used about $0.37 on OpenRouter; reviews ran on the owner's Claude subscription.

## Limits

- 2 repetitions of 4 requests, 1 reviewer model per item; the Costa Rica difference rests on 10 topics.
