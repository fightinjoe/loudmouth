const { test } = require('node:test');
const assert = require('node:assert/strict');
const { configuration, checkProjectEnvironment, webConfiguration } = require('../../scripts/deployment-config');
const { httpChecks, stateChecks, ROUTES } = require('../../scripts/verify-deployment');
const { productionGate, acceptanceProblems, autoAcceptance, SMOKE_PHASES } = require('../../scripts/release');

const GATEWAY = 'https://translation-api-gateway-test.uc.gateway.dev';
const CLOUD_RUN = 'https://translation-api-test.a.run.app';
const ORIGIN = 'https://staging.example.test';

test('a deployment configuration only applies to a project labeled with its environment', () => {
  assert.doesNotThrow(() => checkProjectEnvironment({ projectId: 'app-staging', labels: { environment: 'staging' } }, 'staging'));
  assert.throws(() => checkProjectEnvironment({ projectId: 'app-prod', labels: { environment: 'production' } }, 'staging'), /environment=production, not staging/);
  assert.throws(() => checkProjectEnvironment({ projectId: 'app-staging', labels: { environment: 'staging' } }, 'production'), /not production/);
  assert.throws(() => checkProjectEnvironment({ projectId: 'app-unlabeled' }, 'staging'), /environment=\(none\)/);
});

// A simulated environment: the router's CORS policy behind a JWT gateway and a private service.
function environment({ anonymousStatus = 401, wildcardOrigin = false, directStatus = 403, unreachable = false } = {}) {
  return async (url, init) => {
    if (unreachable) throw new TypeError('fetch failed');
    if (url.startsWith(CLOUD_RUN)) return new Response(null, { status: directStatus });
    if (init.method === 'OPTIONS') {
      const approved = wildcardOrigin || init.headers.Origin === ORIGIN;
      return new Response(null, { status: approved ? 204 : 403, headers: approved ? { 'Access-Control-Allow-Origin': wildcardOrigin ? '*' : init.headers.Origin } : {} });
    }
    return new Response(null, { status: anonymousStatus });
  };
}
const run = options => httpChecks({ gatewayUrl: GATEWAY, cloudRunUrl: CLOUD_RUN, origins: [ORIGIN], fetch: environment(options) });
const failures = results => results.filter(result => !result.ok).map(result => result.name);

test('a protected deployment passes every anonymous HTTP check on every route', async () => {
  const results = await run();
  assert.deepEqual(failures(results), []);
  for (const route of ROUTES) assert.ok(results.some(result => result.name === `POST ${route} without a session is refused by the gateway`));
});

test('a gateway that serves anonymous generation fails on every route', async () => {
  const failed = failures(await run({ anonymousStatus: 200 }));
  assert.deepEqual(failed, ROUTES.map(route => `POST ${route} without a session is refused by the gateway`));
});

test('an origin policy that approves any origin fails', async () => {
  const failed = failures(await run({ wildcardOrigin: true }));
  assert.ok(failed.includes('OPTIONS /phrasebook from https://staging.example.test is approved'));
  assert.ok(failed.includes('OPTIONS /phrasebook from an unapproved origin is refused'));
});

test('a Cloud Run service reachable without invoker IAM fails', async () => {
  assert.deepEqual(failures(await run({ directStatus: 200 })), [
    'POST to the Cloud Run URL with a forged gateway identity is refused',
    'OPTIONS to the Cloud Run URL without invoker IAM is refused',
  ]);
  const publicApp = async (url, init) => {
    if (url.startsWith(CLOUD_RUN)) {
      return init.method === 'OPTIONS'
        ? new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': ORIGIN } })
        : new Response(JSON.stringify({ code: 'AUTH_REQUIRED' }), { status: 401, headers: { 'Access-Control-Allow-Origin': ORIGIN } });
    }
    return environment()(url, init);
  };
  assert.deepEqual(failures(await httpChecks({ gatewayUrl: GATEWAY, cloudRunUrl: CLOUD_RUN, origins: [ORIGIN], fetch: publicApp })), [
    'POST to the Cloud Run URL with a forged gateway identity is refused',
    'OPTIONS to the Cloud Run URL without invoker IAM is refused',
  ]);
});

test('an unreachable environment fails its checks instead of throwing', async () => {
  const results = await run({ unreachable: true });
  assert.ok(results.every(result => !result.ok));
  assert.match(results[0].detail, /request failed/);
});

const HEAD = 'a'.repeat(40);
const healthy = { revision: 'translation-api-00002-abc', latestCreatedRevision: 'translation-api-00002-abc', traffic: [{ revision: 'translation-api-00002-abc', percent: 100 }],
  runtimeEnvironment: 'staging', commit: HEAD, gatewayUrl: GATEWAY, gatewayConfig: 'translation-api-config-2', newestConfig: 'translation-api-config-2' };
const stateFailures = (state, commit = HEAD) => failures(stateChecks(state, { protectionEnv: 'staging', commit }));

test('a deployment of the released commit passes the state checks', () => {
  assert.deepEqual(stateFailures(healthy), []);
});

test('a revision built from another or a dirty commit fails the commit check', () => {
  assert.deepEqual(stateFailures({ ...healthy, commit: 'b'.repeat(40) }), [`Revision was deployed from ${HEAD.slice(0, 12)}`]);
  assert.deepEqual(stateFailures({ ...healthy, commit: `${HEAD}-dirty` }), [`Revision was deployed from ${HEAD.slice(0, 12)}`]);
});

test('split traffic, a failed newest revision or a stale gateway config fails', () => {
  assert.deepEqual(stateFailures({ ...healthy, traffic: [{ revision: 'translation-api-00001-old', percent: 50 }, { revision: healthy.revision, percent: 50 }] }), ['Newest revision is ready and serves all traffic']);
  assert.deepEqual(stateFailures({ ...healthy, latestCreatedRevision: 'translation-api-00003-bad' }), ['Newest revision is ready and serves all traffic']);
  assert.deepEqual(stateFailures({ ...healthy, gatewayConfig: 'translation-api-config-1' }), ['Gateway serves the newest config']);
});

test('a production project running the staging configuration fails', () => {
  assert.deepEqual(failures(stateChecks({ ...healthy, runtimeEnvironment: 'staging' }, { protectionEnv: 'production', commit: HEAD })), ['Runtime PROTECTION_ENV is production']);
});

const staged = { verifiedAt: '2026-11-20T10:00:00Z', webLiveAt: '2026-11-20T10:05:00Z', acceptedAt: '2026-11-20T10:20:00Z' };

test('production is released only after staging verified, served and accepted the same commit', () => {
  assert.deepEqual(productionGate({ environments: { staging: staged } }, { head: HEAD, stagingWebCommit: HEAD }), []);
  assert.match(productionGate({ environments: {} }, { head: HEAD, stagingWebCommit: HEAD }).join(), /not been deployed and verified/);
  assert.match(productionGate({ environments: { staging: { ...staged, acceptedAt: undefined } } }, { head: HEAD, stagingWebCommit: HEAD }).join(), /acceptance is not recorded/);
  assert.match(productionGate({ environments: { staging: { ...staged, webLiveAt: undefined } } }, { head: HEAD, stagingWebCommit: HEAD }).join(), /web has not been confirmed live/);
  assert.match(productionGate({ environments: { staging: staged } }, { head: HEAD, stagingWebCommit: 'b'.repeat(40) }).join(), /staging web serves bbbbbbbbbbbb/);
  assert.match(productionGate({ environments: { staging: staged } }, { head: HEAD, stagingWebCommit: null }).join(), /staging web serves no known commit/);
});

test('acceptance can be recorded only for a verified deployment whose web is live', () => {
  assert.deepEqual(acceptanceProblems({ environments: { staging: staged } }, 'staging'), []);
  assert.match(acceptanceProblems({ environments: {} }, 'staging').join(), /not been deployed/);
  assert.match(acceptanceProblems({ environments: { staging: { verifiedAt: staged.verifiedAt } } }, 'staging').join(), /web has not been confirmed live/);
});

test('auto-accept records staging only after the smoke test passes, and production after its own checks', () => {
  const live = { verifiedAt: staged.verifiedAt, webLiveAt: staged.webLiveAt };
  const at = '2026-12-11T10:00:00.000Z';
  assert.deepEqual(SMOKE_PHASES, ['preflight', 'routes']);
  const accepted = autoAcceptance({ environments: { staging: live } }, 'staging', { smokeStatus: 0, at });
  assert.deepEqual(accepted.problems, []);
  assert.equal(accepted.acceptedAt, at);
  assert.equal(accepted.autoAccepted, true);
  assert.match(accepted.acceptance, /^Auto-accepted \(Antsy Aphid alpha, no browser check\): staging-acceptance\.js run --phase preflight,routes passed/);
  // The recorded acceptance opens the production gate like a manual one.
  assert.deepEqual(productionGate({ environments: { staging: { ...live, acceptedAt: accepted.acceptedAt } } }, { head: HEAD, stagingWebCommit: HEAD }), []);
  assert.match(autoAcceptance({ environments: { staging: live } }, 'staging', { smokeStatus: 1 }).problems.join(), /smoke test .* failed with exit status 1/);
  assert.match(autoAcceptance({ environments: { staging: live } }, 'staging').problems.join(), /smoke test .* did not run/);
  assert.match(autoAcceptance({ environments: { staging: { verifiedAt: live.verifiedAt } } }, 'staging', { smokeStatus: 0 }).problems.join(), /web has not been confirmed live/);
  const production = autoAcceptance({ environments: { production: live } }, 'production', { at });
  assert.deepEqual(production.problems, []);
  assert.match(production.acceptance, /verify-deployment\.js passed and the web serves this commit/);
  assert.match(autoAcceptance({ environments: {} }, 'production').problems.join(), /not been deployed/);
});

test('the web build inputs must belong to the environment being released', () => {
  const env = {
    GCP_PROJECT_ID: 'app-staging', FIREBASE_PROJECT_ID: 'app-staging', PROTECTION_ENV: 'staging', APP_CHECK_APP_IDS: '1:1:web:abc',
    CORS_ALLOWED_ORIGINS: 'https://app-staging.web.app', FIRESTORE_LOCATION: 'us-central1', SECURITY_REVIEW_APPROVED: 'true',
    PRICING_VERIFIED_AT: new Date(Date.now() - 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    WEB_URL: 'https://app-staging.web.app', VITE_FIREBASE_API_KEY: 'key', VITE_FIREBASE_AUTH_DOMAIN: 'app-staging.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'app-staging', VITE_FIREBASE_APP_ID: '1:1:web:abc', VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: 'site',
  };
  assert.doesNotThrow(() => webConfiguration(env));
  assert.throws(() => webConfiguration({ ...env, VITE_FIREBASE_PROJECT_ID: 'app-production' }), /this environment's project/);
  assert.throws(() => webConfiguration({ ...env, VITE_FIREBASE_APP_ID: '1:2:web:other' }), /one of APP_CHECK_APP_IDS/);
  assert.throws(() => webConfiguration({ ...env, WEB_URL: 'https://elsewhere.web.app' }), /one of CORS_ALLOWED_ORIGINS/);
  assert.throws(() => webConfiguration({ ...env, VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: '' }), /VITE_RECAPTCHA_ENTERPRISE_SITE_KEY/);
});

test('deployments call Gemini on Vertex; Gemini through OpenRouter stays local', () => {
  const env = {
    GCP_PROJECT_ID: 'app-staging', FIREBASE_PROJECT_ID: 'app-staging', PROTECTION_ENV: 'staging', APP_CHECK_APP_IDS: '1:1:web:abc',
    CORS_ALLOWED_ORIGINS: 'https://app-staging.web.app', FIRESTORE_LOCATION: 'us-central1', SECURITY_REVIEW_APPROVED: 'true',
    PRICING_VERIFIED_AT: new Date(Date.now() - 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
  const runtime = configuration(env);
  assert.equal(runtime.LLM_BACKEND_DEFAULT, 'gemini-3.5-flash-lite');
  assert.equal(runtime.PHRASEBOOK_GENERATION_BACKEND, 'deepseek-v4.1-flash');
  assert.throws(() => configuration({ ...env, LLM_BACKEND_DEFAULT: 'openrouter-gemini-3.5-flash-lite' }), /Unsupported LLM_BACKEND_DEFAULT/);
  assert.throws(() => configuration({ ...env, PHRASEBOOK_GENERATION_BACKEND: 'openrouter-gemini-3.5-flash-lite' }), /Unsupported PHRASEBOOK_GENERATION_BACKEND/);
});