---
kind: record
status: current
summary: Raise the shared daily and monthly admission ceilings (dailyLimitMicros, monthlyLimitMicros) from the Antsy Aphid alpha values to fit paying users and the raised per-caller allowance.
verified: 2026-12-06
---

# Size the shared daily and monthly spend ceilings for paying users

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Set `dailyLimitMicros` and `monthlyLimitMicros` in `DEFAULT_CONTROL` (`api/src/protection/ledger.js`) and in each environment's stored control (`protection-admin.js apply-limits`) to values sized for paying users, from the alpha values of $10 a UTC day and $50 a UTC month (owner, 2026-12-10) ([API protection](../../api-design.md#api-protection)). The stored control needs the same operator path as the [per-caller allowance](caller-daily-allowance.md): `init` writes `DEFAULT_CONTROL` only once and `api/scripts/protection-admin.js` has no command that changes limits. The admission alerts at 50%, 80% and 100% of each ceiling ([monitoring](../antsy-aphid/monitoring.md)) follow the new values.
- **Why:** Owner request, 2026-12-06. The per-caller allowance rises to 1000 weight units with Busy Beetle, about 12 six-topic phrasebooks a day, and one caller at that maximum costs roughly $0.70 to $1.00 a day ([cost to serve](../../business.md#cost-to-serve)), so about a dozen heavy callers could exhaust the $10 daily ceiling and refuse every other caller with `GLOBAL_BUDGET`, including subscribers. The ceilings were set for the owner's ten trusted testers. In-flight requests also hold their full reserve against the ceiling until they settle, about $0.68 to $0.93 for a six-topic creation.
- **Open questions:** The values: fixed amounts or a rule tied to the number of subscribers, and how they are reviewed as usage grows.
- **Done when:** Staging and production store the new ceilings; the values and the reasoning behind them are on [API protection](../../api-design.md#api-protection); the admission alerts use them.
