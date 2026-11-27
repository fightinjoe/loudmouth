---
kind: record
status: current
summary: Provision daw-loudmouth-production for the protected API, release to it, then shut down fightinjoe-loudmouth.
verified: 2026-11-27
---

# Move production to a new project

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** Set up `daw-loudmouth-production`, in the LLC's `double-aw` organization, with the [setup sequence](../../api/environment-setup.md#setup-sequence) (`api/scripts/provision-environment.js`, Firestore in `us-central1`, its own OpenRouter key), including the one-time gateway step. Its web moves to that project's Firebase Hosting site, `https://daw-loudmouth-production.web.app`, published by the release script. The protected release then deploys the API and publishes the web; after acceptance, delete the Vercel project and shut down `fightinjoe-loudmouth` so its unauthenticated gateway and service stop serving. The app has no users, so the address change loses no one's library (owner, 2026-11-26). Move the generation and cost report defaults and [Production](../../api/deployment.md#production) to the new project. State on 2026-11-27: setup steps 1 to 9 done, the gateway deployed and verified with admission paused; the first release waits on the staging release ([Production](../../api/deployment.md#production)).
- **Why:** Owner decisions, 2026-11-21 and 2026-11-26 ([decisions](../../decisions.md)): project IDs cannot be renamed, Loudmouth's projects belong to the LLC's organization and billing account, and production must be set up from scratch for the protected API anyway. A new project leaves no legacy `translation-api-sa` grants, gateway configs or revisions to retire, shutting the old project closes its unauthenticated path for good, and it ends billing to the personal account ([Production](../../api/deployment.md#production)).
- **Open questions:** Logs and cost history before the move stay in `fightinjoe-loudmouth` until it is deleted; decide whether to export them first. Vertex AI quotas start at defaults in a new project; check them against expected load before the release.
- **Done when:** `daw-loudmouth-production` serves the protected API and the production web, `fightinjoe-loudmouth` is shut down, and [API deployment](../../api/deployment.md#production) names the new project and gateway.
