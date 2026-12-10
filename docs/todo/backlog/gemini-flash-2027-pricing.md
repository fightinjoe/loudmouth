---
kind: record
status: current
summary: Update gemini-3.8-flash promotional rates in api/src/pricing.js before 2026-12-31.
verified: 2026-12-10
---

# Update gemini-3.8-flash 2027 pricing

Part of the [backlog](../backlog.md).

- **What:** Check Vertex AI's 2027 standard pricing for gemini-3.8-flash and update PRICING['gemini-3.8-flash'] in api/src/pricing.js (and PRICING_VERIFIED_AT on deploy) before the promotional rates expire on 2026-12-31.
- **Why:** Owner approval during 2026-12-10 adversarial review: api/src/pricing.js notes that gemini-3.8-flash rates (bash.75 / .75 per 1M) are promotional through 2026-12-31 and will under-price admission reserves if g-flash is used in 2027.
- **Done when:** api/src/pricing.js holds the verified 2027 gemini-3.8-flash rates and api/src/test/pricing.test.js passes.
