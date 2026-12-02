---
kind: record
status: current
summary: Before launch, give safety-critical situations such as allergies and medical needs a minimal treatment, for example a notice to check the phrases with a native speaker.
verified: 2026-12-01
---

# Minimal treatment of safety-critical contexts

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** Before the public launch, give safety-critical situations (allergies, medical needs and similar) a minimal treatment in the web client (the iOS client follows in [Launch: Busy Beetle](../busy-beetle.md)). Owner decision, 2026-12-01: every creation step shows the standing notice "HatchPhrase can make mistakes." under the situation (`CREATION_NOTICE` in `web/app/src/components/creation-panel.ts`), with no detection and no prompt change. A notice tied to safety-related situations flagged by `/context` is optional work in [Launch: Busy Beetle](../busy-beetle/context-safety-flag.md); full classification of seeds stays in the backlog: [classify situation seeds](../backlog/context-classification.md).
- **Why:** Owner decision, 2026-11-19: a minimal safety-critical treatment blocks the launch and full classification goes to the backlog. Phrasebooks are model-generated with no accepted linguistic baseline ([creation quality strategy](../../brief.md#creation-quality-strategy)), the evaluation baseline treats a severe peanut allergy as a separate safety challenge ([baseline](../../evals/baseline.md)), and people who need safety-critical text tend to want native-verified content ([business model and positioning](../../business.md#contexts-that-need-care)). Nothing in `/context` or the clients distinguishes such situations today.
- **Done when:** The web client shows the standing notice in creation, and the [design](../../design.md#guided-creation) page describes it.
