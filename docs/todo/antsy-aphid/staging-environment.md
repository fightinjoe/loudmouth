---
kind: record
status: current
summary: Stand up a hosted staging API, gateway and web so releases are verified before production is updated.
verified: 2026-11-27
---

# Hosted staging environment

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** Create a hosted staging environment: a separate nonproduction Google Cloud and Firebase project with its own Cloud Run service, API Gateway and admission ledger (deployable with `api/deploy.sh` and `PROTECTION_ENV=staging`), a staging web build given that project's six [online generation inputs](../../web/development.md#online-generation-configuration), and a release procedure that deploys and checks staging before production is touched.
- **Why:** Owner request, 2026-11-13, during the v4 release. Production has one Cloud Run service (`translation-api`) behind one gateway. The production web deploys from the `prod` branch through Vercel's Git integration. The v4 release could be verified only locally before replacing the live API, and the v3 web and v4 API are incompatible, so production was exposed until both were live. The [API protection](api-protection.md) todo also needs a staging deployment for its acceptance, observation, and load and abuse tests, in a project separate from production so that debug tokens and experimental allowances cannot unlock production.
- **Done when:** Staging API, gateway and web are deployed from the repository with documented commands, isolated from production data and spend limits, and [API deployment](../../api/deployment.md) and [web development](../../web/development.md#deployment) describe deploying and verifying staging before production.
- **State (2026-11-27):** The repository side is done: per-environment operator files run through `api/scripts/deploy-env.sh` (with a separate gcloud login per account), the project `environment` label guard, `api/scripts/provision-environment.js`, `api/scripts/verify-deployment.js`, the release script `api/scripts/release.js` with its staging-before-production gate and Firebase Hosting publish, the [release skill](../../skills/ajw_release.md), and the [staging state](../../api/deployment.md#staging) and [releasing](../../api/deployment.md#releasing) sections. Staging is `daw-loudmouth-staging` in the LLC's organization ([decisions](../../decisions.md)). The first release from `main`, `7a1c6af` on 2026-11-27, was deployed, verified, published and accepted in staging before production, and admission is resumed ([release record](../../evals/results/2026-11-27-protected-release.md)). Remaining: monitoring with a low invoice alert. The `DEFAULT_CONTROL` limits stay.
