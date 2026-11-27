---
kind: record
status: current
summary: "First scripted release, 2026-11-27: commit 7a1c6af with the API protection baseline deployed, verified, published and accepted in daw-loudmouth-staging and then daw-loudmouth-production; admission resumed in both, then production's paused again the same day."
verified: 2026-11-27
---

# Protected release to staging and production

Commit `7a1c6af` ("Add staging and production environments with a scripted release") was released with `api/scripts/release.js`, first to `daw-loudmouth-staging` and then to `daw-loudmouth-production`. It is the first release from `main` to either LLC project and the first production release of the [API protection](../../api-design.md#api-protection) baseline: every generation route requires a Firebase identity and App Check token. Production state is owned by [API deployment](../../api/deployment.md#production), the procedure by [releasing](../../api/deployment.md#releasing). Timestamps are UTC, from `release.js status` (`api/tmp/releases/7a1c6af31a10da48fd12a3d2df0fd329fe3299d9.json`).

## Deployments

| Item | Staging | Production |
|---|---|---|
| Project | `daw-loudmouth-staging` | `daw-loudmouth-production` |
| Previous (rollback) | revision `translation-api-00003-4gv`, gateway config `translation-api-config-20261126-211213`, API and web from an uncommitted tree (`73f7689…-dirty`) | revision `translation-api-00001-qzv`, gateway config `translation-api-config-20261127-141312` from the one-time gateway deployment (`806dd7a`); no web published |
| Deployed | revision `translation-api-00004-5hd` (100% traffic), gateway config `translation-api-config-20261127-165900` | revision `translation-api-00002-xfc` (100% traffic), gateway config `translation-api-config-20261127-194632` |
| Gateway | `https://translation-api-gateway-2i140hr4.uc.gateway.dev` | `https://translation-api-gateway-7iogzca6.uc.gateway.dev` |
| Web | `https://daw-loudmouth-staging.web.app` | `https://daw-loudmouth-production.web.app` |
| Started | 16:58:19 | 19:45:22 |
| Admission paused | 16:58:59 | 19:46:32 |
| Verified | 17:12:40 | 20:00:16 |
| Admission resumed | 17:12:42 | 20:00:18 |
| Web published, serving `7a1c6af` | 17:12:50 | 20:00:37 |
| Accepted | 19:44:50 | 20:21:20 |

An earlier production run stopped at preflight at 19:40:59 because staging acceptance was not yet recorded; it changed nothing. After acceptance the owner paused production admission again at 20:52:17, keeping production generation paused until protected web and native clients pass together ([Production](../../api/deployment.md#production)); staging stays on for testing.

Admission was paused for about 13.7 minutes in each environment. Most of it was the gateway (`gcloud api-gateway operations list`): creating the config took 2 min 43 s in both, and rolling the gateway to it 5 min 17 s in staging and 5 min 6 s in production. The staging Cloud Build image took 48 s. The generated gateway spec had not changed since the previous staging deployment; skipping the rollout in that case is the [gateway rollout todo](../../todo/backlog/gateway-skip-unchanged.md).

## Verification

`verify-deployment.js --commit 7a1c6af…` passed in both environments during the release, and the production gate re-ran it against staging before production was touched. A re-run against production after the release passed all 23 checks:

- the project is labeled `environment=production`, the runtime's `PROTECTION_ENV` is `production` and the revision was deployed from `7a1c6af`;
- `translation-api-00002-xfc` is ready and serves all traffic, and the gateway serves the newest config;
- the admission ledger is readable and enabled;
- on `/context`, `/phrasebook`, `/phrasebook-title`, `/phrase-breakdown` and `/phrasebook-image`, a preflight from `https://daw-loudmouth-production.web.app` returns 204 allowing that origin, a preflight from an unapproved origin returns 403 and a POST without a session returns 401;
- a POST to the Cloud Run URL with a forged gateway identity returns 403.

## Acceptance

| Environment | Acceptance notes as recorded | Paid spend settled on 2026-11-27 |
|---|---|---|
| Staging | "Created phrasebook (context, phrasebook, title, image) and opened a phrase breakdown on staging; all routes OK" | $0.0444 |
| Production | "Created phrasebook (context, phrasebook, title, image) and opened a phrase breakdown on production; all routes OK" (first recorded at 20:04:41 with the staging note's text, re-recorded at 20:21:20) | $0.0499 |

Spend is the admission ledger's settled daily total from `protection-admin.js status` after acceptance; no reservation was active, uncertain or stale and no overshoot was flagged in either project. **Result: passed.**

## Not covered

- The old production, `fightinjoe-loudmouth`, was not changed by the release. After it, the old gateway answered a `/context` preflight with 204. The owner then deleted its Vercel web (`https://loudmouth-gilt.vercel.app` returned 404) and shut down the project (`DELETE_REQUESTED`) the same day. Right after the shutdown request its gateway still answered a preflight with 204 and an empty unauthenticated POST with 400; by 20:39 UTC both returned 503.
- No re-audit of hostnames, revisions and IAM grants, no monitoring resource, no iOS registration or native client, and no protected-staging observation window ([API protection](../../todo/antsy-aphid/api-protection.md#pre-release-evidence)).
- Rejection of wrong-project, wrong-app and expired tokens was not exercised; only a missing session was.
