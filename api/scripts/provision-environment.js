#!/usr/bin/env node
'use strict';
// Creates the scriptable parts of a new environment (docs/api/environment-setup.md#setup-sequence),
// skipping anything that already exists: the labeled project and its billing link, the APIs,
// Firebase, the registered web app, the default Hosting site, the (default) Firestore database, the
// score-based reCAPTCHA key limited to WEB_URL's host, App Check's reCAPTCHA provider for the web
// app, and empty provider-secret containers. It never enables sign-in providers, adds secret values,
// deploys or resumes anything.
//
// Run inside scripts/deploy-env.sh with PROTECTION_ENV, GCP_PROJECT_ID, FIRESTORE_LOCATION,
// WEB_URL and BILLING_ACCOUNT_ID set; it prints the values the environment file needs.
const { execFileSync } = require('node:child_process');

const NAMES = { staging: 'staging', production: 'production' };
const SECRETS = ['openrouter-api-key'];
const SERVICES = ['cloudresourcemanager.googleapis.com', 'firebase.googleapis.com', 'firestore.googleapis.com', 'secretmanager.googleapis.com', 'recaptchaenterprise.googleapis.com',
  'firebaseappcheck.googleapis.com', 'identitytoolkit.googleapis.com', 'apikeys.googleapis.com', 'firebasehosting.googleapis.com'];

const required = key => { const value = process.env[key]?.trim(); if (!value) throw new Error(`${key} must be set in the environment file`); return value; };
const gcloudWithEnv = (env, ...args) => execFileSync('gcloud', args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const gcloud = (...args) => gcloudWithEnv(process.env, ...args);
const gcloudJson = (...args) => JSON.parse(gcloud(...args, '--format=json') || 'null');
const gcloudList = (...args) => gcloudJson(...args) || [];
const envWithoutGcloudQuota = () => { const env = { ...process.env }; delete env.CLOUDSDK_BILLING_QUOTA_PROJECT; return env; };

let token;
async function api(project, url, method = 'GET', body) {
  token ||= gcloud('auth', 'print-access-token');
  const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': project, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  if (response.status === 404 && method === 'GET') return null;
  if (!response.ok) throw new Error(`${method} ${url}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response.json();
}
async function operation(project, base, started) {
  let current = started;
  for (let i = 0; !current.done; i += 1) {
    if (i === 60) throw new Error(`Operation ${current.name} did not finish`);
    await new Promise(resolve => setTimeout(resolve, 5000));
    current = await api(project, `${base}/${current.name}`);
  }
  if (current.error) throw new Error(`Operation ${current.name} failed: ${JSON.stringify(current.error)}`);
  return current.response;
}
const step = message => console.log(`\n==> ${message}`);

async function main() {
  const environment = required('PROTECTION_ENV');
  if (!NAMES[environment]) throw new Error('PROTECTION_ENV must be staging or production');
  const project = required('GCP_PROJECT_ID');
  const location = required('FIRESTORE_LOCATION');
  const webUrl = new URL(required('WEB_URL'));
  if (webUrl.protocol !== 'https:' || webUrl.origin !== required('WEB_URL')) throw new Error('WEB_URL must be an exact https origin');
  const billingAccount = required('BILLING_ACCOUNT_ID');
  const label = `Loudmouth ${NAMES[environment]}`;
  const appName = `Loudmouth web (${NAMES[environment]})`;

  step(`Project ${project}`);
  // The project may not exist, have billing linked, or have APIs enabled yet, so omit the
  // quota project override until after services are enabled on it.
  const preQuotaEnv = envWithoutGcloudQuota();
  const mine = JSON.parse(gcloudWithEnv(preQuotaEnv, 'projects', 'list', `--filter=projectId=${project}`, '--format=json') || 'null') || [];
  if (!mine.length) gcloudWithEnv(preQuotaEnv, 'projects', 'create', project, `--name=${label}`, `--labels=environment=${environment}`);
  const described = JSON.parse(gcloudWithEnv(preQuotaEnv, 'projects', 'describe', project, '--format=json') || 'null');
  if (described.labels?.environment !== environment) throw new Error(`${project} is labeled environment=${described.labels?.environment ?? '(none)'}; refusing to provision it as ${environment}`);
  const billing = JSON.parse(gcloudWithEnv(preQuotaEnv, 'billing', 'projects', 'describe', project, '--format=json') || 'null');
  if (!billing.billingEnabled) gcloudWithEnv(preQuotaEnv, 'billing', 'projects', 'link', project, `--billing-account=${billingAccount}`);
  gcloudWithEnv(preQuotaEnv, 'services', 'enable', ...SERVICES, `--project=${project}`);

  step('Firebase');
  const firebase = 'https://firebase.googleapis.com/v1beta1';
  if (!await api(project, `${firebase}/projects/${project}`)) {
    await operation(project, firebase, await api(project, `${firebase}/projects/${project}:addFirebase`, 'POST', {}));
  }
  const apps = (await api(project, `${firebase}/projects/${project}/webApps`))?.apps || [];
  let app = apps.find(item => item.displayName === appName);
  if (!app) app = await operation(project, firebase, await api(project, `${firebase}/projects/${project}/webApps`, 'POST', { displayName: appName }));
  const config = await api(project, `${firebase}/projects/${project}/webApps/${app.appId}/config`);

  step(`Firestore (default) in ${location}`);
  const databases = gcloudList('firestore', 'databases', 'list', `--project=${project}`);
  const database = databases.find(item => item.name.endsWith('/databases/(default)'));
  if (!database) gcloud('firestore', 'databases', 'create', `--location=${location}`, '--type=firestore-native', `--project=${project}`);
  else if (database.locationId !== location) throw new Error(`(default) exists in ${database.locationId}, not ${location}`);

  step('Hosting site');
  const hosting = 'https://firebasehosting.googleapis.com/v1beta1';
  const sites = (await api(project, `${hosting}/projects/${project}/sites`))?.sites || [];
  let site = sites.find(item => item.type === 'DEFAULT_SITE');
  if (!site) site = await api(project, `${hosting}/projects/${project}/sites?siteId=${project}`, 'POST', {});
  if (site.defaultUrl !== webUrl.origin) console.log(`  The Hosting site serves ${site.defaultUrl}; WEB_URL is ${webUrl.origin}. Map that domain to the site in the console.`);

  step(`reCAPTCHA Enterprise key for ${webUrl.hostname}`);
  const keys = gcloudList('recaptcha', 'keys', 'list', `--project=${project}`);
  let key = keys.find(item => item.displayName === appName);
  if (!key) key = gcloudJson('recaptcha', 'keys', 'create', `--project=${project}`, `--display-name=${appName}`, '--web', `--domains=${webUrl.hostname}`, '--integration-type=score');
  const siteKey = key.name.split('/').pop();
  // The key accepts exactly the web's host, so an old web domain stops getting tokens.
  const domains = key.webSettings?.allowedDomains || [webUrl.hostname];
  if (domains.length !== 1 || domains[0] !== webUrl.hostname) gcloud('recaptcha', 'keys', 'update', siteKey, `--project=${project}`, '--web', `--domains=${webUrl.hostname}`);

  step('App Check reCAPTCHA Enterprise provider');
  await api(project, `https://firebaseappcheck.googleapis.com/v1/projects/${described.projectNumber}/apps/${app.appId}/recaptchaEnterpriseConfig?updateMask=siteKey`, 'PATCH', { siteKey });

  step('Provider secret containers (no values)');
  for (const secret of SECRETS) {
    if (!gcloud('secrets', 'list', `--project=${project}`, `--filter=name:${secret}`, '--format=value(name)')) {
      gcloud('secrets', 'create', secret, '--replication-policy=automatic', `--project=${project}`);
    }
  }

  console.log(`
Provisioned ${project}. Environment file (api/.env.${environment}):
  APP_CHECK_APP_IDS=${app.appId}
  CORS_ALLOWED_ORIGINS=${webUrl.origin}
  VITE_FIREBASE_API_KEY=${config.apiKey}
  VITE_FIREBASE_AUTH_DOMAIN=${config.authDomain}
  VITE_FIREBASE_PROJECT_ID=${config.projectId}
  VITE_FIREBASE_APP_ID=${config.appId}
  VITE_RECAPTCHA_ENTERPRISE_SITE_KEY=${siteKey}

Still manual: anonymous sign-in, provider secret values, the IAM and price review (docs/api/environment-setup.md#setup-sequence).`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
