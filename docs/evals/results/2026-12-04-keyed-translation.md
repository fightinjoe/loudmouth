---
kind: record
status: current
summary: "Before-and-after test of keyed translation output in /phrasebook: the positional reply misaligned 3 lines in one of 14 topics and the keyed reply none; keyed \"key|text\" strings cost about 16% more and add about 0.3 s per Spanish topic; Japanese and Chinese topics often lose a conversation line to a reading slip under the soft-check rule."
verified: 2026-12-04
---

# Keyed translation output, before and after

On 2026-12-04 the owner asked to stop matching translations to their English by position: the server gives every English entry a key, the model returns each translation with its key, and code strips the keys. The owner approved the prompt change (`api/src/phrasebook/translate-prompt.txt`, `reading-rules-ja.txt`) and the cost of this test. Production code is changed in the same commit; nothing is deployed.

**Outcome:** passed for alignment and cost, with a reliability finding for Japanese and Chinese that needs an owner decision.

## Method

- **Runner:** `api/evals/scripts/eval-translation-keys.js`. The English for 14 topics (Costa Rica surf, haircut, Japanese vegan, Mandarin feeling sick) was generated once with DeepSeek and frozen. Each topic was translated once by Gemini 3.5 Flash Lite through OpenRouter with the previous positional prompt, schema and parser (a temporary copy of the code at `db3482f`) and with the keyed ones.
- **Keyed formats tried:**
  1. One object per line, `{"key": "s0", "text": "…"}`: about 85% more output tokens for Spanish, because each object is printed over several lines.
  2. One property per key in a map: Vertex rejects the schema as too complex (400) for a full-size Japanese topic (62 phrases with romanizations); accepted for Spanish.
  3. **Adopted:** compact strings, `"s0|…"` (Japanese `"s0|…|romanization"`), and keyed Word objects. The schema has a fixed size whatever the topic size; Vertex accepted it at full size in Japanese, Mandarin and Spanish.
- **Review:** one Claude Opus 5.5 subagent on the owner's subscription, blind, compared the two translations of each topic line by line for alignment, correctness and naturalness (11 topics where both succeeded).

## Results

| | Positional (before) | Keyed objects | Keyed strings (adopted) |
|---|---|---|---|
| Spanish median output tokens / call time | 945 / 3.1 s | 1,756 / 4.3 s | 1,224 / 3.4 s |
| Japanese | 2,112 / 5.9 s | 2,974 / 6.8 s | 2,388 / 6.1 s |
| Mandarin | 2,115 / 6.3 s | 2,744 / 6.6 s | 2,382 / 6.1 s |
| Cost of the 14 topics | $0.062 | $0.091 | $0.072 |
| Topics rejected (one call, no retry) | 1 of 6 `ja`/`zh` | 1 of 6 | 3 of 6 |

Blind review of the 11 topics both versions translated:

| | Positional | Keyed strings |
|---|---|---|
| Lines translated as a different English line | 3 (in one topic) | 0 |
| Material errors | 9 | 3 |
| Minor errors | 24 | 22 |
| Judged better | 1 topic | 6 topics (4 equal) |

- **Misalignment is real:** in the positional reply for "Rent a surfboard", "Okay, I'll take it for two days." came back as "¿Cuánto cuesta por un día?", the translation of an earlier line, with the count still correct, so no check could see it. The keyed reply had none.
- **Rejected topics:** every rejection, in both versions, is a conversation line whose Japanese or Mandarin reading slipped (for example お作り[つく]り, where the reading follows the wrong characters). Since the soft-check change of 2026-12-03, a Japanese or Chinese phrase with a Han character lacking a reading is dropped, and a dropped conversation line rejects the attempt; production retries once and then fails the request. Before that change such a phrase was kept without that reading. The 3 of 6 for keyed strings against 1 of 6 is within the noise of single calls; the rate is what matters.
- **English drift again:** the frozen English for "Chat with locals" came back in Spanish from DeepSeek, the defect that started the native-first proposal; both versions copied it.

## Largest topics

After the merge with request-sized admission, one Japanese topic filled to the section limits was translated with the keyed format, to check the 6,000-token output cap (`api/evals/artifacts/translation-keys-max/`). It was built from the frozen Japanese vegan topics; the limit topic repeats exchange lines to reach 6 turns of 3 responses in each of 4 exchanges.

| Topic | Phrases / Words | Output tokens | Call time | Result |
|---|---|---|---|---|
| Dense, real content | 40 / 18 | 3,334 | 9.3 s | ok, nothing dropped |
| At every section limit | 92 / 18 | 4,581 (76% of the cap) | 12.3 s | ok, 1 alternative response dropped (soft check) |

A topic at the limits leaves about 1,400 tokens of margin. Counts above the limits are kept with `count-overrun` flags, so a larger reply from the English model can still reach the cap; that was already true of the positional format.

## Cost

About $0.26 on OpenRouter, including schema trials, smoke runs and the largest-topic check. The review ran on the owner's Claude subscription.

## Limits

- One translation per topic and version; 1 reviewer model.
