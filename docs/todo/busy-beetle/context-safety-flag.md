---
kind: record
status: current
summary: "Optional: let /context flag safety-related situations (medical, mental health, high-risk tasks) and show a notice for them in web creation, after Antsy Aphid's standing notice."
verified: 2026-12-02
---

# Safety flag from /context

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Optional work (owner, 2026-12-01). The `/context` prompt marks a situation as safety-related in a wide sense: allergies and medical needs, mental health, and high-risk tasks such as flying a plane or operating a nuclear reactor. The `/context` response gets an optional field, for example `safety: boolean`, and web creation shows a notice when it is set. The prompt change in `api/src/context/prompt.txt` needs owner approval and before-and-after evaluations on safety and ordinary seeds (`AGENTS.md`). `validateContextResult` in `api/src/schema/index.ts` accepts exact fields only, so the web must accept the optional field and be live before the API sends it. Showing the notice on saved phrasebooks needs a stored field and a forward migration under the compatibility rules. Full classification of seeds stays in the backlog: [classify situation seeds](../backlog/context-classification.md).
- **Why:** Owner decision, 2026-12-01: Antsy Aphid shows the standing notice "HatchPhrase can make mistakes." on every creation step ([sensitive contexts](../antsy-aphid/sensitive-contexts.md)), and a notice tied to safety-related situations moves after that launch. Today `/context` returns questions, a checklist and an image prompt with no classification ([POST /context](../../api/context.md)).
- **Done when:** `/context` returns the safety flag, the before-and-after evaluations are recorded in the [results ledger](../../evals/results.md), web creation shows the notice for flagged situations, and [POST /context](../../api/context.md) and the [design](../../design.md) describe it.
