---
kind: record
status: current
summary: Make api/deploy.sh skip the API Gateway config create and gateway update when the generated spec is unchanged, cutting a release from about 14 to about 5 minutes per environment.
verified: 2026-11-27
---

# Skip the gateway rollout when its spec is unchanged

Part of the [backlog](../backlog.md).

- **What:** In `api/deploy.sh`, hash the generated `gateway.yaml` (from `node scripts/deployment-config.js gateway`), label each new config with the hash (`--labels=spec-sha256=…` on `gcloud api-gateway api-configs create`), and skip both `api-configs create` and `gateways update` when the config the gateway currently serves carries the same label. A changed spec, a missing label (configs created before this change) or no gateway yet still creates and rolls out a config. Staging and production keep the same behavior so a staging release still rehearses the production one, including the skip.
- **Why:** Owner request, 2026-11-27. Every `deploy.sh` run creates a new config and rolls the gateway to it, and both commands wait for Google to finish: on the 2026-11-27 staging release of 7a1c6af the config create took 2 min 43 s and the gateway update 5 min 17 s, about 8.8 of the 13.7 minutes between pause and verification; on the same day's production release they took 2 min 43 s and 5 min 6 s of 13.7 minutes (`gcloud api-gateway operations list`; times in `api/tmp/releases/7a1c6af31a10da48fd12a3d2df0fd329fe3299d9.json`). The Cloud Build image took 48 s. The generated spec is `api/config/api-gateway.yaml` with only the Cloud Run service URL, which is stable across revisions, and the Firebase project ID substituted, so it changes only when that template changes; it did not change between the 2026-11-26 and 2026-11-27 staging deploys. Not blocking for Antsy Aphid: it only shortens releases. Skipping keeps `scripts/verify-deployment.js` passing (its check is that the gateway serves the newest config, and no newer one is created) and keeps `scripts/release.js` rollback commands valid (the replaced config is then the current one).
- **Done when:** A `scripts/release.js` run whose gateway spec is unchanged skips both gateway commands and passes verification, a run with a changed spec still rolls out a new config, and [API deployment](../../api/deployment.md) describes when a deploy creates a gateway config.
