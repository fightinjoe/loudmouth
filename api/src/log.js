'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

/**
 * Structured API logs. Each event is one JSON line so Cloud Run stores it as a
 * queryable `jsonPayload` (for example `jsonPayload.event="usage"`) with the
 * given severity, rather than one text entry per printed line. Events inside
 * `withRequest` carry that request's fields (its `requestId`), so per-request
 * and per-topic reports can group them.
 *
 * Events never carry content: no learner text (seeds, answers, phrases), no
 * provider output, no error messages or stacks (they can quote either), no
 * tokens. Log lengths and the fixed fields from `errorFields` instead.
 */
const requestContext = new AsyncLocalStorage();

function write(method, severity, fields) {
  console[method](JSON.stringify({ severity, ...requestContext.getStore(), ...fields }));
}

const ERROR_KINDS = new Set([
  'invalid_json', 'schema', 'incomplete', 'unusable_sections', 'timeout', 'cancelled', 'rate_limited', 'provider_error',
]);
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_CODE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * The loggable description of an error, without its message or stack.
 * `errorKind` is the error's own `errorKind` when it names a known kind, then
 * `incomplete` for a completed but unusable provider reply, `invalid_json` for
 * a raw `JSON.parse` failure, else `fallbackKind`. `errorName` is the error
 * class; `providerCode` is a provider's short error code. Both are dropped when
 * they do not look like identifiers, so a provider cannot put text in them.
 */
function errorFields(error, fallbackKind = 'provider_error') {
  const kind = ERROR_KINDS.has(error?.errorKind) ? error.errorKind
    : error?.incomplete ? 'incomplete'
      : error instanceof SyntaxError ? 'invalid_json' : fallbackKind;
  const name = error?.constructor?.name !== 'Error' && error?.constructor?.name ? error.constructor.name : error?.name;
  const code = error?.code;
  return {
    errorKind: ERROR_KINDS.has(kind) ? kind : 'provider_error',
    ...(typeof name === 'string' && SAFE_NAME.test(name) ? { errorName: name } : {}),
    ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
    ...((typeof code === 'string' && SAFE_CODE.test(code)) || Number.isInteger(code) ? { providerCode: code } : {}),
  };
}

/** UTF-8 size of provider output, logged instead of the text. */
const byteLength = text => (typeof text === 'string' ? Buffer.byteLength(text) : undefined);

module.exports = {
  info: fields => write('log', 'INFO', fields),
  warn: fields => write('warn', 'WARNING', fields),
  error: fields => write('error', 'ERROR', fields),
  withRequest: (fields, callback) => requestContext.run(fields, callback),
  errorFields,
  byteLength,
};
