#!/usr/bin/env node
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function required(env, key) {
  const value = env[key];
  if (!value || value !== value.trim()) throw new Error(`${key} must be explicitly configured`);
  return value;
}
function configuration(env = process.env) {
  const project = required(env, 'GCP_PROJECT_ID');
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) || project.startsWith('demo-')) throw new Error('A real explicit GCP_PROJECT_ID is required for deployment');
  if (required(env, 'FIREBASE_PROJECT_ID') !== project) throw new Error('Firebase and GCP project must match');
  const protectionEnv = required(env, 'PROTECTION_ENV');
  if (!['staging', 'production'].includes(protectionEnv)) throw new Error('Deployment requires staging or production');
  for (const [key, value] of Object.entries(env)) {
    if (value && (/EMULATOR|APP_CHECK_DEBUG|APPCHECK_DEBUG/.test(key))) throw new Error(`Deployment forbids ${key}`);
  }
  const appIds = required(env, 'APP_CHECK_APP_IDS').split(',');
  if (appIds.some(id => !/^1:[0-9]+:(web|ios):[a-zA-Z0-9]+$/.test(id))) throw new Error('APP_CHECK_APP_IDS must contain exact registered Firebase app IDs');
  const origins = required(env, 'CORS_ALLOWED_ORIGINS').split(',');
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin || url.protocol !== 'https:' || /^(localhost|127\.|\[::1\])/.test(url.hostname) || url.hostname.endsWith('.localhost')) throw new Error('CORS_ALLOWED_ORIGINS requires exact non-local HTTPS origins');
  }
  const verified = required(env, 'PRICING_VERIFIED_AT');
  const timestamp = Date.parse(verified);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(verified) || !Number.isFinite(timestamp) || timestamp > Date.now() || Date.now() >= timestamp + 30 * 86400000) throw new Error('PRICING_VERIFIED_AT must be verified UTC pricing less than 30 days old');
  if (env.IMAGE_RESERVE_MICROS && (!/^[1-9]\d*$/.test(env.IMAGE_RESERVE_MICROS) || !Number.isSafeInteger(Number(env.IMAGE_RESERVE_MICROS)))) throw new Error('IMAGE_RESERVE_MICROS must be a verified positive safe integer');
  if (required(env, 'SECURITY_REVIEW_APPROVED') !== 'true') throw new Error('Complete IAM/hostname/ancestor audit and explicitly approve SECURITY_REVIEW_APPROVED=true');
  required(env, 'FIRESTORE_LOCATION');
  if (env.LLM_BACKEND !== undefined) throw new Error('LLM_BACKEND was renamed to LLM_BACKEND_DEFAULT');
  const runtime = {
    NODE_ENV: 'production',
    GCP_PROJECT_ID: project, FIREBASE_PROJECT_ID: project,
    GCP_LOCATION: env.GCP_LOCATION || 'us-central1',
    GCP_VERTEX_LOCATION: env.GCP_VERTEX_LOCATION || 'global',
    LLM_BACKEND_DEFAULT: env.LLM_BACKEND_DEFAULT || 'gemini-3.5-flash-lite',
    PHRASEBOOK_GENERATION_BACKEND: env.PHRASEBOOK_GENERATION_BACKEND || 'deepseek-v4.1-flash',
    PROTECTION_ENV: protectionEnv, APP_CHECK_APP_IDS: appIds.join(','),
    CORS_ALLOWED_ORIGINS: origins.join(','), PRICING_VERIFIED_AT: verified,
  };
  // openrouter-gemini-3.5-flash-lite is for local development only (src/llm-config.js).
  if (!['gemini-3.5-flash-lite', 'g-flash'].includes(runtime.LLM_BACKEND_DEFAULT)) throw new Error('Unsupported LLM_BACKEND_DEFAULT for deployment');
  if (!['gemini-3.5-flash-lite', 'deepseek-v4.1-flash'].includes(runtime.PHRASEBOOK_GENERATION_BACKEND)) throw new Error('Unsupported PHRASEBOOK_GENERATION_BACKEND for deployment');
  if (env.IMAGE_RESERVE_MICROS) runtime.IMAGE_RESERVE_MICROS = env.IMAGE_RESERVE_MICROS;
  if (env.RELEASE_COMMIT) {
    if (!/^[0-9a-f]{40}(-dirty)?$/.test(env.RELEASE_COMMIT)) throw new Error('RELEASE_COMMIT must be a full commit hash');
    runtime.RELEASE_COMMIT = env.RELEASE_COMMIT;
  }
  return runtime;
}
// The project's `environment` label must name the PROTECTION_ENV being deployed, so a
// staging configuration can never be applied to the production project or the reverse.
function checkProjectEnvironment(project, protectionEnv) {
  const label = project?.labels?.environment;
  if (label !== protectionEnv) {
    throw new Error(`Project ${project?.projectId} is labeled environment=${label ?? '(none)'}, not ${protectionEnv}; label the project before deploying`);
  }
}
function describeProject(projectId) {
  return JSON.parse(execFileSync('gcloud', ['projects', 'describe', projectId, '--format=json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
}
// The web build's registration inputs must belong to this environment: its project, one of its
// allowlisted app IDs, and a WEB_URL the API accepts as an origin. VITE_API_URL comes from the gateway.
function webConfiguration(env = process.env) {
  const config = configuration(env);
  const web = Object.fromEntries(['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID', 'VITE_RECAPTCHA_ENTERPRISE_SITE_KEY', 'WEB_URL'].map(key => [key, required(env, key)]));
  if (web.VITE_FIREBASE_PROJECT_ID !== config.GCP_PROJECT_ID) throw new Error('VITE_FIREBASE_PROJECT_ID must be this environment\'s project');
  if (!config.APP_CHECK_APP_IDS.split(',').includes(web.VITE_FIREBASE_APP_ID)) throw new Error('VITE_FIREBASE_APP_ID must be one of APP_CHECK_APP_IDS');
  if (!config.CORS_ALLOWED_ORIGINS.split(',').includes(web.WEB_URL)) throw new Error('WEB_URL must be one of CORS_ALLOWED_ORIGINS');
  return web;
}
if (require.main === module) {
  try {
    const config = configuration();
    if (process.argv[2] === 'env') fs.writeFileSync(process.argv[3], JSON.stringify(config), { mode: 0o600 });
    else if (process.argv[2] === 'environment') checkProjectEnvironment(describeProject(config.GCP_PROJECT_ID), config.PROTECTION_ENV);
    else if (process.argv[2] === 'web') webConfiguration();
    else if (process.argv[2] === 'gateway') {
      const url = new URL(process.argv[3]);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.run.app') || url.origin !== process.argv[3]) throw new Error('Expected canonical HTTPS Cloud Run URL');
      const template = fs.readFileSync(path.join(__dirname, '../config/api-gateway.yaml'), 'utf8');
      fs.writeFileSync(process.argv[4], template.replaceAll('https://YOUR_CLOUD_RUN_URL', url.origin).replaceAll('YOUR_FIREBASE_PROJECT_ID', config.FIREBASE_PROJECT_ID), { mode: 0o600 });
    } else if (process.argv[2] !== 'validate') throw new Error('Usage: deployment-config.js validate | environment | web | env FILE | gateway URL FILE');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { configuration, webConfiguration, checkProjectEnvironment, describeProject };
