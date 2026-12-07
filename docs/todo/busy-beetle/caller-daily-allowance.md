---
kind: record
status: current
summary: Raise callerDailyWeight from 300 to 1000, so one caller can make 7 six-topic phrasebooks a day with room for breakdowns, in code and in each environment's stored control.
verified: 2026-12-06
---

# Raise the per-caller daily allowance to 1000

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Raise `callerDailyWeight` in `DEFAULT_CONTROL` (`api/src/protection/ledger.js`) from 300 to 1000 (owner decision, 2026-12-06): a six-topic phrasebook weighs 80 with `/context` (10), `/phrasebook` (10 per topic), `/phrasebook-title` (2) and `/phrasebook-image` (8), from `buildWorkPlan` in `api/src/protection/policy.js`; a breakdown weighs 5. 1000 admits 12 six-topic phrasebooks, or 200 breakdowns, or 7 phrasebooks and 88 breakdowns. `init` writes `DEFAULT_CONTROL` only when the control document does not exist, and `api/scripts/protection-admin.js` has no command that changes limits, so staging and production need an operator path to update the stored value. The staging acceptance quota check (`api/scripts/staging-acceptance.js`) admits `callerDailyWeight / 2` title requests, so its run grows from 150 to 500 title requests. Update [API protection](../../api-design.md#api-protection).
- **Why:** Owner decision, 2026-12-06: the fair-use cap in the [draft business model](business-model.md#draft-decision-2026-12-06) allows 7 phrasebooks in any rolling 7 days, including 7 on the day a learner pays, but the current allowance admits about 3 six-topic phrasebooks a day and answers the fourth with 429 `CALLER_QUOTA`. Under the draft's abuse policy the client enforces fair use and the server's daily allowance stays the hard limit against basic abuse.
- **Timing:** with Busy Beetle, not with the Antsy Aphid tester build (owner decision, 2026-12-06). The allowance applies to every caller, including free previews.
- **Done when:** Staging and production store the new `callerDailyWeight`; one caller can make 12 six-topic phrasebooks in a UTC day and the 13th meets `CALLER_QUOTA`; the staging acceptance passes; [API protection](../../api-design.md#api-protection) states the value.
