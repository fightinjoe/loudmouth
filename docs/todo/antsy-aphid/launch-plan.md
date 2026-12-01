---
kind: record
status: current
summary: "Write the production launch plan: platforms, audience, gates, rollout, monitoring and rollback."
verified: 2026-11-30
---

# Production launch plan

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** a written plan for launching to the public: which clients ship (web PWA, iOS, or both) and in what order, who the first users are, store and legal requirements, rollout steps and rollback. The gates are the rows of this milestone: every row blocks the launch, and work that can ship later goes to the [backlog](../backlog.md) (owner decision, 2026-11-14). Planned work the plan creates becomes rows on this milestone. The client roles, first users, reach and growth gating it relies on are settled in steps 2 to 4 of the [business model and positioning plan](../busy-beetle/business-model.md#plan).
- **Why:** owner request, 2026-11-12. The v4 web and API were live from 2026-11-13 ([production state](../../api/deployment.md#production)), but no page defines what "launched" means. A proposed schedule to an invited beta, prepared 2026-11-04 and not approved, is in the [beta delivery plan](../../proposals/beta-delivery-plan.md); its open decisions (who the beta is for, invite-only enrollment, legacy data and old app versions, and who owns triage and the decision to stop generation) belong in this plan. The 2026-11-04 [protection decision](../../decisions/2026-11-04-api-protection.md#decision) selected a coordinated release of protected web and migrated native clients with production generation paused until then. The owner kept that policy on 2026-11-27: the protected API and web were released to `daw-loudmouth-production` that day while it had no customers, and its admission was paused again until both clients pass together.
- **Decided (owner, 2026-11-30):** Antsy Aphid ships the web only, to the owner's first ten people by private link, with the owner alone deciding to stop generation. The iOS app and store listings are not part of it. The draft [launch plan](../../proposals/antsy-aphid-launch-plan.md) records these, the rollout in batches, stop triggers and rollback; it is not yet approved. The rows only a later launch needs moved to [Launch: Busy Beetle](../busy-beetle.md) on 2026-12-01 (the owner confirmed the cut line). The 2026-11-04 coordinated-release policy stands until the plan is approved.
- **Done when:** the plan exists as a wiki page or proposal, the owner has approved it, and the work it creates is on this milestone.
