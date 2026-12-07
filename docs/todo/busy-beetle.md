---
kind: ledger
status: current
summary: "Launch: Busy Beetle, the second public launch: the iOS app and store listings, the business model and growth, and the hardening needed before a wider audience."
verified: 2026-12-01
statuses: [open, in-progress, blocked, done]
---

# Launch: Busy Beetle

The launch after Antsy Aphid, which ships the web app to the owner's trusted testers. Everything that Antsy Aphid does not need moves here: the native iOS app and its protection acceptance, store listings and App Store declarations, the business model, positioning and growth, and the hardening needed before the audience widens. Production deployment state is owned by [API deployment](../api/deployment.md#production).

| Section | Open | In progress | Blocked | Done |
|---|---|---|---|---|
| Client › Web | 1 | 0 | 0 | 0 |
| Client › iOS | 4 | 7 | 0 | 2 |
| API + Server | 3 | 0 | 0 | 0 |
| API + Server › Hardening | 3 | 0 | 0 | 0 |
| Product + legal › Business model and positioning | 8 | 1 | 0 | 4 |
| Product + legal › Store listings | 2 | 0 | 0 | 0 |
| Product + legal › Sensitive contexts | 1 | 0 | 0 | 0 |
| **Total** | **22** | **8** | **0** | **6** |

## Client

### Web

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-06 | open | Remove JSON export and import from the web app: the phrasebook Export JSON action, card-batch import and full-library backup and restore | [details](busy-beetle/remove-json-export-import.md) |

### iOS

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-12 | open | VoiceOver, enlarged-text and thumb-reach checks of the ported app | [details](busy-beetle/ios-port.md) |
| 2026-11-27 | in-progress | Set the iOS app's display name to HatchPhrase (it shows Loudmouth) | [details](busy-beetle/ios-protection-acceptance.md) |
| 2026-11-15 | open | Build with full Xcode and verify App Attest, token refresh and unsupported-device denial on a physical device and TestFlight | [details](busy-beetle/ios-protection-acceptance.md) |
| 2026-11-15 | open | Register the staging bundle and Firebase iOS apps, and supply the protection build inputs | [details](busy-beetle/ios-protection-acceptance.md) |
| 2026-11-17 | in-progress | Confirm in a full-Xcode build that the protection build inputs reach the built Info.plist (they moved to `ios/Config/Info.plist`) | [details](busy-beetle/ios-protection-acceptance.md) |
| 2026-11-27 | in-progress | Guided creation through `/context` and `/phrasebook`, with title and cover requests | [details](busy-beetle/ios-port.md) |
| 2026-11-27 | in-progress | Phrasebook landing and category sheets | [details](busy-beetle/ios-port.md) |
| 2026-11-27 | in-progress | Phrase breakdown | [details](busy-beetle/ios-port.md) |
| 2026-11-27 | in-progress | Stars and starred Review | [details](busy-beetle/ios-port.md) |
| 2026-11-27 | in-progress | v4 library contracts from the card schema (backup is not part of the iOS app) | [details](busy-beetle/ios-port.md) |
| 2026-11-12 | open | Test the port against the v4 API on a physical device | [details](busy-beetle/ios-port.md) |
| 2026-11-27 | done | ~~Inventory drift between the iOS app and the web experience~~ | [details](busy-beetle/ios-port.md) |
| 2026-11-15 | done | ~~Remove the retired `/translate` and `/generate-cards` calls~~ | [details](busy-beetle/ios-port.md) |

## API + Server

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-06 | open | Size the shared daily and monthly spend ceilings for paying users, so a few heavy callers cannot use up the day for everyone | [details](busy-beetle/global-spend-ceilings.md) |
| 2026-12-06 | open | Raise the per-caller daily allowance from 300 to 1000 weight units, so one caller can make 7 six-topic phrasebooks in a day with room for breakdowns | [details](busy-beetle/caller-daily-allowance.md) |
| 2026-11-15 | open | App attestation | [details](busy-beetle/ios-protection-acceptance.md) |

### Hardening

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-12 | open | Dashboards for request outcomes by failure level, latency per route and provider spend | [details](busy-beetle/public-launch-hardening.md) |
| 2026-11-12 | open | Load and abuse test against staging shows quotas and spend limits holding | [details](busy-beetle/public-launch-hardening.md) |
| 2026-11-12 | open | Resist abuse of free-text inputs such as image prompts | [details](busy-beetle/public-launch-hardening.md) |

## Launch

| Date | Status | Description | Details |
|---|---|---|---|

## Product + legal

| Date | Status | Description | Details |
|---|---|---|---|

### Business model and positioning

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-19 | open | Compare HatchPhrase and Travelwolf hands-on on the same situations, focused on design and user experience | [details](busy-beetle/business-model.md) |
| 2026-11-19 | open | Decide the long-term relationship between the web app and the iOS app: market for a PWA, Apple limits on web apps, payment channels | [details](busy-beetle/business-model.md) |
| 2026-11-19 | open | Choose channels to reach target users, for marketing and for recruiting early beta testers | [details](busy-beetle/business-model.md) |
| 2026-11-19 | open | Set the growth strategy: how access is gated and widened while one person runs and supports the product | [details](busy-beetle/business-model.md) |
| 2026-11-19 | open | Write the business model and market positioning wiki page from the settled answers | [details](busy-beetle/business-model.md) |
| 2026-11-13 | in-progress | Compare business models against the product principles and the cost to serve | [details](busy-beetle/business-model.md) |
| 2026-12-06 | open | Decide which essentials phrasebooks ship and how they are made | [details](busy-beetle/business-model.md) |
| 2026-11-13 | open | Decide whether to measure production cost for more languages (Chinese, Czech, Ukrainian, more Japanese) | [details](busy-beetle/business-model.md) |
| 2026-11-13 | open | Log the chosen business model in decisions | [details](busy-beetle/business-model.md) |
| 2026-12-06 | done | ~~Decide whether paid plans need their own fair-use cap~~ | [details](busy-beetle/business-model.md) |
| 2026-12-06 | done | ~~Price the week, month and year subscriptions~~ | [details](busy-beetle/business-model.md) |
| 2026-11-19 | done | ~~Define the target user and the market position against translation-style AI competitors~~ | [details](busy-beetle/business-model.md) |
| 2026-11-13 | done | ~~Measure the cost to serve per phrasebook and per user~~ | [details](busy-beetle/business-model.md) |

### Store listings

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-12 | open | App Store privacy details that match the policy | [details](busy-beetle/store-listings.md) |
| 2026-11-27 | open | Use the name HatchPhrase in the App Store and Google Play listings | [details](busy-beetle/store-listings.md) |

### Sensitive contexts

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-02 | open | Optional: /context flags safety-related situations, and web creation shows a safety notice for them | [details](busy-beetle/context-safety-flag.md) |

## Notes

- 2026-12-06: business model redrafted: native apps first with no login, a personalized but truncated preview of 3 phrasebooks, free essentials phrasebooks, and week, month and year subscriptions after which content stays in an archive view ([draft decision](busy-beetle/business-model.md#draft-decision-2026-12-06)). Not yet adopted.
