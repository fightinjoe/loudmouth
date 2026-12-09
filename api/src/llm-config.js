'use strict';

const { callGenAI, callGenAIFlash } = require('./llms/genai');
const { callDeepSeek, callOpenRouterGemini } = require('./llms/openrouter');

const DEFAULT_BACKEND = 'gemini-3.5-flash-lite';
const OPENROUTER_GEMINI_BACKEND = 'openrouter-gemini-3.5-flash-lite';

const LLM_REGISTRY = Object.freeze({
  [DEFAULT_BACKEND]: callGenAI,
  [OPENROUTER_GEMINI_BACKEND]: callOpenRouterGemini,
  'deepseek-v4.1-flash': callDeepSeek,
  'g-flash': callGenAIFlash,
});

// Gemini through OpenRouter is for simple local testing without a GCP project. Staging, production and
// verified development mode call Gemini on Vertex, so the value only starts in local mode.
function localOnly(name, variable) {
  if (name === OPENROUTER_GEMINI_BACKEND && process.env.PROTECTION_ENV !== 'local') {
    throw new Error(`${variable}=${name} is for local development only (PROTECTION_ENV=local)`);
  }
  return name;
}

function getBackendName() {
  // Renamed 2026-12-08; a leftover setting would otherwise be ignored without notice.
  if (process.env.LLM_BACKEND !== undefined) throw new Error('LLM_BACKEND was renamed to LLM_BACKEND_DEFAULT');
  const name = process.env.LLM_BACKEND_DEFAULT ?? DEFAULT_BACKEND;
  const accepted = Object.keys(LLM_REGISTRY).filter(name => name !== 'deepseek-v4.1-flash');
  if (!accepted.includes(name)) {
    throw new Error(
      `Invalid LLM_BACKEND_DEFAULT: ${name}. Expected one of: ${accepted.join(', ')}`,
    );
  }
  return localOnly(name, 'LLM_BACKEND_DEFAULT');
}

function getPhrasebookGenerationBackendName() {
  const name = process.env.PHRASEBOOK_GENERATION_BACKEND ?? 'deepseek-v4.1-flash';
  const accepted = ['deepseek-v4.1-flash', DEFAULT_BACKEND, OPENROUTER_GEMINI_BACKEND];
  if (!accepted.includes(name)) {
    throw new Error(`Invalid PHRASEBOOK_GENERATION_BACKEND: ${name}. Expected one of: ${accepted.join(', ')}`);
  }
  return localOnly(name, 'PHRASEBOOK_GENERATION_BACKEND');
}

// English generation moves a topic to Gemini 3.5 Flash Lite when DeepSeek reports a rate limit, on the
// route the other text endpoints use (Vertex directly, or through OpenRouter). Gemini has no fallback.
function getPhrasebookGenerationFallbackBackendName(primary = getPhrasebookGenerationBackendName()) {
  if (primary !== 'deepseek-v4.1-flash') return null;
  return getBackendName() === OPENROUTER_GEMINI_BACKEND ? OPENROUTER_GEMINI_BACKEND : DEFAULT_BACKEND;
}

module.exports = {
  getBackendName,
  getPhrasebookGenerationBackendName,
  getPhrasebookGenerationFallbackBackendName,
  LLM_REGISTRY,
};
