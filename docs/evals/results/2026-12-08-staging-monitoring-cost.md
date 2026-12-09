---
kind: record
status: current
summary: "Staging cost by service, 2026-12-02 to 2026-12-08: the minute monitor job cost about $1.55 a day because Cloud Run bills every job run at least one minute; Vertex AI spend came from local evaluations, not users."
verified: 2026-12-08
---

# Staging monitoring cost, first week

Measured on 2026-12-08 for the [staging monitoring cost](../../todo/backlog/staging-monitoring-cost.md) todo, after the owner asked why `daw-loudmouth-staging` cost about $20 with only the owner using it. Sources: the owner's Cloud Billing report for the project (usage cost by product, 2026-12-01 onward), and Cloud Monitoring metrics read with the operator's `gcloud` login: `run.googleapis.com/container/billable_instance_time`, `run.googleapis.com/job/completed_task_attempt_count` and `aiplatform.googleapis.com/publisher/online_serving/token_count`. Prices are the [Cloud Run](https://cloud.google.com/run/pricing) list prices and `api/src/pricing.js` on that day.

## Billing report

| Product | Usage cost |
|---|---|
| Agent Platform Model Garden (Vertex AI) | $10.18 |
| Cloud Run | $9.74 |
| Apigee API Platform (API Gateway) | $0.00 |

## Cloud Run: the minute monitor job

- `translation-api-monitor` (1 vCPU, 512 MiB) ran about 1,420 times a day from 2026-12-02, 8,760 runs to 2026-12-08. Metrics show about 5 s of container time per run (47,100 s in total).
- Cloud Run bills a job's instance for its whole lifetime with a minimum of one minute. At 60 s a run: about 526,000 vCPU-seconds at $0.000018 ($9.46) and 263,000 GiB-seconds at $0.000002 ($0.53), about $10 gross, which matches the report.
- The free tier (240,000 vCPU-seconds a month per billing account) covered about the first three days, so the chart shows Cloud Run cost from 2026-12-05, at about $1.55 a day: about $45 a month for one environment, before any free tier.
- The API service itself billed about 272 s in the whole period (184 s on 2026-12-03, the scripted acceptance run), under one cent.
- The 2026-12-02 estimate ("a few dollars a month") assumed billing by container time and missed the one-minute minimum.

## Vertex AI: local evaluations

| Day (UTC) | Calls | Tokens in / out | Cost at `api/src/pricing.js` |
|---|---|---|---|
| 2026-12-03 | 1,258 Gemini 3.5 Flash Lite, 303 Gemini 3.8 Flash | 4.0 M / 1.75 M | $6.73 |
| 2026-12-05 | 78 Flash Lite, 38 Gemini 3.8 Flash | 0.23 M / 0.13 M | $0.49 |
| 2026-11-27, 12-02, 12-04 | 40 Flash Lite | small | $0.12 |

The 2026-12-03 calls are the [native phrasebook comparison](2026-12-03-native-phrasebook-comparison.md) and the 2026-12-05 calls the [breakdown model comparison](2026-12-05-breakdown-model-comparison.md), run locally against the staging project's Vertex AI. They pass no admission ledger, so staging's spend ceilings do not count them. The metrics account for about $7.35 of the $10.18; the remaining $2.85 was not explained (possibly Gemini 3.8 Flash thinking tokens that the metric omits, or a wider report range). Production had 32 s of Cloud Run time and about 27,000 tokens, all on 2026-11-27.

## Outcome

The owner paused the monitor's Cloud Scheduler job on 2026-12-08 and [retired the minute monitor](../../decisions/2026-12-08-retire-minute-monitor.md): the API now logs budget use on each admission.
