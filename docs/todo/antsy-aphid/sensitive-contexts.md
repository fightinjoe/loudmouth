---
kind: record
status: current
summary: Before launch, give safety-critical situations such as allergies and medical needs a minimal treatment, for example a notice to check the phrases with a native speaker.
verified: 2026-12-01
---

# Minimal treatment of safety-critical contexts

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** Before the public launch, give safety-critical situations (allergies, medical needs and similar) a minimal treatment in the web client (the iOS client follows in [Launch: Busy Beetle](../busy-beetle.md)), for example a notice to check those phrases with a native speaker. Full classification of seeds into safety-critical, vulgar and sensitive contexts is decided work that does not block the launch: [classify situation seeds](../backlog/context-classification.md). Any change to prompt `*.txt` files needs owner approval and before-and-after evaluations (`AGENTS.md`).
- **Why:** Owner decision, 2026-11-19: a minimal safety-critical treatment blocks the launch and full classification goes to the backlog. Phrasebooks are model-generated with no accepted linguistic baseline ([creation quality strategy](../../brief.md#creation-quality-strategy)), the evaluation baseline treats a severe peanut allergy as a separate safety challenge ([baseline](../../evals/baseline.md)), and people who need safety-critical text tend to want native-verified content ([business model and positioning](../../business.md#contexts-that-need-care)). Nothing in `/context` or the clients distinguishes such situations today.
- **Open questions:** Does the treatment show on every phrasebook, or only on safety-critical situations, which needs some detection before full classification exists? Wording and placement of the notice.
- **Done when:** The web client shows the chosen treatment for safety-critical situations, and the [design](../../design.md) page describes it.
