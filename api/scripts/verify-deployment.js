#!/usr/bin/env node
'use strict';
// Read-only checks of one deployed environment after api/deploy.sh. It sends no tokens,
// starts no generation and changes no ledger state; authenticated requests are made by a
// client holding Firebase ID and App Check tokens in SDK memory, not by this script.
//
// Usage (inside scripts/deploy-env.sh): verify-deployment.js [--commit SHA] [--json]
//        verify-deployment.js --describe   prints the live deployment state as JSON
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { configuration, checkProjectEnvironment, describeProject } = require('./deployment-config');

const ROUTES = ['/context', '/topics', '/phrasebook', '/phrasebook-title', '/phrase-breakdown', '/phrasebook-image'];
const UNAPPROVED_ORIGIN = 'https://unapproved-origin.invalid';
const FORGED_USERINFO = Buffer.from(JSON.stringify({ sub: 'verify-deployment-forged' })).toString('base64url');

async function probe(fetchImpl, url, init) {
  try {
    const response = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(30000), ...init });
    return { status: response.status, allowOrigin: response.headers.get('access-control-allow-origin') };
  } catch (error) {
    return { status: 0, error: error.message };
  }
}
const describe = result => result.error ? `request failed: ${result.error}` : `HTTP ${result.status}${result.allowOrigin ? `, Access-Control-Allow-Origin ${result.allowOrigin}` : ''}`;

// The HTTP contract every deployed environment must show to an anonymous caller.
async function httpChecks({ gatewayUrl, cloudRunUrl, origins, fetch: fetchImpl = fetch }) {
  const results = [];
  const record = (name, ok, result) => results.push({ name, ok, detail: describe(result) });
  const preflight = origin => ({ method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type,x-firebase-appcheck' } });
  for (const route of ROUTES) {
    for (const origin of origins) {
      const allowed = await probe(fetchImpl, gatewayUrl + route, preflight(origin));
      record(`OPTIONS ${route} from ${origin} is approved`, allowed.status === 204 && allowed.allowOrigin === origin, allowed);
    }
    const foreign = await probe(fetchImpl, gatewayUrl + route, preflight(UNAPPROVED_ORIGIN));
    record(`OPTIONS ${route} from an unapproved origin is refused`, foreign.status === 403 && !foreign.allowOrigin, foreign);
    const anonymous = await probe(fetchImpl, gatewayUrl + route, { method: 'POST', headers: { Origin: origins[0], 'Content-Type': 'application/json' }, body: '{}' });
    record(`POST ${route} without a session is refused by the gateway`, anonymous.status === 401, anonymous);
  }
  const direct = await probe(fetchImpl, `${cloudRunUrl}/context`, { method: 'POST', headers: { Origin: origins[0], 'Content-Type': 'application/json', 'X-Apigateway-Api-Userinfo': FORGED_USERINFO }, body: '{}' });
  record('POST to the Cloud Run URL with a forged gateway identity is refused', (direct.status === 401 || direct.status === 403) && !direct.allowOrigin, direct);
  const directOptions = await probe(fetchImpl, `${cloudRunUrl}/context`, preflight(origins[0]));
  record('OPTIONS to the Cloud Run URL without invoker IAM is refused', (directOptions.status === 401 || directOptions.status === 403) && !directOptions.allowOrigin, directOptions);
  return results;
}

function gcloud(args) {
  return JSON.parse(execFileSync('gcloud', [...args, '--format=json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
}
// Resource names may carry the project number or ID; the config ID is unambiguous.
const configId = name => name?.split('/').pop() ?? null;

// Live state of the environment's service and gateway. Lists must succeed, so a missing
// service or gateway (first deployment) is established rather than assumed from a failed read.
function inspect(config) {
  const project = config.GCP_PROJECT_ID, region = config.GCP_LOCATION;
  const scope = [`--project=${project}`];
  const services = gcloud(['run', 'services', 'list', `--region=${region}`, ...scope]);
  const service = services.some(item => item.metadata?.name === 'translation-api')
    ? gcloud(['run', 'services', 'describe', 'translation-api', `--region=${region}`, ...scope]) : null;
  const gateways = gcloud(['api-gateway', 'gateways', 'list', `--location=${region}`, ...scope]);
  const gateway = gateways.some(item => item.name?.endsWith('/translation-api-gateway'))
    ? gcloud(['api-gateway', 'gateways', 'describe', 'translation-api-gateway', `--location=${region}`, ...scope]) : null;
  // The API rejects server-side ordering by createTime, so sort the full list here.
  const configs = gateway ? gcloud(['api-gateway', 'api-configs', 'list', '--api=translation-api', ...scope]) : [];
  const newestConfig = configs.sort((a, b) => Date.parse(b.createTime) - Date.parse(a.createTime))[0];
  const runtimeEnv = Object.fromEntries((service?.spec.template.spec.containers[0].env || []).filter(entry => 'value' in entry).map(entry => [entry.name, entry.value]));
  return {
    environment: config.PROTECTION_ENV, project, region, webUrl: process.env.WEB_URL || null,
    revision: service?.status.latestReadyRevisionName ?? null,
    latestCreatedRevision: service?.status.latestCreatedRevisionName ?? null,
    traffic: (service?.status.traffic || []).filter(target => target.percent > 0).map(target => ({ revision: target.revisionName, percent: target.percent })),
    cloudRunUrl: service?.status.url ?? null,
    runtimeEnvironment: runtimeEnv.PROTECTION_ENV ?? null,
    commit: runtimeEnv.RELEASE_COMMIT ?? null,
    gatewayUrl: gateway ? `https://${gateway.defaultHostname}` : null,
    gatewayConfig: configId(gateway?.apiConfig),
    newestConfig: configId(newestConfig?.name),
  };
}

// What the inspected state must show: one ready revision serving everything, built from the
// expected commit and environment, behind a gateway on the newest config.
function stateChecks(state, { protectionEnv, commit }) {
  const results = [];
  const record = (name, ok, detail) => results.push({ name, ok, detail });
  record('Service and gateway exist', Boolean(state.revision && state.gatewayUrl), `revision ${state.revision}, gateway ${state.gatewayUrl}`);
  const serving = state.traffic;
  record('Newest revision is ready and serves all traffic',
    Boolean(state.revision) && state.latestCreatedRevision === state.revision && serving.length === 1 && serving[0].revision === state.revision && serving[0].percent === 100,
    `newest ${state.latestCreatedRevision}, ready ${state.revision}, traffic ${serving.map(target => `${target.revision}=${target.percent}%`).join(' ') || 'none'}`);
  record(`Runtime PROTECTION_ENV is ${protectionEnv}`, state.runtimeEnvironment === protectionEnv, `runtime has ${state.runtimeEnvironment}`);
  if (commit) record(`Revision was deployed from ${commit.slice(0, 12)}`, state.commit === commit, `revision commit ${state.commit}`);
  record('Gateway serves the newest config', Boolean(state.gatewayConfig) && state.gatewayConfig === state.newestConfig, `gateway ${state.gatewayConfig}, newest ${state.newestConfig}`);
  return results;
}

async function verify(config, { commit } = {}) {
  const results = [];
  try {
    checkProjectEnvironment(describeProject(config.GCP_PROJECT_ID), config.PROTECTION_ENV);
    results.push({ name: `Project is labeled environment=${config.PROTECTION_ENV}`, ok: true, detail: '' });
  } catch (error) {
    results.push({ name: `Project is labeled environment=${config.PROTECTION_ENV}`, ok: false, detail: error.message });
  }
  const state = inspect(config);
  results.push(...stateChecks(state, { protectionEnv: config.PROTECTION_ENV, commit }));
  try {
    const status = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'protection-admin.js'), 'status'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
    results.push({ name: 'Admission ledger is readable', ok: true, detail: status.enabled ? 'enabled' : 'paused' });
  } catch {
    results.push({ name: 'Admission ledger is readable', ok: false, detail: 'protection-admin.js status failed' });
  }
  if (state.gatewayUrl && state.cloudRunUrl) {
    results.push(...await httpChecks({ gatewayUrl: state.gatewayUrl, cloudRunUrl: state.cloudRunUrl, origins: config.CORS_ALLOWED_ORIGINS.split(',') }));
  }
  return { ok: results.every(result => result.ok), state, results };
}

function parseArguments(argv) {
  const options = { json: false, describe: false, commit: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') options.json = true;
    else if (argv[i] === '--describe') options.describe = true;
    else if (argv[i] === '--commit' && /^[0-9a-f]{40}$/.test(argv[i + 1] || '')) options.commit = argv[++i];
    else throw new Error('Usage: verify-deployment.js [--commit FULL_SHA] [--json] | --describe');
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const config = configuration();
  if (options.describe) return console.log(JSON.stringify(inspect(config)));
  const report = await verify(config, options);
  if (options.json) console.log(JSON.stringify(report));
  else {
    for (const result of report.results) console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? ` (${result.detail})` : ''}`);
    const { state } = report;
    console.log(`\n${state.environment} ${state.project}: gateway ${state.gatewayUrl}, revision ${state.revision}, config ${state.gatewayConfig}, commit ${state.commit}`);
    console.log(report.ok ? 'All checks passed. Next: an authenticated request on every route from the web build for this environment.' : `${report.results.filter(result => !result.ok).length} check(s) failed.`);
  }
  if (!report.ok) process.exitCode = 1;
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { httpChecks, stateChecks, ROUTES };
