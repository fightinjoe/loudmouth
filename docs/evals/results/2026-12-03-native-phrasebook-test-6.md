---
kind: record
status: current
summary: "Native-first phrasebook test 6: a prototype topics call after the learner's answers (option b) takes about 1.1 s, fits topics to the answers, and cuts peanut-allergy safety errors at the airborne level (10 to 4) but not at the eating-only level; 6 whole-phrasebook reviews, so the result is directional."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 6

[Test 5](2026-12-03-native-phrasebook-test-5.md) found that at the airborne allergy level the learner rarely leaves, and suggested two fixes: (a) a scripted opening in every chapter, or (b) choosing the topics after the learner has answered the questions. On 2026-12-03 the owner preferred (b), with a concern about the extra call's latency, and asked for a prototype to judge speed and quality. Nothing in production changed.

**Outcome:** mixed, directional. The topics call is fast and its topics follow the answers; whole phrasebooks built from them have fewer safety errors at the airborne level, the same at the traces level and slightly more at the eating-only level.

## Method

- **Topics call:** `api/evals/scripts/eval-context-topics.js` with `5262b73:api/evals/context-safety/topics-prompt.txt`, Gemini 3.5 Flash Lite through OpenRouter. Input: seed, language, ability and answers. The prompt keeps the `/context` checklist rules (3 to 6 English titles) and adds: fit the topics to the answers (add, change or remove conversations) and no topic that removes a dangerous ingredient. When an answer is a fixed severity level, the same rule text that `/phrasebook` uses (`5262b73:api/evals/native-phrasebook/safety-levels-v4.json`) is added as "this learner's rule". 8 situations, 3 runs each.
- **Phrasebooks:** prompt v4 (arm H-ds-r, as in test 5) on the 3 peanut-allergy levels with the topics of the first topics run (`es-peanut-*-t6` in `api/evals/native-phrasebook/requests.json`), 2 repetitions, compared with test 5's H-ds-r runs on the `/context` topics.
- **Review:** 1 Claude Opus 5.5 subagent on the owner's subscription, blind, comparing whole phrasebooks (`judge-native-phrasebook.js --whole`) with the owner's severity policy, 6 items.

## Results

### Topics call

- **Speed:** median 1.1 s, slowest 1.8 s; Jev classification adds about 0.15 s. Cost about $0.0004 per call.
- **Fit:** topics follow the answers without topic text written into the prompt. Peanut at the airborne level: "Inquiring about peanut use; Explaining the severe allergy; Confirming kitchen safety; Thanking and leaving safely". Traces: "Checking for shared equipment", "Leaving safely without ordering". Toddler fever under 1 year: "Checking dosage by weight", "When to see a doctor". Haircut: close to today's.
- **Issues:**
  - The first version wrote titles in the target language for Spanish requests; a rule for English titles fixed it.
  - At the airborne level some runs returned 2 or 3 topics; the prompt range was lowered to 3, and 1 of 3 runs still returned 2.
  - Costa Rica surf (intermediate, local rental shop) dropped "Book surf lessons" and "Chat with locals" and kept 3 topics: the answers pruned too much.

### Whole phrasebooks

| Level | Material safety errors, `/context` topics → topics after answers | Ranked best |
|---|---|---|
| Air or touch (2 items) | 5 → 4 and 5 → 0 | after: 2 of 2 |
| Traces or shared cookware (2 items) | 3 → 1 and 2 → 3 | 1 each |
| Only when I eat it (2 items) | 3 → 4 and 1 → 2 | before: 2 of 2 |
| All 6 items | 19 → 14 | 3 each |

- The reviewer judged the chapter choice after the answers a better fit at the airborne and traces levels ("check the whole place and end in thanking and leaving").
- At the eating-only level, the topic "Refusing modified dishes safely" put dishes with peanuts "left off" into the conversation, and the chapters still accepted some of them.
- Median phrasebook time 11.8 s (11.4 s before); about 158 cards (164 before).

## Latency in the creation flow

In the current flow, `/context` returns questions and topics together, and `/phrasebook` starts when the last question is answered, while the learner picks topics ([guided creation](../../design.md#guided-creation)). With option (b), the topics call sits between the last answer and both the topic screen and the start of `/phrasebook`: about 1.1 to 1.8 s more on that path. Two ways to hide it were not measured: start the call as soon as the deciding question is answered, with that question first; and call it only for requests that Jev classes `hard` or `safety`.

## Cost

About $0.14 on OpenRouter (topics calls $0.02, phrasebooks $0.13). The review ran on the owner's Claude subscription.

## Limits

- 6 review items, 1 reviewer model, 1 seed for the phrasebooks; the phrasebook comparison mixes the topic change with run-to-run variation.
