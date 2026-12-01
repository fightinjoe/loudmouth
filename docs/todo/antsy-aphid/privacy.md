---
kind: record
status: current
summary: Write the privacy policy and store privacy disclosures covering what learners type and which model providers receive it.
verified: 2026-12-01
---

# Privacy policy and data handling

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** a public privacy policy (the App Store privacy details moved to [Launch: Busy Beetle](../busy-beetle/store-listings.md)), covering what learners type (situations, answers, phrases sent for breakdown), which third-party model providers receive it, what the API logs and how long logs are kept, and that the library stays on the device. It also covers the persistent anonymous Firebase identity, the App Check, App Attest and reCAPTCHA anti-abuse signals those providers process, and the server-side admission ledger keyed by that identity.
- **Why:** owner accepted the suggestion, 2026-11-12. Requests are forwarded to third-party model providers selected in `api/src/llm-config.js` (English generation goes to DeepSeek and covers to Black Forest Labs, both through OpenRouter: [operations](../../api/operations.md#server-owned-model-selection), [`/phrasebook-image`](../../api/phrasebook-image.md)). The App Store requires a privacy policy and privacy details for any listing, and a public web launch needs the same policy. [API protection](../../api-design.md#api-protection) adds pseudonymous identity and anti-abuse processing: no visible account does not mean no personal or pseudonymous data is processed. API logs carry no learner text, provider output or error text, only sizes and fixed error fields ([structured diagnostics](../../api/operations.md#structured-diagnostics)); collecting seeds for product insight is a separate channel still to be designed with this policy ([decision](../../decisions/2026-11-30-content-free-api-logs.md)).
- **Done when:** the policy is published at a stable URL linked from the web app, and it is checked against the providers' data-retention terms.
