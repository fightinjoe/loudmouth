#!/usr/bin/env node
'use strict';
// Deletes Firebase anonymous users that nobody has used for INACTIVE_DAYS. The Cloud Run Job
// translation-api-anonymous-cleanup runs it daily (scripts/provision-anonymous-cleanup.js); an
// operator can run it by hand, with --dry-run to count without deleting:
//
//   scripts/deploy-env.sh staging node scripts/anonymous-cleanup.js --dry-run
//
// An anonymous user only carries the per-caller daily allowance: the library lives on the device,
// and subscriptions are proven by the app stores. A deleted user's next generation signs in as a new
// anonymous user (web/app/src/js/api-identity.ts). Logs carry counts only, never user IDs.
const { createRequire } = require('node:module');
const path = require('node:path');
const apiRequire = createRequire(path.join(__dirname, '../src/package.json'));

const DEFAULT_INACTIVE_DAYS = 30;
const DAY_MS = 86_400_000;
const PAGE_SIZE = 1000;
// deleteUsers accepts at most 1,000 IDs a call and is rate limited, so batches are spaced out.
const DELETE_BATCH = 1000;
const DELETE_SPACING_MS = 1000;
// Bounds one run; a larger backlog is worked off over the following days.
const MAX_DELETIONS_PER_RUN = 20_000;

/** An argument or configuration mistake; its message is fixed text that never echoes input. */
class UsageError extends Error {}

function parseArguments(argv) {
  const options = { dryRun: false, inactiveDays: DEFAULT_INACTIVE_DAYS };
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (seen.has(key)) throw new UsageError('Repeated argument.');
    seen.add(key);
    if (key === '--dry-run') options.dryRun = true;
    else if (key === '--inactive-days') {
      const value = argv[++i];
      if (!/^[1-9]\d*$/.test(value ?? '')) throw new UsageError('--inactive-days needs a positive whole number of days.');
      options.inactiveDays = Number(value);
    } else throw new UsageError('Use [--dry-run] [--inactive-days N].');
  }
  return options;
}

/** Only users with no sign-in method of their own: no provider, email or phone number. */
function isAnonymous(user) {
  return (user.providerData?.length ?? 0) === 0 && !user.email && !user.phoneNumber;
}

/** The last time the user signed in or refreshed a token, else when it was created. */
function lastUsed(user) {
  const times = [user.metadata?.lastRefreshTime, user.metadata?.lastSignInTime, user.metadata?.creationTime]
    .map(value => (value ? Date.parse(value) : NaN))
    .filter(Number.isFinite);
  return times.length ? Math.max(...times) : NaN;
}

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/**
 * Lists every user, then deletes anonymous users last used before the cutoff. A user with no
 * readable time is kept.
 */
async function cleanup({ auth, now = Date.now(), inactiveDays = DEFAULT_INACTIVE_DAYS, dryRun = false,
  maxDeletions = MAX_DELETIONS_PER_RUN, sleep = wait }) {
  const cutoff = now - inactiveDays * DAY_MS;
  const result = { examined: 0, anonymous: 0, inactive: 0, deleted: 0, failed: 0, limited: false };
  const candidates = [];
  let pageToken;
  do {
    const page = await auth.listUsers(PAGE_SIZE, pageToken);
    for (const user of page.users) {
      result.examined += 1;
      if (!isAnonymous(user)) continue;
      result.anonymous += 1;
      const used = lastUsed(user);
      if (!Number.isFinite(used) || used >= cutoff) continue;
      result.inactive += 1;
      if (candidates.length < maxDeletions) candidates.push(user.uid);
      else result.limited = true;
    }
    pageToken = page.pageToken;
  } while (pageToken);
  if (!dryRun) {
    for (let start = 0; start < candidates.length; start += DELETE_BATCH) {
      if (start > 0) await sleep(DELETE_SPACING_MS);
      const outcome = await auth.deleteUsers(candidates.slice(start, start + DELETE_BATCH));
      result.deleted += outcome.successCount;
      result.failed += outcome.failureCount;
    }
  }
  return { ...result, cutoff: new Date(cutoff).toISOString(), inactiveDays, dryRun };
}

async function main(argv = process.argv.slice(2), environment = process.env) {
  const options = parseArguments(argv);
  const projectId = environment.GCP_PROJECT_ID;
  if (typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projectId)) {
    throw new UsageError('GCP_PROJECT_ID must explicitly select the target project.');
  }
  if (environment.FIREBASE_PROJECT_ID && environment.FIREBASE_PROJECT_ID !== projectId) throw new UsageError('Firebase and GCP project IDs must match.');
  const emulator = environment.FIREBASE_AUTH_EMULATOR_HOST;
  if (emulator && !projectId.startsWith('demo-')) throw new UsageError('The Auth emulator requires a demo project.');
  if (!emulator && projectId.startsWith('demo-')) throw new UsageError('Demo projects require the Auth emulator.');
  const { initializeApp, applicationDefault, deleteApp } = apiRequire('firebase-admin/app');
  const { getAuth } = apiRequire('firebase-admin/auth');
  const app = initializeApp({ projectId, ...(emulator ? {} : { credential: applicationDefault() }) }, 'anonymous-cleanup');
  try {
    const result = await cleanup({ auth: getAuth(app), ...options });
    console.log(JSON.stringify({ event: 'anonymous_cleanup', projectId, ...result }));
    if (result.failed > 0) process.exitCode = 1;
  } finally {
    await deleteApp(app);
  }
}

if (require.main === module) {
  main().catch(error => {
    // SDK errors may contain infrastructure detail; emit a category only.
    console.error(JSON.stringify({ event: 'anonymous_cleanup_failure',
      code: typeof error.code === 'string' && /^[a-z0-9/_-]+$/i.test(error.code) ? error.code : 'CLEANUP_FAILED',
      ...(error instanceof UsageError ? { error: error.message } : {}) }));
    process.exitCode = 1;
  });
}

module.exports = { cleanup, isAnonymous, lastUsed, parseArguments, DEFAULT_INACTIVE_DAYS, MAX_DELETIONS_PER_RUN };
