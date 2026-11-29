---
kind: record
status: current
summary: Inventory of API and gateway errors, how web and iOS present them, how they are logged and diagnosed, and what is shown or hidden.
verified: 2026-11-27
---

# Error messages: inventory, presentation and diagnosis

Part of the [backlog](../backlog.md).

- **What:** write one wiki page that owns error handling end to end: every error class the API, the API Gateway and the clients produce (protection 401, 403, 429 and 503; endpoint 400, 413, 502 and 504; gateway-generated responses; network and redirect failures; local storage failures), how each appears in the web app (`web/app/src/js/phrasebook-api.ts`, `web/app/src/components/creation-panel.ts`, `web/app/src/panes/details-pane.ts`) and the iOS app (`ios/Loudmouth/Services/APIClient.swift`), which are deliberately silent (title and cover failures), what the API logs for each and how an operator traces a learner's report to log entries, and which details are shown to learners and which are hidden. Gaps it finds become their own todos.
- **Why:** owner request, 2026-11-27, after choosing to keep the client-side mitigation for gateway errors: API Gateway cannot add CORS headers to its own 401 and 504 responses, so the web app shows them as a lost connection ([API protection](../antsy-aphid/api-protection.md#audit-findings-on-the-merged-code)). Error wording is spread across the web and iOS request layers and panels, the web app has no client error reporting (no telemetry dependency in `web/app/package.json`), and the API logs still include learner text ([known gaps](../antsy-aphid/api-protection.md#known-gaps-in-the-baseline)). Not a launch gate.
- **Done when:** a wiki page lists each error class with its web and iOS presentation, its log events and its diagnosis steps, records what is shown and hidden, and is linked from [API design](../../api-design.md); follow-up work is logged as todos.
