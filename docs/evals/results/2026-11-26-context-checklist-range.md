---
kind: record
status: current
summary: "Before-and-after check of the /context prompt's checklist range, 5 to 8 against 4 to 6, on Gemini 3.5 Flash Lite: all 32 replies valid, five or six topics under both, none above six."
verified: 2026-11-26
---

# /context checklist range: 5 to 8 against 4 to 6

On 2026-11-26 the owner set the most topics in one phrasebook to six ([decision](../../decisions.md)) and approved changing the checklist line of [`prompt.txt`](../../../api/src/context/prompt.txt) from `CHECKLIST — 5 to 8:` to `CHECKLIST — 4 to 6:`. No other line of the prompt changed. This record is the before-and-after evaluation that a prompt change requires. Nothing was deployed.

**Outcome:** passed. Every reply was valid under both prompts, no reply had more than six topics under either, and the new range moved the usual count from six to five or six.

## Method

A throwaway script called the default backend (Gemini 3.5 Flash Lite on Vertex) through the production adapter, with `buildContextPrompt` and the 2,000-token output cap, as owner-authorized paid calls. It used eight inputs: the three requests in `evals/fixtures/baseline-context.json` and the seed, language and ability of the five contexts in `evals/fixtures/contexts.json` (Mandarin, Japanese, Czech, Ukrainian and Spanish). Each input ran twice per prompt, 16 calls per prompt and 32 in total, with the two runs minutes apart. Topic counts are from the raw reply, before the server's clamp.

## Results

| Measure | 5 to 8 (before) | 4 to 6 (after) |
|---|---|---|
| Valid replies | 16 of 16 | 16 of 16 |
| Replies with five topics | 2 | 9 |
| Replies with six topics | 14 | 7 |
| Replies with more than six | 0 | 0 |
| Mean topics | 5.9 | 5.4 |
| Mean topics checked by default | 4.6 | 4.3 |
| Mean questions | 2.1 | 2.1 |
| Median latency | 1.78 s | 1.96 s |
| Slowest call | 5.1 s | 3.8 s |
| Mean input tokens | 1,622 | 1,622 |
| Mean output tokens | 505 | 489 |
| Estimated cost per call | $0.00175 | $0.00171 |

- **Counts.** No reply under either prompt had fewer than five topics or more than six, so the server's clamp never ran. The prompt's own example has six items.
- **What the limit removes.** The earlier prompt never returned seven or eight topics in this sample, so the six-topic limit takes away little that learners were getting. The new range mostly trades a sixth topic for none in about half the replies.
- **Latency.** The first calls of each run were the slowest (about 5 s before, 3.4 to 3.8 s after); the rest took 1.7 to 2.2 s under both prompts. The difference in medians is within that spread.
- **Tokens.** Input is unchanged and mean output fell by about 3%, in line with the shorter lists.

## Limits

Sixteen calls per prompt, two samples per input, one model, one day. Checklist labels were read for three inputs and not scored; no review of usefulness, ordering or the checked defaults was done. Raw replies were not retained.
