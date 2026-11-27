---
kind: guide
status: current
summary: "One-time setup of a staging or production environment: the setup sequence, inventory and prerequisites, the private runtime and JWT gateway, and monitoring, alerts and invoice budget."
sources: [api/deploy.sh, api/.env.deploy.example, api/config/api-gateway.yaml, api/config/monitor-cloudbuild.yaml, api/scripts/deploy-env.sh, api/scripts/deployment-config.js, api/scripts/inventory-protection.js, api/scripts/protection-admin.js, api/scripts/provision-environment.js, api/scripts/provision-protection-monitoring.js, api/scripts/release.js]
verified: 2026-11-27
---

# Environment setup

How to provision one environment, staging or production, so that [releases](deployment.md#releasing) can run. Do it once per Google Cloud project. Recurring work, environment state and admission control are on [API deployment](deployment.md). Run every operator command through `api/scripts/deploy-env.sh <environment>` with that environment's settings file ([operator settings](deployment.md#operator-settings)).

## Setup sequence

The whole path for one environment, in order. Start by copying `api/.env.deploy.example` to `api/.env.<environment>` and filling in `PROTECTION_ENV`, `CLOUDSDK_CONFIG`, `GCP_PROJECT_ID`, `GCP_LOCATION`, `FIRESTORE_LOCATION`, `WEB_URL`, `CORS_ALLOWED_ORIGINS` and `BILLING_ACCOUNT_ID`, then log the operator in to that gcloud configuration with the two commands in the template; the login warns that no quota project is set, which is expected, because `deploy-env.sh` supplies the environment's project. A project in an organization is created in the console, under the organization, and labeled there or with `gcloud alpha projects update PROJECT --update-labels=environment=<environment>` (the GA command cannot set labels); the script creates only projects without a parent. "Manual" steps have no script: do them in the named console. The sections after this table own the detail of each step.

| # | Step | Where | How |
|---|---|---|---|
| 1 | Create the project labeled with its environment and link billing; enable Firebase and register the web app; create the default Hosting site; create the Standard `(default)` Firestore database in `FIRESTORE_LOCATION`; create a score-based reCAPTCHA Enterprise key limited to `WEB_URL`'s host and make it the web app's App Check provider; create empty provider-secret containers | Operator shell, from `api/` | `scripts/deploy-env.sh <environment> node scripts/provision-environment.js`. It skips what exists, refuses an existing project that is not labeled for this environment, and prints `APP_CHECK_APP_IDS` and the five Firebase web inputs for the environment file. The Firestore region cannot be changed later |
| 2 | Inventory the project's services, hostnames and IAM | Operator shell | `node api/scripts/inventory-protection.js` ([inventory](#inventory-and-prerequisites)) |
| 3 | Turn on anonymous sign-in (standard Firebase Auth, no Identity Platform upgrade) | Firebase console, Authentication | Manual |
| 4 | Register the iOS app with strict App Attest, when the iOS client is ready | Firebase console (iOS app, App Check), Apple developer account (App Attest capability, bundles) | Manual; add its app ID to `APP_CHECK_APP_IDS`; the bundle setup is in [iOS development](../ios/development.md#bundle-identifiers-and-signing) |
| 5 | Confirm App Check's web registration and keep the default token TTL | Firebase console, App Check | Manual check of what step 1 configured |
| 6 | Add an enabled version of each provider secret the selected backends need | Operator shell | Manual: `read -rs` the key, then `gcloud secrets versions add` ([which secrets](#private-runtime-and-jwt-gateway)) |
| 7 | Audit who can invoke the service at service, project, folder and organization level; verify prices | Google Cloud console IAM; provider price pages | Manual; record the results as `SECURITY_REVIEW_APPROVED=true` and `PRICING_VERIFIED_AT` |
| 8 | Create the admission control document, paused | Operator shell | `node api/scripts/protection-admin.js init` ([control](deployment.md#control-and-recovery)) |
| 9 | Create the runtime and gateway once, so the web build has a gateway URL; admission stays paused. Skip when the gateway already exists: its hostname does not change across deployments | Operator shell, from `api/` | `scripts/deploy-env.sh <environment> ./deploy.sh` ([runtime and gateway](#private-runtime-and-jwt-gateway)); it prints the gateway hostname. In a new project the first run can fail at the build with a permission error naming `translation-api-build`, because the identity and its role were created seconds earlier; rerun after a few minutes |
| 10 | Put the five Firebase web inputs from step 1 in the environment file (the release script supplies `VITE_API_URL` from the gateway), and build the iOS client against this environment | Environment file; Xcode build settings | `scripts/deploy-env.sh <environment> node scripts/deployment-config.js web` checks the web inputs ([web](../web/development.md#deployment), [iOS](../ios/development.md#build-configurations-and-inputs)) |
| 11 | Provision monitoring: an existing Artifact Registry repository for the monitor image, a confirmed email notification channel, the billing account for the invoice alert | Google Cloud console, then operator shell | Console setup is manual; then `node scripts/provision-protection-monitoring.js` ([monitoring](#monitoring-alerts-and-invoice-budget)) |
| 12 | First release: deploy, verify, resume admission and publish the web | Operator shell, from `api/` | `scripts/release.js staging` or `production` ([releasing](deployment.md#releasing)) |
| 13 | Retire whatever served this environment before: unauthenticated gateways, configs, revisions and hostnames, and the earlier `translation-api-sa` identity's grants. For production that is shutting down `fightinjoe-loudmouth` after the protected release ([move production](../todo/antsy-aphid/production-project.md)) | Google Cloud console | Manual; no script does this. A new project has nothing to retire |

Until step 12 every generation request is refused with 503, by design. Step 11 is not needed for requests to succeed, but the release gates in [API protection](../todo/antsy-aphid/api-protection.md#pre-release-evidence) require it. Step 9 deploys the protected API to a project no live web calls yet, which is true of every new project, including `daw-loudmouth-production` while production still runs in `fightinjoe-loudmouth`. Skip it where a live web already calls the gateway: the protected API would reject that web until the release publishes the new build. `PRICING_VERIFIED_AT` must be renewed within 30 days or admission stops again.

## Inventory and prerequisites

Authenticate the operator, then run `api/scripts/deploy-env.sh <environment> node api/scripts/inventory-protection.js` from the repository root, once per environment; the inventory needs `GCP_LOCATION` set explicitly in the environment file. It makes a read-only inventory of services, revisions, gateways and configs, domains, legacy functions, Firestore, enabled services, the billing link and ancestor IAM, and leaves container environment variables and secret values out of its output. Keep the output private. A failed read is a blocker, not evidence that a resource does not exist. The script exits nonzero while the console evidence it cannot read (registrations, quotas, signing, billing plan, notification delivery, owners) is outstanding.

Before any deployment:

1. Map every public gateway, default, tag, custom and legacy hostname to its active backend and config. Review service, project, folder and organization IAM, including custom roles and conditions. Remove `allUsers` and `allAuthenticatedUsers` invocation and unauthorized inherited access; a parent-level grant cannot be fixed by removing a service-level binding. Identities able to invoke the service directly can forge the gateway user-info header, so they are trusted operators.
2. Firebase-enable each project and register the exact web and iOS apps, anonymous Auth, reCAPTCHA Enterprise score-based keys and domains, and strict Apple App Attest. Keep the default App Check TTL. Standard Firebase anonymous Auth is selected: no Identity Platform upgrade and no automatic account cleanup. Debug evidence never belongs in production. Configure real app IDs and allowed origins, not wildcard examples.
3. Create and approve the Standard `(default)` Firestore database in the owner's selected region. `deploy.sh` refuses a missing database or a location that differs from `FIRESTORE_LOCATION`; it never chooses a region or creates a database.
4. Verify text prices, the output and hidden-token billing assumptions and the fixed image price. Record `PRICING_VERIFIED_AT` as a UTC ISO timestamp; it expires after 30 days. `IMAGE_RESERVE_MICROS` is a verified positive integer that already includes the 25% margin; omitting it disables image admission and never prices images at zero. The ledger ceilings are estimated model-admission ceilings, not a cloud-invoice or certified provider-dollar cap.
5. Pause or remove any deployment that exposes unauthenticated paid generation before rollout work, which today includes the live gateway ([Production](deployment.md#production)). No unauthenticated exception stays for clients that have not migrated.

## Private runtime and JWT gateway

`api/deploy.sh` is the deployment step of every [release](deployment.md#releasing); the release script runs it through `deploy-env.sh` with the ledger paused. `api/scripts/deployment-config.js` validates the environment before anything is changed, and `deploy.sh` then refuses a project whose `environment` label is not `PROTECTION_ENV`. Required: `GCP_PROJECT_ID` and a matching `FIREBASE_PROJECT_ID`, `PROTECTION_ENV` (`staging` or `production`), `APP_CHECK_APP_IDS` (comma-separated exact app IDs), `CORS_ALLOWED_ORIGINS` (comma-separated exact HTTPS origins), `FIRESTORE_LOCATION`, `PRICING_VERIFIED_AT`, and `SECURITY_REVIEW_APPROVED=true` once the audit above is done. That variable records operator approval; it is not an automated IAM proof. Optional: a verified `IMAGE_RESERVE_MICROS`, `GCP_LOCATION`, `GCP_VERTEX_LOCATION` and both backend selectors, whose deployment defaults are in the same script; set both selectors intentionally. Development mode, emulator or debug settings, local origins and stale or unverified prices fail validation.

The preflight reads the ledger with `protection-admin.js status` using operator application-default credentials: an enabled ledger or an unreadable status stops the deployment before any change, so pause first. The script then enables APIs, creates the runtime, gateway and build identities, grants only the selected provider secrets, deploys the Cloud Run function privately on the Node.js 24 base image (`--base-image=nodejs24`, matching the `engines` pin in `src/package.json` and the repository `.nvmrc`) with the deployed commit as `RELEASE_COMMIT`, building it as the build identity rather than the default compute account, which organizations that disable automatic grants leave without the permissions a source build needs. It then removes public members from the service's IAM policy, grants the gateway identity invocation, deploys the Firestore rules and `deleteAfter` TTL policies, and creates a gateway config rendered with the project's Firebase issuer, audience and JWKS. It never initializes, enables or resets the control document or any counter. The runtime always runs with `NODE_ENV=production`, in staging too, so the framework returns no development stack responses.

| Identity | Grants |
|---|---|
| `translation-api-runtime` | Project `roles/aiplatform.user` and `roles/datastore.user`; `roles/secretmanager.secretAccessor` on the selected provider secrets only |
| `translation-api-gateway` | `roles/run.invoker` on the one Cloud Run service, not project-wide |
| `translation-api-build` | Project `roles/run.builder`: reads uploaded sources, pushes the image and writes build logs |
| `translation-api-monitor` | Project `roles/datastore.viewer`; no provider secrets |
| `translation-api-scheduler` | `roles/run.invoker` on the one monitor job |
| Deployment operator | Provisioning, IAM and act-as permissions; never shared with the runtime |

Provision an enabled `openrouter-api-key` version privately beforehand when DeepSeek generation or priced images need it, and `anthropic-api-key` or `openai-api-key` when those backends are selected; all-Gemini text without image pricing needs no provider secret. The rate-limit fallback always needs the Google credentials ([model selection](operations.md#server-owned-model-selection)). The runtime uses application-default credentials; never download service-account keys. Deployment removes provider-secret grants the new runtime identity no longer needs. It does not revoke the earlier `translation-api-sa` identity's invocation, secret or project privileges, because its other consumers cannot be established from the repository: remove them separately after verifying the split identities, and audit reused monitor accounts the same way.

Secrets bind as `:latest`, and Secret Manager shows only that a version exists, not that the key is valid. The authenticated acceptance in every release confirms both providers: `/phrasebook` uses OpenRouter and `/context` uses Vertex AI. To replace a key, add a version privately with `gcloud secrets versions add`, reading the value with `read -rs` so it stays out of shell history. Then roll a revision so it reads the new version: `gcloud run services update translation-api --update-secrets=OPENROUTER_API_KEY=openrouter-api-key:latest --region=us-central1 --project=<project>`.

The service keeps gateway-compatible ingress (`--ingress=all`) with mandatory invoker IAM (`--no-allow-unauthenticated --invoker-iam-check`); do not switch it to internal-only blindly. Cloud Run allows 300 seconds and the gateway 270, above the complete phrasebook pipeline and retry budget. The gateway config protects all five POST routes and exempts only `OPTIONS`. After deployment, audit ancestor grants, old revisions and configs, alternate services and custom URLs again: `--no-allow-unauthenticated` alone does not establish isolation. Provider quotas are separate: one phrasebook request produces multiple model calls.

## Monitoring, alerts and invoice budget

`protection-admin.js status --monitor` runs every UTC minute as the Cloud Run Job `translation-api-monitor`, triggered by Cloud Scheduler with OAuth authentication. It reads the control document, the current budgets and the referenced active reservations and logs `protection_monitor` with utilization, retained liabilities and active, uncertain and stale counts. It never resets counters or releases expired leases. Its image keeps the sibling `src/` and `scripts/` directories so the CLI resolves the API's pinned dependencies.

Build the monitor image from `api/`, into an existing approved Artifact Registry repository; nothing creates a registry or infers its location:

```bash
scripts/deploy-env.sh staging bash -c 'gcloud builds submit --project="$GCP_PROJECT_ID" \
  --ignore-file=config/monitor.gcloudignore --config=config/monitor-cloudbuild.yaml \
  --substitutions="_IMAGE=$MONITOR_IMAGE_TAG" .'
```

Resolve the pushed digest and set `MONITOR_IMAGE` to that immutable `…@sha256:…` reference. `api/.dockerignore` and the upload ignore file keep local secrets, dependencies and artifacts out of the build.

Then `scripts/deploy-env.sh <environment> node scripts/provision-protection-monitoring.js`, from `api/`, needs the deployment configuration and a matching project label plus:

- `MONITOR_NOTIFICATION_CHANNEL=projects/PROJECT/notificationChannels/ID`, an email channel, and `MONITOR_CHANNEL_CONFIRMED=true` only after a test notification has been received. The channel serves operational and invoice alerts; Cloud Billing budgets do not notify Slack, SMS or PagerDuty channels directly ([notification schema](https://cloud.google.com/billing/docs/reference/budget/rest/v1/billingAccounts.budgets#NotificationsRule)).
- Named `BUDGET_OWNER`, `PRIVACY_OWNER` and `INCIDENT_OWNER`.
- `BILLING_ACCOUNT_ID` and `BILLING_ALERT_USD` (positive whole dollars) for a separate project-filtered monthly cloud-invoice alert. It is not the model ledger limit, and it notifies without enforcing a cap.
- The immutable `MONITOR_IMAGE`, and operator permissions for the job, scheduler, notification, alert, dashboard and logging resources and the billing budget.

Provisioning creates or updates the viewer-only monitor identity and the job-scoped scheduler identity, the minute schedule, a 30-day `api-protection` log bucket and sink, log-based outcome counters, minute-value distributions and a dashboard, 50% and 80% daily and monthly admission alerts, overshoot, ledger-failure and stale-reservation alerts, and a five-minute monitor-heartbeat absence alert. Log-match notifications are limited to one per five minutes per policy; the failures stay logged. Heartbeat absence needs an observed series, so confirm the first successful run and alert delivery explicitly.

Reading the numbers: the Auth and App Check rejection counters are built on sampled events and are estimates; gateway 401 request-log counters are exact only if logging completeness is established, so use platform gateway request metrics for independent totals. Dashboard distributions are sampled observations, not real-time gauges; `protection-admin.js status` gives exact transactional values. Operational logs are kept 30 days; platform audit-log retention is a separate policy. Audit existing Logging sinks and `_Default` retention, because a second destination can keep copies beyond 30 days. Firebase anonymous signup volume and reCAPTCHA assessments and cost are read in their own consoles, not derived from API request counts: one API call is not one signup or one assessment. Confirm those metrics are available on the standard Firebase plan; do not enable Identity Platform merely to obtain them.
