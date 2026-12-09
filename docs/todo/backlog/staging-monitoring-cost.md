---
kind: record
status: current
summary: On or after 2026-12-09, measure what the staging monitoring costs per service and compare it with the estimate.
verified: 2026-12-08
---

# Check the staging monitoring cost

Part of the [backlog](../backlog.md).

- **What:** On or after 2026-12-09, open Google Cloud Billing reports for `daw-loudmouth-staging`, grouped by service, for 2026-12-02 to the check date. Record the cost of the monitor's Cloud Run Job runs, Cloud Scheduler, Cloud Logging (the `api-protection` bucket), Artifact Registry and Cloud Build, and the project total. If the monitor costs more than about $5 a month, propose a cheaper schedule or runtime to the owner.
- **Why:** Owner request, 2026-12-02. Staging monitoring was provisioned on 2026-12-02 ([API deployment](../../api/deployment.md#staging)): `api/scripts/provision-protection-monitoring.js` runs the Cloud Run Job `translation-api-monitor` every minute, about 43,000 runs a month, and each run waits about one minute for a new container before it starts. Its cost was estimated at a few dollars a month and not measured. The project's invoice alert is $20 a month ([monitoring](../../api/environment-setup.md#monitoring-alerts-and-invoice-budget)).
- **Done when:** The measured cost per service for the first week is recorded in a row of the [results ledger](../../evals/results.md), and the owner has decided whether the monitor schedule stays as it is. Production monitoring uses the same decision.
- **Result (2026-12-08):** measured a day early at the owner's request ([result](../../evals/results/2026-12-08-staging-monitoring-cost.md)): the monitor cost about $1.55 a day, not a few dollars a month, because Cloud Run bills each job run at least one minute. The owner retired the monitor instead of changing its schedule ([decision](../../decisions/2026-12-08-retire-minute-monitor.md)); production never gets one.
