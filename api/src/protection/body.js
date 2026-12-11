'use strict';

const { failure } = require('./identity');

// Largest accepted request body per route, in bytes as received. Each bounded route allows about
// twice its largest field-valid body written with 3-byte characters, so that even a body whose every
// character is escaped (6 bytes) passes to field validation. /phrase-breakdown fields do not bound
// its total size, so it keeps the overall 64 KiB maximum.
const BODY_LIMITS = Object.freeze({
  '/phrasebook-title': 2 * 1024,
  '/context': 2 * 1024,
  '/phrasebook-image': 8 * 1024,
  '/topics': 32 * 1024,
  '/phrasebook': 32 * 1024,
  '/phrase-breakdown': 64 * 1024,
});
const BODY_READ_TIMEOUT_MS = 10_000;

function tooLarge() {
  return failure(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
}
function unsupported(message) {
  return failure(415, 'UNSUPPORTED_MEDIA_TYPE', message);
}

function headerValue(req, name) {
  const value = req.headers?.[name];
  return typeof value === 'string' ? value : '';
}

// Rejects from the headers alone, before any body byte is read: a content encoding, a non-JSON
// type or a charset other than UTF-8 (415), or a declared length above the route limit (413).
function checkBodyHeaders(req, limit) {
  const encoding = headerValue(req, 'content-encoding').trim().toLowerCase();
  if (encoding && encoding !== 'identity') throw unsupported('Content encoding is not supported.');
  const type = /^application\/json\s*(?:;(.*))?$/i.exec(headerValue(req, 'content-type').trim());
  if (!type) throw unsupported('JSON content is required.');
  const charset = /(?:^|;)\s*charset\s*=\s*"?([^";\s]*)"?/i.exec(type[1] || '');
  if (charset && !/^utf-?8$/i.test(charset[1])) throw unsupported('JSON must be UTF-8.');
  const declared = headerValue(req, 'content-length');
  if (declared && Number(declared) > limit) throw tooLarge();
}

// Reads the body as it arrives and stops at `limit` bytes; the caller closes the connection on
// rejection, so the rest of an oversize body is never read.
function readBody(req, limit, timeoutMs = BODY_READ_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    let timer;
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('close', onClose);
      if (error) {
        req.pause?.();
        reject(error);
      } else {
        resolve(value);
      }
    }
    function onData(chunk) {
      size += chunk.length;
      if (size > limit) finish(tooLarge());
      else chunks.push(chunk);
    }
    function onEnd() { finish(null, Buffer.concat(chunks, size)); }
    function onError() { finish(failure(400, 'INVALID_REQUEST', 'The request body was not received.')); }
    function onClose() { onError(); }
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => finish(failure(408, 'REQUEST_TIMEOUT', 'Request body timed out.')), timeoutMs);
    }
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('close', onClose);
  });
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

// Returns the parsed JSON value. Invalid UTF-8, malformed JSON and an empty body are 400.
async function readJsonBody(req, limit, timeoutMs = BODY_READ_TIMEOUT_MS) {
  checkBodyHeaders(req, limit);
  const bytes = await readBody(req, limit, timeoutMs);
  try {
    return JSON.parse(utf8.decode(bytes));
  } catch {
    throw failure(400, 'INVALID_REQUEST', 'The request body is not valid JSON.');
  }
}

module.exports = { BODY_LIMITS, BODY_READ_TIMEOUT_MS, checkBodyHeaders, readJsonBody };
