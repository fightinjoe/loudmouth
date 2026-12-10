'use strict';

const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

// Fifteen minutes covers a learner answering /context questions before artwork starts.
const ARTWORK_TOKEN_TTL_SECONDS = 900;
const TOKEN_PATTERN = /^(\d{10,12})\.([A-Za-z0-9_-]{43})$/;
const KEY_PURPOSE = 'hatchphrase:artwork-token:v1';

let fallbackKey;

function signingKey(secret) {
  if (secret) return createHmac('sha256', secret).update(KEY_PURPOSE).digest();
  const configured = process.env.ARTWORK_SIGNING_SECRET || process.env.OPENROUTER_API_KEY;
  if (configured) return createHmac('sha256', configured).update(KEY_PURPOSE).digest();
  fallbackKey ||= randomBytes(32);
  return fallbackKey;
}

function digest(stamps, exp, secret) {
  return createHmac('sha256', signingKey(secret))
    .update(JSON.stringify({ exp, stamps }))
    .digest();
}

/** Signs the eight /context stamp subjects so /phrasebook-image can verify they came from /context. */
function signArtworkToken(stamps, { now = Date.now(), ttlSeconds = ARTWORK_TOKEN_TTL_SECONDS, secret } = {}) {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const mac = digest(stamps, exp, secret).toString('base64url');
  return `${exp}.${mac}`;
}

/** Verifies an unexpired HMAC artwork token against the submitted stamp subjects. */
function verifyArtworkToken(token, stamps, { now = Date.now(), secret } = {}) {
  if (typeof token !== 'string') return false;
  const match = TOKEN_PATTERN.exec(token);
  if (!match) return false;
  const exp = Number(match[1]);
  const nowSec = Math.floor(now / 1000);
  if (!Number.isSafeInteger(exp) || exp < nowSec || exp > nowSec + ARTWORK_TOKEN_TTL_SECONDS + 60) {
    return false;
  }
  const actual = Buffer.from(match[2], 'base64url');
  const expected = digest(stamps, exp, secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

module.exports = { ARTWORK_TOKEN_TTL_SECONDS, signArtworkToken, verifyArtworkToken };
