---
kind: record
status: current
summary: "Why the minute monitor job was retired: the API logs daily and monthly budget use on each accepted admission, the budget alerts read those logs, and the monitor's own alerts were dropped."
verified: 2026-12-08
---

# Retire the minute monitor

Decided by the owner on 2026-12-08. How monitoring works now is owned by [monitoring, alerts and invoice budget](../api/environment-setup.md#monitoring-alerts-and-invoice-budget).

## Context

- **What the monitor did.** A Cloud Scheduler job started the Cloud Run Job `translation-api-monitor` every minute. It ran `protection-admin.js status --monitor`, which read the admission ledger in Firestore and logged one `protection_monitor` event: budget use, held money and reservation counts. It never changed the ledger. The ledger itself is Firestore documents changed in transactions by `reserve` and `settle`; logs only report on it.
- **What depended on it.** The 50% and 80% daily and monthly admission alerts, the "Uncertain reservations" alert and the "Monitor missing" heartbeat alert read only the monitor's events; the overshoot and ledger-failure alerts read the monitor's and the API's.
- **Cost.** Cloud Run bills each job run at least one minute, although a run worked about 5 s: about $1.55 a day, $45 a month, for one environment ([measurement](../evals/results/2026-12-08-staging-monitoring-cost.md)). Production would have doubled it.
- **Little added value.** Spend changes only when the ledger admits or settles a request. While admission is paused, and between requests, every run repeated the same numbers. Since [2026-12-03](../api/admission-control.md#recovering-a-stuck-reservation) settlement no longer leaves work uncertain, so the uncertain-reservation alert could only report a damaged ledger.

## Options considered

1. **Run the monitor less often**, for example every 5 or 15 minutes: about $5 a month per environment, and the heartbeat alert widens. Keeps a second program to build, deploy and grant.
2. **Pause the scheduler while admission is paused:** free when idle, but someone must remember to resume it, and the alerts are blind until then.
3. **Let the API log budget use itself** on each accepted admission. `reserve` already reads the day and month budgets and the ceilings in its transaction, so the fields cost no extra reads.

## Decision

Option 3 (owner, 2026-12-08: cheaper and one less service to run).

- An accepted `ledger_outcome` carries `dailyUtilization` and `monthlyUtilization`, the share of each ceiling used once its reserve is counted (`reserve` in `api/src/protection/ledger.js`). Settlement releases the reserve and charges at most that much, or it is an overshoot, which pauses admission and has its own alert; so the accepted admission carries the peak, and an idle API has nothing to report.
- The 50% and 80% alerts read those events. The 100% alert already read the API's `GLOBAL_BUDGET` refusal.
- "Monitor missing" goes with the monitor: it only checked that the monitor ran.
- "Uncertain reservations" is dropped. A damaged ledger that affects admission fails each request with `ADMISSION_UNAVAILABLE`, and a listed reservation without a record makes each admission's settlement attempt log `expire_failed`; the ledger-failure alert reports both. A record left `uncertain` before 2026-12-03 has no alert: a one-time `protection-admin.js status` in each environment shows whether any remain.
- `api/scripts/provision-protection-monitoring.js` no longer creates the job, the scheduler, their service accounts or the image, and deletes them where an earlier run created them, with the dropped alerts and the log-based metrics only the monitor fed. `status --monitor` and the monitor image files are removed.

## Consequences

- No alert can fire while no request arrives. That is the point: without requests, spend cannot change.
- Pricing expiry (`PRICING_VERIFIED_AT`, 30 days) still has no alert; the monitor never had one either ([monitoring todo](../todo/antsy-aphid/monitoring.md)).
- The staging monitor's Cloud Scheduler job was paused on 2026-12-08; the job and its identities are deleted the next time staging monitoring is provisioned.
