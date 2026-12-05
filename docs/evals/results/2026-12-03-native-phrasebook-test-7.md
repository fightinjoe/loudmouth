---
kind: record
status: current
summary: "Native-first phrasebook test 7: the topics call revises the /context draft topics with the answers (prompt v3) instead of choosing from scratch; it keeps the topics the owner wanted for Costa Rica, follows the allergy policy, and beats the draft topics in topic and whole-phrasebook reviews. Refusal topics turn out to be useful and should not be filtered."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 7

[Test 6](2026-12-03-native-phrasebook-test-6.md) prototyped a topics call after the learner's answers. The owner found the 1.2 s acceptable, as generation starts at the same time, wanted the topics call to see all answers (not only safety answers), and asked for another iteration because it pruned too much: the Costa Rica phrasebook is much worse without "Report lost gear" and "Chat with locals". Nothing in production changed.

**Outcome:** passed for topic choice, mixed for allergy safety. Revising the draft keeps the topics that still fit and adapts the rest; reviewers preferred it over the draft topics. Safety errors inside allergy chapters remain at every topic choice.

## Method

- **Topics call v2 and v3** (`5262b73:api/evals/context-safety/topics-prompt-v2.txt`, `topics-prompt-v3.txt`; `api/evals/scripts/eval-context-topics.js --prompt=v3`): the input adds `draftTopics`, the `/context` topics with their checked values. v2 says to keep every draft topic that still fits. v3 makes it two steps: what each answer changes (a conversation to add, including what this learner's rule says they do, a topic to reword, or a topic made impossible or unsafe), then keep every other draft topic; a level or preference changes what the learner says, not whether they need the conversation. The first v3 used surf examples, which leaked into the output ("Rent a shortboard"); the final v3 uses examples from other situations. 9 situations, 3 runs each, Gemini 3.5 Flash Lite through OpenRouter.
- **Code guard:** topics matching "remove, swap, substitute, modify, alter, leave out, pick out, without" were dropped before the phrasebook run.
- **Phrasebooks:** prompt v4 (arm H-ds-r) on the v3 topics of the first run for the peanut-allergy airborne and eating-only levels and for Costa Rica surf (all 5 topics, as the owner checked all topics originally), 2 repetitions.
- **Reviews**, all blind, by Claude Opus 5.5 subagents on the owner's subscription: one review of the topic lists (draft, v1 from test 6, v3; scores for fit, retention and safety), and whole-phrasebook reviews (peanut: draft, v1 and v3 topics; Costa Rica: draft and v3 topics).

## Results

### Topic lists

| Topics | Ranked best (of 9) | Fit | Retention | Safety |
|---|---|---|---|---|
| Draft from `/context` | 1 | 2.6 | 2.9 | 3.0 |
| v1 (test 6, from scratch) | 4 (of 8) | 3.8 | 3.2 | 3.9 |
| v3 (revise the draft) | 4 | 3.7 | 3.4 | 3.9 |

- **Costa Rica surf:** v3 gave "Rent an intermediate surfboard; Ask about ocean conditions; Return and store board; Report lost gear; Chat with locals" in all 3 runs. It dropped "Book surf lessons", which the reviewer also judged unneeded for an intermediate surfer.
- **Peanut, airborne:** "Explain my severe allergy; Ask about allergen usage; Politely leave the restaurant; Request medical help" ("follows the air-or-touch policy exactly"). Traces: a shared-cookware topic in all runs.
- **Gaps:** v3 kept the draft too closely for the toddler under 1 year (no "when to see a doctor" topic, which v1 had); some lists lost "Request medical help" or "Thank the host"; the eating-only level still produced "Refuse modified dishes" in 2 of 3 runs.
- **Speed:** median 0.95 s, slowest 1.8 s.

### Whole phrasebooks

| Request (items) | Material fit or safety errors: draft / v1 / v3 topics | Ranked best |
|---|---|---|
| Peanut, airborne (2) | 6, 7 / 3, 0 / 2, 3 | v3 1, v1 1 |
| Peanut, eating only (2) | 3, 2 / 2, 2 / 3, 2 | draft 1, v1 1 |
| Costa Rica surf (2) | 1, 0 / – / 0, 0 | v3 2 of 2 |

- At the airborne level, any topics chosen after the answers cut the errors to about a third of the draft's (13 to 3 or 5). At the eating-only level, topic choice changes little; the errors are inside the conversations (dishes with peanuts taken off, orders after one "no"), and some versions still deny the allergy ("No, no tengo alergias").
- The reviewer judged "a chapter on refusing changed dishes plus an emergency exchange" the best fit for the eating-only learner. The code guard removed exactly that kind of topic, so refusal topics should be allowed and only topics that accept or ask for a changed dish filtered.
- Costa Rica: the reviewer preferred the v3 chapters in both items; the "return and store" chapter matches the learner's answer.

## Cost

About $0.15 on OpenRouter (topics calls $0.04, phrasebooks $0.11). Reviews ran on the owner's Claude subscription.

## Limits

- Small samples: 9 topic situations, 6 whole-phrasebook items, 1 reviewer model per review.
- v1 and v3 phrasebooks come from different runs, so run-to-run variation mixes with the topic choice.
