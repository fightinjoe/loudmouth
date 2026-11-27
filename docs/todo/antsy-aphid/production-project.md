---
kind: record
status: current
summary: Provision daw-loudmouth-production for the protected API, release to it, then shut down fightinjoe-loudmouth.
verified: 2026-11-27
---

# Move production to a new project

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** Set up `daw-loudmouth-production`, in the LLC's `double-aw` organization, with the [setup sequence](../../api/environment-setup.md#setup-sequence) (`api/scripts/provision-environment.js`, Firestore in `us-central1`, its own OpenRouter key), including the one-time gateway step. Its web moves to that project's Firebase Hosting site, `https://daw-loudmouth-production.web.app`, published by the release script. The protected release then deploys the API and publishes the web; after acceptance, delete the Vercel project and shut down `fightinjoe-loudmouth` so its unauthenticated gateway and service stop serving. The app has no users, so the address change loses no one's library (owner, 2026-11-26). Move the generation and cost report defaults and [Production](../../api/deployment.md#production) to the new project.
- **Why:** Owner decisions, 2026-11-21 and 2026-11-26 ([decisions](../../decisions.md)): project IDs cannot be renamed, Loudmouth's projects belong to the LLC's organization and billing account, and production must be set up from scratch for the protected API anyway. A new project leaves no legacy `translation-api-sa` grants, gateway configs or revisions to retire, shutting the old project closes its unauthenticated path for good, and it ends billing to the personal account ([Production](../../api/deployment.md#production)).
- **Notes:** Logs and cost history from before the move were not exported: deletion of `fightinjoe-loudmouth` was requested on 2026-11-27, and Google keeps a deleted project restorable for 30 days. Vertex AI quotas in the new project were not recorded as checked against expected load.
- **Done when:** `daw-loudmouth-production` serves the protected API and the production web, `fightinjoe-loudmouth` is shut down, and [API deployment](../../api/deployment.md#production) names the new project and gateway.
- **State (2026-11-27):** Done. `daw-loudmouth-production` serves the protected API and the production web from its first release, `7a1c6af` ([release record](../../evals/results/2026-11-27-protected-release.md)), and [API deployment](../../api/deployment.md#production) names the new project and gateway. The owner deleted the Vercel project and shut down `fightinjoe-loudmouth` after the release; the project shows `DELETE_REQUESTED`, and by 20:39 UTC its gateway answered every request with 503.
