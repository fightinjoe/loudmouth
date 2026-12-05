---
kind: record
status: current
summary: Compare Gemini 3.8 Flash and DeepSeek against Gemini 3.5 Flash Lite for the native-first English-meaning step with rubric 3.0.
verified: 2026-12-04
---

# Stronger model for English meanings

Part of the [backlog](../backlog.md).

- **What:** Run the native-first comparison runner (`api/evals/scripts/eval-native-phrasebook.js`) with Gemini 3.8 Flash and with DeepSeek as the English-meaning model, against Gemini 3.5 Flash Lite, on Spanish and Japanese requests, and review blind with rubric 3.0 for correctness first. Report cost and latency per phrasebook.
- **Why:** In [test 9](../../evals/results/2026-12-03-native-phrasebook-test-9.md), conversations in order cut English-meaning errors by about a third, but errors remained in every arm: short replies taken literally ("Listo" as "Ready"), notes inside the English, and wrong surf words in the Spanish that the English step did not flag. Gemini 3.5 Flash Lite is the weakest model in the chain. The owner put further model comparisons on hold on 2026-12-03 and asked to track them for after Antsy Aphid.
- **Done when:** A results record compares the models on rubric 3.0 correctness, cost and latency, and the native-first proposal names the chosen English-meaning model.
