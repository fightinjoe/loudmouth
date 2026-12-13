#!/usr/bin/env node
'use strict';
// Releases the checked-out commit, staging before production (docs/api/deployment.md#releasing).
// Run from a clean checkout, in a terminal: deployment asks the operator to type the environment.
//
//   release.js staging|production [--auto-accept] [--signal CHANNEL]
//                                                      build the web, pause, deploy, verify, resume, publish the web
//   release.js accept staging|production --notes TEXT  record that the browser acceptance passed
//   release.js status                                  print this commit's release state as JSON
//
// --auto-accept (the Antsy Aphid alpha, owner 2026-12-10) records acceptance without the owner's browser
// check: in staging when the smoke test (SMOKE_PHASES of staging-acceptance.js) passes against the new
// deployment, in production when the deployment verified and its web is live.
//
// State lives in api/tmp/releases/<commit>.json. With --signal, the script runs
// `tmux wait-for -S CHANNEL` when it exits, however it exits, so an agent can wait for it.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');

const API_DIR = path.join(__dirname, '..');
const WEB_DIR = path.join(API_DIR, '..', 'web', 'app');
const STATE_DIR = path.join(API_DIR, 'tmp', 'releases');
const ENVIRONMENTS = ['staging', 'production'];
const WEB_TIMEOUT_MS = 5 * 60 * 1000;

class ReleaseError extends Error {}

function run(command, args, { capture = false, check = true } = {}) {
  const result = spawnSync(command, args, { cwd: API_DIR, encoding: 'utf8', stdio: ['inherit', capture ? 'pipe' : 'inherit', 'inherit'] });
  if (check && result.status !== 0) throw new ReleaseError(`${[command, ...args].join(' ')} exited with ${result.status ?? result.signal}`);
  return capture ? (result.stdout || '').trim() : result.status;
}
const git = (...args) => run('git', args, { capture: true });
const succeeds = (command, args) => spawnSync(command, args, { cwd: API_DIR, stdio: 'ignore' }).status === 0;
const inEnvironment = (environment, args, options) => run(path.join(__dirname, 'deploy-env.sh'), [environment, ...args], options);
const json = text => JSON.parse(text.split('\n').filter(Boolean).pop());

const statePath = commit => path.join(STATE_DIR, `${commit}.json`);
function loadState(commit) {
  return fs.existsSync(statePath(commit)) ? JSON.parse(fs.readFileSync(statePath(commit), 'utf8')) : { commit, environments: {} };
}
function saveState(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(statePath(state.commit), `${JSON.stringify(state, null, 2)}\n`);
}

// Production deploys only the exact commit already deployed, verified, live on the web and
// accepted in staging, with the staging web still serving that commit.
function productionGate(state, { head, stagingWebCommit }) {
  const staging = state.environments.staging;
  const problems = [];
  if (!staging?.verifiedAt) problems.push('staging has not been deployed and verified at this commit');
  else if (!staging.webLiveAt) problems.push('the staging web has not been confirmed live at this commit');
  else if (!staging.acceptedAt) problems.push('staging acceptance is not recorded (release.js accept staging --notes …)');
  if (stagingWebCommit !== head) problems.push(`the staging web serves ${stagingWebCommit ? stagingWebCommit.slice(0, 12) : 'no known commit'}, not ${head.slice(0, 12)}`);
  return problems;
}

// Recording acceptance requires a successful deployment of this commit with its web live.
function acceptanceProblems(state, environment) {
  const record = state.environments[environment];
  if (!record?.verifiedAt) return [`${environment} has not been deployed and verified at this commit`];
  if (!record.webLiveAt) return [`the ${environment} web has not been confirmed live at this commit`];
  return [];
}

// Automatic acceptance: staging needs the smoke test's exit status 0; production needs only what the
// release already checked (acceptanceProblems). Returns the fields to record, or the problems.
const SMOKE_PHASES = ['preflight', 'routes'];
function autoAcceptance(state, environment, { smokeStatus = null, at = new Date().toISOString() } = {}) {
  const problems = acceptanceProblems(state, environment);
  if (environment === 'staging' && smokeStatus !== 0) {
    problems.push(`the staging smoke test (staging-acceptance.js run --phase ${SMOKE_PHASES.join(',')}) ${smokeStatus === null ? 'did not run' : `failed with exit status ${smokeStatus}`}`);
  }
  if (problems.length) return { problems };
  const evidence = environment === 'staging'
    ? `staging-acceptance.js run --phase ${SMOKE_PHASES.join(',')} passed; results in api/tmp/acceptance`
    : 'verify-deployment.js passed and the web serves this commit';
  return { problems: [], acceptedAt: at, acceptance: `Auto-accepted (Antsy Aphid alpha, no browser check): ${evidence}.`, autoAccepted: true };
}

function rollbackCommands(environment, record) {
  const { previous, project, region } = record;
  if (!previous?.revision) return [`No earlier revision existed in ${environment}; pause admission and fix forward.`];
  return [
    `scripts/deploy-env.sh ${environment} node scripts/protection-admin.js pause`,
    `gcloud run services update-traffic translation-api --to-revisions=${previous.revision}=100 --region=${region} --project=${project}`,
    `gcloud api-gateway gateways update translation-api-gateway --api=translation-api --api-config=${previous.gatewayConfig} --location=${region} --project=${project}`,
    `scripts/deploy-env.sh ${environment} node scripts/protection-admin.js resume`,
    `Web, if it was published: Firebase console → ${project} → Hosting → Release history → the previous release → Roll back.`,
  ];
}

async function webCommit(webUrl) {
  const response = await fetch(`${webUrl}/release.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!response.ok) return { commit: null, detail: `HTTP ${response.status}` };
  const body = await response.json();
  return { commit: typeof body?.commit === 'string' ? body.commit : null, detail: `serving ${body?.commit}` };
}

async function waitForWeb(webUrl, commit) {
  const deadline = Date.now() + WEB_TIMEOUT_MS;
  let last = 'no response yet';
  while (Date.now() < deadline) {
    try {
      const served = await webCommit(webUrl);
      if (served.commit === commit) return;
      last = served.detail;
    } catch (error) {
      last = error.message;
    }
    process.stdout.write(`  waiting for ${webUrl} to serve ${commit.slice(0, 12)} (${last})\n`);
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
  throw new ReleaseError(`${webUrl} did not serve ${commit.slice(0, 12)} within ${WEB_TIMEOUT_MS / 60000} minutes (${last})`);
}

async function confirm(environment, summary) {
  if (!process.stdin.isTTY) throw new ReleaseError('Deployment needs an operator at a terminal to type the confirmation');
  console.log(summary);
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl-C at the prompt reaches readline, not the process.
  const answer = await new Promise((resolve, reject) => {
    prompt.once('SIGINT', () => reject(new ReleaseError('Interrupted; nothing was changed')));
    prompt.question(`Type "${environment}" to deploy, anything else to stop: `).then(resolve, reject);
  }).finally(() => prompt.close());
  if (answer.trim() !== environment) throw new ReleaseError('Not confirmed; nothing was changed');
}

async function release(environment, state, step) {
  const head = state.commit;
  const record = state.environments[environment] = { startedAt: new Date().toISOString() };

  step('Preflight');
  if (git('status', '--porcelain')) throw new ReleaseError('The checkout has uncommitted changes; release from a clean checkout');
  run('git', ['fetch', '--quiet', 'origin']);
  if (!succeeds('git', ['merge-base', '--is-ancestor', head, 'origin/main'])) throw new ReleaseError(`${head.slice(0, 12)} is not on origin/main`);
  for (const dir of [path.join(API_DIR, 'src'), WEB_DIR]) {
    if (!fs.existsSync(path.join(dir, 'node_modules'))) throw new ReleaseError(`Run npm ci in ${path.relative(path.join(API_DIR, '..'), dir)} first`);
  }
  inEnvironment(environment, ['node', 'scripts/deployment-config.js', 'environment']);
  inEnvironment(environment, ['node', 'scripts/deployment-config.js', 'web']);
  const live = json(inEnvironment(environment, ['node', 'scripts/verify-deployment.js', '--describe'], { capture: true }));
  if (!live.gatewayUrl) throw new ReleaseError(`${environment} has no gateway yet; run the one-time gateway deployment first (docs/api/environment-setup.md#setup-sequence, step 9)`);
  const previousWeb = await webCommit(live.webUrl).catch(() => ({ commit: null }));
  Object.assign(record, { project: live.project, region: live.region, webUrl: live.webUrl, gatewayUrl: live.gatewayUrl,
    previous: { revision: live.revision, gatewayConfig: live.gatewayConfig, commit: live.commit, webCommit: previousWeb.commit } });
  if (environment === 'production') {
    const stagingDescribed = json(inEnvironment('staging', ['node', 'scripts/verify-deployment.js', '--describe'], { capture: true }));
    const stagingWeb = await webCommit(stagingDescribed.webUrl).catch(() => ({ commit: null }));
    const problems = productionGate(state, { head, stagingWebCommit: stagingWeb.commit });
    if (problems.length) throw new ReleaseError(`Staging gate: ${problems.join('; ')}`);
    const staging = json(inEnvironment('staging', ['node', 'scripts/verify-deployment.js', '--commit', head, '--json'], { capture: true, check: false }));
    if (!staging.ok) throw new ReleaseError(`Staging no longer verifies at this commit: ${staging.results.filter(result => !result.ok).map(result => result.name).join('; ')}`);
  }

  step('Confirm');
  await confirm(environment, [
    `Commit   ${head.slice(0, 12)} ${git('log', '-1', '--format=%s', head)}`,
    `Project  ${live.project} (${live.region})`,
    `Now      revision ${live.revision ?? 'none'} from ${live.commit?.slice(0, 12) ?? 'unknown commit'}, gateway config ${live.gatewayConfig ?? 'none'}`,
    `Web      ${live.webUrl}, now serving ${previousWeb.commit?.slice(0, 12) ?? 'nothing known'}`,
    'Admission is paused for the deployment and resumed only after verification passes; the web is published right after.',
  ].join('\n'));

  // Built before the API changes, against the gateway URL, which redeploying does not change.
  step('Build web');
  inEnvironment(environment, ['bash', '-c', 'cd ../web/app && VITE_API_URL="$1" RELEASE_COMMIT="$2" npm run build', 'build', live.gatewayUrl, head]);
  step('Pause admission');
  inEnvironment(environment, ['node', 'scripts/protection-admin.js', 'pause']);
  record.pausedAt = new Date().toISOString();
  step('Deploy API');
  inEnvironment(environment, ['./deploy.sh']);
  step('Verify deployment');
  const report = json(inEnvironment(environment, ['node', 'scripts/verify-deployment.js', '--commit', head, '--json'], { capture: true, check: false }));
  for (const result of report.results) console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? ` (${result.detail})` : ''}`);
  Object.assign(record, { revision: report.state.revision, gatewayConfig: report.state.gatewayConfig });
  if (!report.ok) throw new ReleaseError('Verification failed; admission stays paused');
  if (report.state.gatewayUrl !== live.gatewayUrl) throw new ReleaseError(`The gateway URL changed to ${report.state.gatewayUrl}; the web was built for ${live.gatewayUrl}`);
  record.verifiedAt = new Date().toISOString();
  step('Resume admission');
  inEnvironment(environment, ['node', 'scripts/protection-admin.js', 'resume']);
  record.resumedAt = new Date().toISOString();
  step('Publish web');
  inEnvironment(environment, ['bash', '-c', 'cd src && npx --no-install firebase deploy --only hosting --config ../../web/app/firebase.json --project "$GCP_PROJECT_ID" --non-interactive']);
  record.webPublishedAt = new Date().toISOString();
  step('Confirm the web serves this commit');
  await waitForWeb(record.webUrl, head);
  record.webLiveAt = new Date().toISOString();
}

async function main(argv) {
  const [command, ...rest] = argv;
  const head = git('rev-parse', 'HEAD');
  const state = loadState(head);
  if (command === 'status') return console.log(JSON.stringify(state, null, 2));
  if (command === 'accept') {
    const [environment, flag, notes] = rest;
    if (!ENVIRONMENTS.includes(environment) || flag !== '--notes' || !notes?.trim()) throw new ReleaseError('Usage: release.js accept staging|production --notes TEXT');
    const problems = acceptanceProblems(state, environment);
    if (problems.length) throw new ReleaseError(problems.join('; '));
    Object.assign(state.environments[environment], { acceptedAt: new Date().toISOString(), acceptance: notes.trim() });
    saveState(state);
    return console.log(`Recorded ${environment} acceptance for ${head.slice(0, 12)}.`);
  }
  const autoAccept = rest[0] === '--auto-accept';
  const options = autoAccept ? rest.slice(1) : rest;
  if (!ENVIRONMENTS.includes(command) || !(options.length === 0 || (options.length === 2 && options[0] === '--signal' && /^[\w.-]+$/.test(options[1])))) {
    throw new ReleaseError('Usage: release.js staging|production [--auto-accept] [--signal CHANNEL] | accept staging|production --notes TEXT | status');
  }
  const environment = command;
  const signal = options[1];
  let current = 'Start', finished = false;
  const finish = (ok, message) => {
    if (finished) return;
    finished = true;
    state.lastRun = { environment, step: current, ok, message, finishedAt: new Date().toISOString() };
    saveState(state);
    if (signal) spawnSync('tmux', ['wait-for', '-S', signal], { stdio: 'ignore' });
  };
  process.once('SIGINT', () => { finish(false, 'Interrupted'); process.exit(130); });
  process.once('exit', () => finish(false, 'Exited before finishing'));
  try {
    const step = name => { current = name; saveState(state); console.log(`\n==> [${environment}] ${name}`); };
    await release(environment, state, step);
    if (autoAccept) {
      let smokeStatus = null;
      if (environment === 'staging') {
        step('Smoke test');
        smokeStatus = inEnvironment('staging', ['node', 'scripts/staging-acceptance.js', 'run', '--phase', SMOKE_PHASES.join(','), '--yes'], { check: false });
      }
      step('Accept');
      const accepted = autoAcceptance(state, environment, { smokeStatus });
      if (accepted.problems.length) throw new ReleaseError(`${environment} is live, but not accepted: ${accepted.problems.join('; ')}. Fix and release again, or check by hand and run release.js accept ${environment} --notes …`);
      const { problems, ...fields } = accepted;
      Object.assign(state.environments[environment], fields);
      console.log(`Recorded ${environment} acceptance for ${head.slice(0, 12)}: ${fields.acceptance}`);
      const next = environment === 'staging' ? 'Next: release.js production --auto-accept.' : 'Next: the release record.';
      console.log(`\n${environment} is live and accepted at ${head.slice(0, 12)}. ${next}`);
      return finish(true, next);
    }
    const next = environment === 'staging'
      ? `Next: acceptance on ${state.environments.staging.webUrl}, then release.js accept staging --notes …, then release.js production.`
      : `Next: acceptance on ${state.environments.production.webUrl}, then release.js accept production --notes …, and the release record.`;
    console.log(`\n${environment} is live at ${head.slice(0, 12)}. ${next}`);
    finish(true, next);
  } catch (error) {
    console.error(`\n${environment} release stopped at "${current}": ${error.message}`);
    const record = state.environments[environment];
    if (record?.pausedAt && !record.resumedAt) console.error(`Admission in ${environment} is paused.`);
    if (record?.pausedAt) console.error(['Rollback, if needed:', ...rollbackCommands(environment, record).map(line => `  ${line}`)].join('\n'));
    process.exitCode = 1;
    finish(false, error.message);
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { productionGate, acceptanceProblems, autoAcceptance, rollbackCommands, SMOKE_PHASES };
