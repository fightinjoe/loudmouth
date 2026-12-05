---
kind: record
status: current
summary: Return notes on local expressions in a separate field rather than inside the English meaning, and show them on web and iOS.
verified: 2026-12-04
---

# Notes outside the English meaning

Part of the [backlog](../backlog.md).

- **What:** Have the English-meaning step return a short note in its own field, so the English meaning holds only the meaning, and fill the existing optional `notes` card field from it. Show notes on cards in the web app and iOS. This changes prompt files, so it needs owner approval and before-and-after evaluations (AGENTS.md).
- **Why:** Native-first tests put notes on local expressions in parentheses inside the English meaning; [test 9](../../evals/results/2026-12-03-native-phrasebook-test-9.md) found notes left inside English meanings ("(Ready.)", "(Slang: …)"), which reviewers counted as correctness errors. The shared card schema already accepts optional `notes` and `formality` on every card (`docs/card-schema.md`), but neither client shows them. The owner deferred the notes decision until seeing the output (2026-12-03); recorded here for after Antsy Aphid.
- **Open questions:** How the apps show a note (under the English meaning, on reveal, or only in the breakdown), and whether `formality` (for example slang) is shown too.
- **Done when:** Notes arrive in their own field, English meanings carry no notes, both clients show them, and docs/card-schema.md and docs/design.md describe the display.
