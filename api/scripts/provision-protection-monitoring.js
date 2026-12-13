#!/usr/bin/env node
'use strict';
// Explicit operator command; no invocation occurs during deployment or startup.
const { execFileSync } = require('node:child_process');
const { configuration, checkProjectEnvironment, describeProject } = require('./deployment-config');
const env = process.env;

// Log-match alerts: [title, filter]. Each notifies at most once per five minutes. Every signal comes
// from the API's own logs: spend rises only when the ledger admits a request, and the accepted
// admission logs the share of each ceiling it brings the day and month to (src/protection/ledger.js).
const ACCEPTED = 'jsonPayload.event="ledger_outcome" AND jsonPayload.outcome="accepted"';
// Days before PRICING_VERIFIED_AT expires (30 days after it) at which accepted admissions warn. After
// expiry every request is refused with ADMISSION_UNAVAILABLE, which only the ledger-failure alert shows.
const PRICING_WARNING_DAYS = 7;
const ALERTS = [
  ['Daily admission 50%', `${ACCEPTED} AND jsonPayload.dailyUtilization>=0.5`],
  ['Daily admission 80%', `${ACCEPTED} AND jsonPayload.dailyUtilization>=0.8`],
  ['Monthly admission 50%', `${ACCEPTED} AND jsonPayload.monthlyUtilization>=0.5`],
  ['Monthly admission 80%', `${ACCEPTED} AND jsonPayload.monthlyUtilization>=0.8`],
  // The ledger never admits past a ceiling, so utilization rarely reads exactly 100%: the first
  // refusal for the daily or monthly ceiling is the 100% signal.
  ['Daily or monthly admission 100%', 'jsonPayload.event="ledger_outcome" AND jsonPayload.code="GLOBAL_BUDGET"'],
  // Fires only while admissions run. Verify prices again and redeploy (docs/api/environment-setup.md).
  ['Pricing verification expires soon', `${ACCEPTED} AND jsonPayload.pricingDaysLeft<=${PRICING_WARNING_DAYS}`],
  // Admitted work that failed: the API answered 5xx after admission (a provider error, timeout, unusable
  // reply, all providers busy or out of credit) or the deadline passed before the handler ran; or the
  // gateway answered 500, 502 or 504 (the service crashed, ran out of memory or timed out). 503 from the
  // gateway is left out: it passes on the API's own capacity, pause and budget refusals.
  // Logging binds OR tighter than AND, so each side is in its own parentheses.
  ['Generation failed', '(jsonPayload.event="admission_outcome" AND (jsonPayload.outcome="provider_failed" OR jsonPayload.code="PROVIDER_FAILED"))'
    + ' OR (resource.type="apigateway.googleapis.com/Gateway" AND httpRequest.status>=500 AND httpRequest.status!=503)'],
  ['Reservation overshoot', 'jsonPayload.event="reservation_outcome" AND jsonPayload.overshoot=true'],
  // A request ended without settling (its process died or its settlement failed). An admission after
  // its lease settled it at its full reserve as an estimate. One event per reservation; no action is
  // needed, but the owner learns of every crash. A failing sweep is a ledger failure (expire_failed).
  ['Expired reservation settled', 'jsonPayload.event="reservation_outcome" AND jsonPayload.outcome="expired"'],
  // The daily job that deletes anonymous users unused for 30 days (scripts/anonymous-cleanup.js) failed
  // or could not delete some users; the next run retries them.
  ['Anonymous user cleanup failed', 'jsonPayload.event="anonymous_cleanup_failure" OR (jsonPayload.event="anonymous_cleanup" AND jsonPayload.failed>0)'],
  // A damaged ledger that affects admission fails every request with ADMISSION_UNAVAILABLE.
  ['Ledger failure', 'jsonPayload.code="ADMISSION_UNAVAILABLE" OR jsonPayload.outcome="ADMISSION_UNAVAILABLE" OR (jsonPayload.event="reservation_outcome" AND jsonPayload.outcome="settlement_failed")'],
];
// Policies an earlier provisioning created that no longer apply; provisioning deletes them.
// A stale reservation holds no slot since 2026-12-03 and the next admission settles it. The minute
// monitor job fed the last two; it was retired on 2026-12-08 (docs/decisions/2026-12-08-retire-minute-monitor.md).
const RETIRED_ALERTS = ['Stale uncertain capacity', 'Uncertain reservations', 'Monitor missing'];
// Log-based metrics only the retired monitor fed.
const RETIRED_METRICS = ['protection_monitor_heartbeat', ...['dailyReservedMicros', 'dailySettledMicros', 'monthlyReservedMicros',
  'monthlySettledMicros', 'activeReservations', 'uncertainReservations', 'staleReservations'].map(field => `protection_${field}`)];
// The retired monitor's Cloud Run Job, its Cloud Scheduler job and their two service accounts.
const MONITOR = 'translation-api-monitor', SCHEDULER = 'translation-api-scheduler';
const requireValue = key => { if (!env[key]?.trim()) throw new Error(`${key} must be explicitly configured`); return env[key]; };
function gcloud(...args) { return execFileSync('gcloud', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim(); }
// Removes the retired minute monitor where an earlier provisioning created it. Each step checks first,
// so it does nothing in a project that never had it. The monitor image's registry was never created
// by this script and is left to the operator.
function retireMonitor(project, region) {
  const enabled = gcloud('services', 'list', '--enabled', `--project=${project}`, '--format=value(config.name)').split('\n');
  if (enabled.includes('cloudscheduler.googleapis.com')) {
    const schedulers = JSON.parse(gcloud('scheduler', 'jobs', 'list', `--project=${project}`, `--location=${region}`, '--format=json'));
    if (schedulers.some(job => job.name.endsWith(`/${MONITOR}`))) gcloud('scheduler', 'jobs', 'delete', MONITOR, `--project=${project}`, `--location=${region}`, '--quiet');
  }
  const jobs = JSON.parse(gcloud('run', 'jobs', 'list', `--project=${project}`, `--region=${region}`, '--format=json'));
  if (jobs.some(job => job.metadata?.name === MONITOR)) gcloud('run', 'jobs', 'delete', MONITOR, `--project=${project}`, `--region=${region}`, '--quiet');
  const accounts = JSON.parse(gcloud('iam', 'service-accounts', 'list', `--project=${project}`, '--format=json'));
  const monitor = `${MONITOR}@${project}.iam.gserviceaccount.com`;
  if (accounts.some(account => account.email === monitor)) {
    gcloud('projects', 'remove-iam-policy-binding', project, `--member=serviceAccount:${monitor}`, '--role=roles/datastore.viewer', '--condition=None', '--quiet');
  }
  for (const name of [MONITOR, SCHEDULER]) {
    const email = `${name}@${project}.iam.gserviceaccount.com`;
    if (accounts.some(account => account.email === email)) gcloud('iam', 'service-accounts', 'delete', email, `--project=${project}`, '--quiet');
  }
}
let token;
async function api(host, resource, method = 'GET', body) {
  token ||= gcloud('auth', 'print-access-token');
  const response = await fetch(`https://${host}/${resource}`, { method, headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': env.GCP_PROJECT_ID, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${method} ${host}/${resource}: HTTP ${response.status}`);
  return response.status === 204 ? {} : response.json();
}
async function list(host, resource, field) {
  const values = []; let pageToken;
  do {
    const page = await api(host, resource + (pageToken ? `${resource.includes('?') ? '&' : '?'}pageToken=${encodeURIComponent(pageToken)}` : ''));
    values.push(...(page[field] || [])); pageToken = page.nextPageToken;
  } while (pageToken);
  return values;
}
async function main() {
  const config = configuration();
  const project = config.GCP_PROJECT_ID, region = config.GCP_LOCATION;
  checkProjectEnvironment(describeProject(project), config.PROTECTION_ENV);
  const channel = requireValue('MONITOR_NOTIFICATION_CHANNEL');
  if (!channel.startsWith(`projects/${project}/notificationChannels/`)) throw new Error('Notification channel must belong to the explicit project');
  if (requireValue('MONITOR_CHANNEL_CONFIRMED') !== 'true') throw new Error('Confirm a received test notification before provisioning');
  const owners = ['BUDGET_OWNER', 'PRIVACY_OWNER', 'INCIDENT_OWNER'].map(requireValue);
  const billingAccount = requireValue('BILLING_ACCOUNT_ID');
  if (!/^[A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6}$/.test(billingAccount)) throw new Error('Invalid BILLING_ACCOUNT_ID');
  const billingAmount = requireValue('BILLING_ALERT_USD');
  if (!/^[1-9]\d*$/.test(billingAmount)) throw new Error('BILLING_ALERT_USD must be an explicitly selected positive whole-dollar invoice alert');
  const projectNumber = gcloud('projects', 'describe', project, '--format=value(projectNumber)');
  gcloud('services', 'enable', 'monitoring.googleapis.com', 'logging.googleapis.com', 'billingbudgets.googleapis.com', `--project=${project}`);
  const configuredChannel = await api('monitoring.googleapis.com', `v3/${channel}`);
  if (configuredChannel.enabled === false || configuredChannel.verificationStatus === 'UNVERIFIED') throw new Error('Notification channel is disabled or unverified');
  if (configuredChannel.type !== 'email') throw new Error('The shared monitoring/billing notification channel must be email (Cloud Billing rejects other channel types)');
  retireMonitor(project, region);

  // Only the dedicated API and gateway logs are routed to the 30-day operations bucket.
  // The operator must audit other sinks; a second sink may retain another copy.
  const buckets = JSON.parse(gcloud('logging', 'buckets', 'list', '--location=global', `--project=${project}`, '--format=json'));
  const bucketExists = buckets.some(bucket => bucket.name.endsWith('/api-protection'));
  gcloud('logging', 'buckets', bucketExists ? 'update' : 'create', 'api-protection', '--location=global', '--retention-days=30', `--project=${project}`);
  const sourceFilter = '(resource.type="cloud_run_revision" AND resource.labels.service_name="translation-api") OR (resource.type="cloud_run_job" AND resource.labels.job_name="translation-api-anonymous-cleanup") OR resource.type="apigateway.googleapis.com/Gateway"';
  const sinks = JSON.parse(gcloud('logging', 'sinks', 'list', `--project=${project}`, '--format=json'));
  gcloud('logging', 'sinks', sinks.some(sink => sink.name === 'api-protection') ? 'update' : 'create', 'api-protection', `logging.googleapis.com/projects/${project}/locations/global/buckets/api-protection`, `--log-filter=${sourceFilter}`, `--project=${project}`);
  // The same-project Logging bucket does not require a cross-project sink grant.
  const metricRoot = `v2/projects/${project}/metrics`;
  const metrics = await list('logging.googleapis.com', metricRoot, 'metrics');
  const definitions = [
    ['admission', 'jsonPayload.event="admission_outcome"', 'Admission outcomes; sampled auth failures are estimates, not exact request counts.'],
    ['identity_rejected_sampled', 'jsonPayload.event="admission_outcome" AND jsonPayload.code="AUTH_REQUIRED"', 'One-percent sampled backend identity rejections; use gateway/platform counters for exact totals.'],
    ['app_rejected_sampled', 'jsonPayload.event="admission_outcome" AND jsonPayload.code="APP_VERIFICATION_FAILED"', 'One-percent sampled App Check rejections.'],
    ['caller_rejected', 'jsonPayload.event="admission_outcome" AND (jsonPayload.code="CALLER_QUOTA" OR jsonPayload.code="CALLER_CONCURRENCY")', 'Caller admission rejections.'],
    ['global_rejected', 'jsonPayload.event="admission_outcome" AND (jsonPayload.code="GLOBAL_BUDGET" OR jsonPayload.code="GLOBAL_CAPACITY" OR jsonPayload.code="GENERATION_PAUSED")', 'Global admission rejections.'],
    ['accepted', 'jsonPayload.event="admission_outcome" AND jsonPayload.outcome="accepted"', 'Accepted reservations.'],
    ['ledger_failure', 'jsonPayload.code="ADMISSION_UNAVAILABLE" OR jsonPayload.outcome="ADMISSION_UNAVAILABLE" OR (jsonPayload.event="reservation_outcome" AND jsonPayload.outcome="settlement_failed")', 'Admission and settlement ledger failures.'],
    ['provider_failure', 'jsonPayload.event="admission_outcome" AND jsonPayload.outcome="provider_failed"', 'Failed provider-backed requests.'],
    ['gateway_401', 'resource.type="apigateway.googleapis.com/Gateway" AND httpRequest.status=401', 'Gateway request-log identity rejections; verify request-log completeness before treating as exact.'],
    ['estimated_settlement', 'jsonPayload.event="reservation_outcome" AND jsonPayload.estimated=true', 'Settlements that charged an upper bound for work with an unknown bill.'],
    ['expired_settlement', 'jsonPayload.event="reservation_outcome" AND jsonPayload.outcome="expired"', 'Reservations settled at their full reserve after their lease expired.'],
  ].map(([suffix, filter, description]) => ({ name: `protection_${suffix}`, description, filter: `(${sourceFilter}) AND (${filter})`, metricDescriptor: { metricKind: 'DELTA', valueType: 'INT64', unit: '1' } }));
  for (const field of ['dailyUtilization', 'monthlyUtilization']) {
    definitions.push({ name: `protection_${field}`, description: `${field} after each accepted admission; spend changes only then.`, filter: `(${sourceFilter}) AND ${ACCEPTED}`, metricDescriptor: { metricKind: 'DELTA', valueType: 'DISTRIBUTION', unit: '1' }, valueExtractor: `EXTRACT(jsonPayload.${field})`, bucketOptions: { exponentialBuckets: { numFiniteBuckets: 64, growthFactor: 1.5, scale: 0.01 } } });
  }
  for (const metric of definitions) await api('logging.googleapis.com', metrics.some(old => old.name === metric.name) ? `${metricRoot}/${metric.name}` : metricRoot, metrics.some(old => old.name === metric.name) ? 'PUT' : 'POST', metric);
  const policyRoot = `v3/projects/${project}/alertPolicies`;
  const policies = await list('monitoring.googleapis.com', policyRoot, 'alertPolicies');
  const alertDefinitions = ALERTS.map(([title, filter]) => ({ displayName: `API protection: ${title}`, conditions: [{ displayName: title, conditionMatchedLog: { filter: `(${sourceFilter}) AND (${filter})` } }], alertStrategy: { notificationRateLimit: { period: '300s' }, autoClose: '1800s' } }));
  for (const title of RETIRED_ALERTS) {
    const retired = policies.find(policy => policy.displayName === `API protection: ${title}`);
    if (retired) await api('monitoring.googleapis.com', `v3/${retired.name}`, 'DELETE');
  }
  for (const definition of alertDefinitions) {
    const previous = policies.find(policy => policy.displayName === definition.displayName);
    const policy = { ...definition, combiner: 'OR', enabled: true, notificationChannels: [channel], documentation: { mimeType: 'text/markdown', content: `Pause admission with operator CLI; never disable authentication or refund unknown work. Owners (budget/privacy/incident): ${owners.join(' / ')}. See repository docs/api/deployment.md (Control and recovery).` } };
    if (previous) policy.name = previous.name;
    await api('monitoring.googleapis.com', previous ? `v3/${previous.name}` : policyRoot, previous ? 'PATCH' : 'POST', policy);
  }
  // After the alerts that read them are gone.
  for (const name of RETIRED_METRICS) {
    if (metrics.some(old => old.name === name)) await api('logging.googleapis.com', `${metricRoot}/${name}`, 'DELETE');
  }
  const dashboardRoot = `v1/projects/${project}/dashboards`;
  const dashboards = await list('monitoring.googleapis.com', dashboardRoot, 'dashboards');
  const oldDashboard = dashboards.find(dashboard => dashboard.displayName === 'API protection baseline');
  const dashboard = { displayName: 'API protection baseline', gridLayout: { columns: '2', widgets: definitions.map(metric => ({ title: metric.description, xyChart: { dataSets: [{ timeSeriesQuery: { timeSeriesFilter: { filter: `metric.type="logging.googleapis.com/user/${metric.name}"`, aggregation: { alignmentPeriod: '60s', perSeriesAligner: metric.valueExtractor ? 'ALIGN_PERCENTILE_99' : 'ALIGN_SUM' } } }, plotType: 'LINE' }] } })) } };
  if (oldDashboard) { dashboard.name = oldDashboard.name; dashboard.etag = oldDashboard.etag; }
  await api('monitoring.googleapis.com', oldDashboard ? `v1/${oldDashboard.name}` : dashboardRoot, oldDashboard ? 'PATCH' : 'POST', dashboard);
  const budgetRoot = `v1/billingAccounts/${billingAccount}/budgets`;
  const budgets = await list('billingbudgets.googleapis.com', budgetRoot, 'budgets');
  const oldBudget = budgets.find(budget => budget.displayName === `API cloud invoice ${project}`);
  if (oldBudget?.spendCap) throw new Error('Refusing to overwrite an existing spend-cap budget; select/review a separate alert-only budget');
  const budget = { displayName: `API cloud invoice ${project}`, budgetFilter: { projects: [`projects/${projectNumber}`], calendarPeriod: 'MONTH' }, amount: { specifiedAmount: { currencyCode: 'USD', units: billingAmount } }, thresholdRules: [{ thresholdPercent: 0.5 }, { thresholdPercent: 0.8 }, { thresholdPercent: 1 }], notificationsRule: { monitoringNotificationChannels: [channel] } };
  if (oldBudget) { budget.name = oldBudget.name; budget.etag = oldBudget.etag; }
  await api('billingbudgets.googleapis.com', oldBudget ? `v1/${oldBudget.name}` : budgetRoot, oldBudget ? 'PATCH' : 'POST', budget);
  console.log('Monitoring provisioned; no admission counters or enabled state changed. Confirm alert delivery and pass the protected staging acceptance (docs/api/deployment.md#staging-acceptance-run) before resume.');
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { ALERTS, RETIRED_ALERTS, RETIRED_METRICS, PRICING_WARNING_DAYS };
