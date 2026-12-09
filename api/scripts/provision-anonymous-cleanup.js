#!/usr/bin/env node
'use strict';
// Explicit operator command, from api/ (docs/api/environment-setup.md#anonymous-user-cleanup):
//
//   scripts/deploy-env.sh staging node scripts/provision-anonymous-cleanup.js
//
// Creates or updates the daily Cloud Run Job that deletes anonymous Firebase users unused for 30 days
// (scripts/anonymous-cleanup.js, image config/cleanup.Dockerfile), its identity, which may only read and
// delete Firebase Auth users, and its Cloud Scheduler trigger with an identity that may only run this job.
// It runs nothing; no deployment invokes it.
const { execFileSync } = require('node:child_process');
const { checkProjectEnvironment, describeProject } = require('./deployment-config');
const { DEFAULT_INACTIVE_DAYS } = require('./anonymous-cleanup');

const JOB = 'translation-api-anonymous-cleanup';
// Service account IDs are at most 30 characters.
const JOB_IDENTITY = 'translation-api-cleanup';
const TRIGGER_IDENTITY = 'translation-api-cleanup-run';
const ROLE = 'anonymousUserCleanup';
// listUsers needs users.get; deleteUsers needs users.delete. Nothing else.
const PERMISSIONS = ['firebaseauth.users.get', 'firebaseauth.users.delete'];
// Daily, at a quiet hour; one run deletes at most MAX_DELETIONS_PER_RUN users.
const SCHEDULE = '17 4 * * *';

function gcloud(...args) { return execFileSync('gcloud', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim(); }
function gcloudSucceeds(...args) {
  try { execFileSync('gcloud', args, { stdio: 'ignore' }); return true; } catch { return false; }
}
function required(env, key) {
  const value = env[key];
  if (!value || value !== value.trim()) throw new Error(`${key} must be explicitly configured`);
  return value;
}

function settings(env) {
  const project = required(env, 'GCP_PROJECT_ID');
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) || project.startsWith('demo-')) throw new Error('A real explicit GCP_PROJECT_ID is required');
  if (required(env, 'FIREBASE_PROJECT_ID') !== project) throw new Error('Firebase and GCP project must match');
  const protectionEnv = required(env, 'PROTECTION_ENV');
  if (!['staging', 'production'].includes(protectionEnv)) throw new Error('Provisioning requires staging or production');
  const region = required(env, 'GCP_LOCATION');
  const image = required(env, 'CLEANUP_IMAGE');
  if (!/^[a-z0-9.-]+\/[a-zA-Z0-9_./-]+@sha256:[a-f0-9]{64}$/.test(image)) throw new Error('CLEANUP_IMAGE must be an immutable, reviewed image digest');
  return { project, protectionEnv, region, image };
}

function main(env = process.env) {
  const { project, protectionEnv, region, image } = settings(env);
  checkProjectEnvironment(describeProject(project), protectionEnv);
  gcloud('services', 'enable', 'run.googleapis.com', 'cloudscheduler.googleapis.com', 'identitytoolkit.googleapis.com', `--project=${project}`);

  const cleanup = `${JOB_IDENTITY}@${project}.iam.gserviceaccount.com`, scheduler = `${TRIGGER_IDENTITY}@${project}.iam.gserviceaccount.com`;
  const accounts = JSON.parse(gcloud('iam', 'service-accounts', 'list', `--project=${project}`, '--format=json'));
  for (const name of [JOB_IDENTITY, TRIGGER_IDENTITY]) {
    if (!accounts.some(account => account.email === `${name}@${project}.iam.gserviceaccount.com`)) gcloud('iam', 'service-accounts', 'create', name, `--project=${project}`);
  }
  const roleExists = gcloudSucceeds('iam', 'roles', 'describe', ROLE, `--project=${project}`);
  gcloud('iam', 'roles', roleExists ? 'update' : 'create', ROLE, `--project=${project}`, '--title=Anonymous user cleanup',
    '--description=Lists and deletes Firebase Auth users; used only by the anonymous user cleanup job.',
    `--permissions=${PERMISSIONS.join(',')}`, '--stage=GA', '--quiet');
  gcloud('projects', 'add-iam-policy-binding', project, `--member=serviceAccount:${cleanup}`, `--role=projects/${project}/roles/${ROLE}`, '--condition=None', '--quiet');

  const jobEnv = `GCP_PROJECT_ID=${project},FIREBASE_PROJECT_ID=${project},PROTECTION_ENV=${protectionEnv}`;
  gcloud('run', 'jobs', 'deploy', JOB, `--project=${project}`, `--region=${region}`, `--image=${image}`, `--service-account=${cleanup}`,
    `--set-env-vars=${jobEnv}`, '--command=node', `--args=/workspace/scripts/anonymous-cleanup.js,--inactive-days,${DEFAULT_INACTIVE_DAYS}`,
    '--tasks=1', '--parallelism=1', '--max-retries=0', '--task-timeout=900s', '--memory=512Mi', '--cpu=1', '--quiet');
  gcloud('run', 'jobs', 'add-iam-policy-binding', JOB, `--project=${project}`, `--region=${region}`, `--member=serviceAccount:${scheduler}`, '--role=roles/run.invoker');
  const schedulers = JSON.parse(gcloud('scheduler', 'jobs', 'list', `--project=${project}`, `--location=${region}`, '--format=json'));
  const schedulerExists = schedulers.some(job => job.name.endsWith(`/${JOB}`));
  gcloud('scheduler', 'jobs', schedulerExists ? 'update' : 'create', 'http', JOB, `--project=${project}`, `--location=${region}`,
    `--schedule=${SCHEDULE}`, '--time-zone=Etc/UTC', `--uri=https://run.googleapis.com/v2/projects/${project}/locations/${region}/jobs/${JOB}:run`,
    '--http-method=POST', `--oauth-service-account-email=${scheduler}`, '--oauth-token-scope=https://www.googleapis.com/auth/cloud-platform',
    '--message-body={}', '--attempt-deadline=60s', '--max-retry-attempts=0');
  console.log(`Anonymous user cleanup provisioned in ${project}; it runs daily at 04:17 UTC. Before the first run, check it with: `
    + `gcloud run jobs execute ${JOB} --project=${project} --region=${region} --wait `
    + `--args=/workspace/scripts/anonymous-cleanup.js,--dry-run`);
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { JOB, JOB_IDENTITY, TRIGGER_IDENTITY, PERMISSIONS, ROLE, SCHEDULE, settings };
