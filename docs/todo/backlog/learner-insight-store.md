---
kind: record
status: current
summary: Design a separate, disclosed channel for learner situation seeds now that API logs carry no content.
verified: 2026-11-30
---

# Learner insight store

Part of the [backlog](../backlog.md).

- **What:** Design and build a purpose-built store for the situations learners ask for, with its own access, retention and disclosure, not linked to request IDs, identities or IP addresses. It is designed together with the privacy policy and the server cache.
- **Why:** Owner request, 2026-11-30, medium priority. API logs stopped carrying seeds, provider output and error text on 2026-11-30 with no debug setting ([decision](../../decisions/2026-11-30-content-free-api-logs.md)), which also removed the only view of what learners ask for. The decision names this channel as the replacement.
- **Done when:** The store, its access, retention and disclosure are designed, the privacy policy describes it, and [API operations](../../api/operations.md) says where to look.
