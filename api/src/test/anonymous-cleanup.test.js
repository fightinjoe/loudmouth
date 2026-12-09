'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup, isAnonymous, lastUsed, parseArguments } = require('../../scripts/anonymous-cleanup');

const NOW = Date.parse('2026-12-08T12:00:00Z');
const daysAgo = days => new Date(NOW - days * 86_400_000).toUTCString();

function user(uid, { created = 60, signedIn = created, refreshed = null, providers = [], email, phoneNumber } = {}) {
  return {
    uid, providerData: providers, email, phoneNumber,
    metadata: { creationTime: daysAgo(created), lastSignInTime: daysAgo(signedIn), lastRefreshTime: refreshed === null ? null : daysAgo(refreshed) },
  };
}

function fakeAuth(users, { pageSize = 2, failures = 0 } = {}) {
  const deletedBatches = [];
  return {
    deletedBatches,
    async listUsers(max, pageToken) {
      const start = pageToken ? Number(pageToken) : 0;
      const end = Math.min(start + Math.min(max, pageSize), users.length);
      return { users: users.slice(start, end), ...(end < users.length ? { pageToken: String(end) } : {}) };
    },
    async deleteUsers(uids) {
      deletedBatches.push(uids);
      const failureCount = Math.min(failures, uids.length);
      return { successCount: uids.length - failureCount, failureCount, errors: [] };
    },
  };
}

test('deletes only anonymous users unused for 30 days, across pages', async () => {
  const auth = fakeAuth([
    user('stale', { created: 90, refreshed: 31 }),
    user('recent-refresh', { created: 90, refreshed: 2 }),
    user('recent-sign-in', { created: 90, signedIn: 5 }),
    user('new', { created: 3 }),
    user('stale-no-refresh', { created: 45 }),
    user('linked', { created: 90, providers: [{ providerId: 'google.com' }] }),
    user('email', { created: 90, email: 'a@example.com' }),
  ]);
  const result = await cleanup({ auth, now: NOW, sleep: async () => {} });
  assert.deepEqual(auth.deletedBatches, [['stale', 'stale-no-refresh']]);
  assert.deepEqual({ ...result, cutoff: undefined }, {
    examined: 7, anonymous: 5, inactive: 2, deleted: 2, failed: 0, limited: false,
    cutoff: undefined, inactiveDays: 30, dryRun: false,
  });
  assert.equal(result.cutoff, '2026-11-08T12:00:00.000Z');
});

test('a dry run counts without deleting', async () => {
  const auth = fakeAuth([user('stale', { created: 90 })]);
  const result = await cleanup({ auth, now: NOW, dryRun: true });
  assert.deepEqual(auth.deletedBatches, []);
  assert.equal(result.inactive, 1);
  assert.equal(result.deleted, 0);
});

test('bounds one run and reports failures', async () => {
  const users = Array.from({ length: 5 }, (_, i) => user(`u${i}`, { created: 90 }));
  const auth = fakeAuth(users, { pageSize: 1000, failures: 1 });
  const pauses = [];
  const result = await cleanup({ auth, now: NOW, maxDeletions: 3, sleep: async ms => { pauses.push(ms); } });
  assert.deepEqual(auth.deletedBatches, [['u0', 'u1', 'u2']]);
  assert.deepEqual(pauses, []);
  assert.equal(result.inactive, 5);
  assert.equal(result.limited, true);
  assert.equal(result.deleted, 2);
  assert.equal(result.failed, 1);
});

test('keeps a user with no readable time', async () => {
  const auth = fakeAuth([{ uid: 'unknown', providerData: [], metadata: {} }]);
  const result = await cleanup({ auth, now: NOW, sleep: async () => {} });
  assert.deepEqual(auth.deletedBatches, []);
  assert.equal(result.anonymous, 1);
  assert.equal(result.inactive, 0);
});

test('treats only users without providers, email or phone as anonymous', () => {
  assert.equal(isAnonymous({ providerData: [] }), true);
  assert.equal(isAnonymous({ providerData: [], phoneNumber: '+15550100' }), false);
  assert.equal(isAnonymous({ providerData: [{ providerId: 'apple.com' }] }), false);
  assert.equal(lastUsed(user('x', { created: 40, signedIn: 40, refreshed: 10 })), NOW - 10 * 86_400_000);
});

test('accepts only a dry run and a positive number of inactive days', () => {
  assert.deepEqual(parseArguments([]), { dryRun: false, inactiveDays: 30 });
  assert.deepEqual(parseArguments(['--dry-run', '--inactive-days', '45']), { dryRun: true, inactiveDays: 45 });
  for (const argv of [['--inactive-days'], ['--inactive-days', '0'], ['--inactive-days', '1.5'], ['--force'], ['--dry-run', '--dry-run']]) {
    assert.throws(() => parseArguments(argv));
  }
});

test('splits deletions into batches of 1,000 spaced one second apart', async () => {
  const users = Array.from({ length: 1001 }, (_, i) => user(`u${i}`, { created: 90 }));
  const auth = fakeAuth(users, { pageSize: 1000 });
  const pauses = [];
  const result = await cleanup({ auth, now: NOW, sleep: async ms => { pauses.push(ms); } });
  assert.deepEqual(auth.deletedBatches.map(batch => batch.length), [1000, 1]);
  assert.deepEqual(pauses, [1000]);
  assert.equal(result.deleted, 1001);
});

test('provisioning grants only reading and deleting Auth users, from a pinned image, and monitoring alerts on failures', () => {
  const { JOB_IDENTITY, TRIGGER_IDENTITY, PERMISSIONS, settings } = require('../../scripts/provision-anonymous-cleanup');
  assert.deepEqual(PERMISSIONS, ['firebaseauth.users.get', 'firebaseauth.users.delete']);
  // Service account IDs: 6 to 30 lowercase letters, digits and hyphens. The retired monitor's scheduler
  // identity is deleted by monitoring provisioning, so the job has its own.
  for (const id of [JOB_IDENTITY, TRIGGER_IDENTITY]) assert.match(id, /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
  assert.notEqual(TRIGGER_IDENTITY, 'translation-api-scheduler');
  const env = { GCP_PROJECT_ID: 'daw-loudmouth-staging', FIREBASE_PROJECT_ID: 'daw-loudmouth-staging', PROTECTION_ENV: 'staging',
    GCP_LOCATION: 'us-central1', CLEANUP_IMAGE: `us-central1-docker.pkg.dev/p/r/monitor@sha256:${'a'.repeat(64)}` };
  assert.equal(settings(env).image, env.CLEANUP_IMAGE);
  assert.throws(() => settings({ ...env, CLEANUP_IMAGE: 'us-central1-docker.pkg.dev/p/r/monitor:latest' }), /immutable/);
  assert.throws(() => settings({ ...env, FIREBASE_PROJECT_ID: 'other-project' }), /must match/);
  assert.throws(() => settings({ ...env, PROTECTION_ENV: 'development' }), /staging or production/);
  const { ALERTS } = require('../../scripts/provision-protection-monitoring');
  const [, filter] = ALERTS.find(([title]) => title === 'Anonymous user cleanup failed');
  assert.match(filter, /anonymous_cleanup_failure/);
  assert.match(filter, /jsonPayload\.failed>0/);
});
