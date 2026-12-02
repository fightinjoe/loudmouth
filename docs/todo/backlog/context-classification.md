---
kind: record
status: current
summary: Classify situation seeds in /context into contexts such as safety-critical, vulgar and sensitive, and give each class its own handling in the clients.
verified: 2026-11-19
---

# Classify situation seeds for sensitive contexts

Part of the [backlog](../backlog.md).

- **What:** `/context` classifies each situation seed into contexts that need care, such as safety-critical (allergies, medical), vulgar and sensitive, and the web and iOS clients handle each class in its own way. The classes, their handling and how the classification is made are to be designed. Any change to prompt `*.txt` files needs owner approval and before-and-after evaluations (`AGENTS.md`). The minimal safety-critical treatment that blocks the launch is [a separate todo](../antsy-aphid/sensitive-contexts.md). A first step, an optional safety flag from `/context`, is planned for [Launch: Busy Beetle](../busy-beetle/context-safety-flag.md).
- **Why:** Owner idea, 2026-11-19, while settling the target user: there is a long list of contextual edge cases to handle thoughtfully. `/context` makes one model call per seed and returns questions, a checklist and an image prompt with no classification ([POST /context](../../api/context.md)); cards already carry a `vulgar` formality value (`api/src/schema/index.ts`, `FORMALITIES`).
- **Open questions:** Which classes, and what each one changes (a notice, a refusal, a change of register)? Is classification part of the existing /context model call or a separate one?
- **Done when:** The classes and their handling are specified in [POST /context](../../api/context.md) and the [design](../../design.md), shipped in web and iOS, and evaluated on representative seeds for each class.
