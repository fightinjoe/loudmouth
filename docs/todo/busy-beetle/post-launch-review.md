---
kind: record
status: current
summary: Post-public-launch review of Cloud Run max-instances, body-read timeout, and App Check replay protection once real traffic exists.
verified: 2026-12-10
---

# Post-public-launch API limits and App Check review

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Once meaningful public-launch traffic exists, review Cloud Run --max-instances (currently 2 on staging and 4 on production in api/deploy.sh) and BODY_READ_TIMEOUT_MS (currently 10,000 ms in api/src/protection/body.js) against real latency, scaling and rejection metrics, and review whether Firebase Auth anonymous signup quotas and default App Check TTL remain sufficient or whether limited-use App Check tokens with replay protection ({ consume: true }) are needed on expensive routes.
- **Why:** Owner decision on 2026-12-10 during adversarial review: initial caps (2 staging, 4 production, 10s body timeout) and lightweight App Check verification (without replay protection) bound compute spend and keep latency/storage low now, but need re-evaluation against real public traffic.
- **Done when:** Production traffic metrics reviewed; --max-instances, BODY_READ_TIMEOUT_MS, Firebase Auth signup quotas and App Check replay policy are either confirmed or adjusted in api/deploy.sh, api/src/protection/body.js and api/src/protection/identity.js and documented in docs/api/deployment.md and docs/api/limits-and-costs.md.
