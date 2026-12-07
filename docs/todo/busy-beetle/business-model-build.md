---
kind: record
status: current
summary: "Build the 2026-12-06 business model in the iOS app: StoreKit subscriptions and paywall, truncated previews and trial, archive view, essentials phrasebooks, client fair-use limits, refunds, and server abuse detection."
verified: 2026-12-07
---

# Build the business model in the iOS app

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Build what [business model and positioning](../../business.md#business-model) specifies, in the iOS app first ([client roles](../../business.md#client-roles)): a StoreKit 2 subscription group with week, month and year, a paywall that states the content and experience split and each renewal, purchase restore, and local renewal reminders with an in-app banner when notifications are off; 3 personalized previews truncated as specified, a preview counter, a one-week trial from the first generation, and instant unlock of full previews on payment; the archive view for lapsed learners and ended trials; essentials phrasebooks, one per language and ability, offered after the first phrasebook in a language; client fair-use limits of 7 phrasebooks and 100 new breakdowns in any rolling 7 days; refund handling that returns a revoked period's phrasebooks to preview; and server-side detection of abusive callers. The web app gets none of these until web and Android are decided.
- **Why:** Owner decision, 2026-12-06 ([decision record](../../decisions/2026-12-06-business-model.md)). The iOS app has no payment, preview or archive code today; the [iOS port](ios-port.md) brings it to the web feature set first.
- **Open questions:** After a refund, whether content made before the refunded period keeps its archive access. How essentials phrasebooks reach the app: bundled with the build or served from a cache. What the server reports as abuse, and where.
- **Done when:** A TestFlight build shows every learner state in the [learner states](../../business.md#learner-states) table, buys and restores each subscription in the StoreKit sandbox, and enforces the fair-use limits; [iOS architecture](../../ios/architecture.md) describes the implementation; the server reports abusive callers.
