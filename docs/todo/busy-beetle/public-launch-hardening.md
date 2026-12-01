---
kind: record
status: current
summary: Free-text abuse resistance, a load and abuse test against staging, and dashboards, needed before the audience widens beyond the trusted testers.
verified: 2026-11-12
---

# Hardening before a wider audience

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Resist abuse of free-text inputs such as image prompts (attestation and quotas do not address prompt injection; the inputs are bounded in size only), run a load and abuse test against staging that shows quotas and spend limits holding, and build dashboards for request outcomes by failure level, latency per route and provider spend. See [API protection](../antsy-aphid/api-protection.md) and [monitoring](../antsy-aphid/monitoring.md) for the baseline.
- **Why:** Moved from Launch: Antsy Aphid on 2026-11-30: the first users are the owner's ten trusted testers under a $10 daily ceiling, which bounds abuse and load, so these rows are needed only before the audience widens (see [launch plan](../../proposals/antsy-aphid-launch-plan.md)).
- **Done when:** Free-text abuse is bounded as the owner decides, a load or abuse test against protected staging shows quotas and spend limits holding, and the dashboards exist and are described in [API operations](../../api/operations.md).
