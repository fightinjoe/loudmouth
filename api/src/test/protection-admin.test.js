'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseArguments } = require('../../scripts/protection-admin');

test('clear-overshoot requires exactly one evidence argument', () => {
  assert.deepEqual(parseArguments(['clear-overshoot', '--evidence', 'Provider bill reviewed by the owner.']),
    { command: 'clear-overshoot', options: { '--evidence': 'Provider bill reviewed by the owner.' } });
  assert.throws(() => parseArguments(['clear-overshoot']), /requires explicit evidence/);
  assert.throws(() => parseArguments(['clear-overshoot', '--evidence']), /Missing or repeated/);
  assert.throws(() => parseArguments(['clear-overshoot', '--evidence', 'a', '--evidence', 'b']), /Missing or repeated/);
  assert.throws(() => parseArguments(['clear-overshoot', '--terminal-evidence', 'text']), /Unsupported/);
});

test('apply-limits takes no arguments', () => {
  assert.deepEqual(parseArguments(['apply-limits']), { command: 'apply-limits', options: {} });
  assert.throws(() => parseArguments(['apply-limits', '--monthly', '50']), /Unsupported/);
});

test('reconcile and status keep their arguments', () => {
  assert.deepEqual(parseArguments(['reconcile', '--reservation', 'id-1', '--terminal-evidence', 'Provider log shows the end.']).options,
    { '--reservation': 'id-1', '--terminal-evidence': 'Provider log shows the end.' });
  assert.throws(() => parseArguments(['reconcile', '--reservation', 'id-1', '--evidence', 'text']), /Unsupported/);
  assert.deepEqual(parseArguments(['status']), { command: 'status', options: {} });
  // The minute monitor was retired on 2026-12-08: the API logs budget use on each admission.
  assert.throws(() => parseArguments(['status', '--monitor']), /Unsupported/);
  assert.throws(() => parseArguments(['reset']), /Use init/);
});
