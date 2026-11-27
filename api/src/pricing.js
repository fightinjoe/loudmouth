/**
 * Per-model LLM pricing and cost computation.
 *
 * The wrappers in src/llms/*.js report the exact model string they called (their
 * `model` field) plus token `usage`. This module turns that into a USD cost.
 *
 * Rates are USD per 1,000,000 tokens. Any model missing here, or with a null
 * rate, yields `costUsd: null`: tokens are still reported.
 */

const PRICING = {
  // model string (from src/llms/*.js) : { inputPer1M, outputPer1M } in USD / 1M tokens
  'gemini-3.5-flash-lite':      { inputPer1M: 0.3, outputPer1M: 2.5 },
  // The routing cap (`max_price` in src/llms/openrouter.js): no provider can charge more. Actual
  // charges are usually lower and settle from OpenRouter's reported cost.
  'deepseek/deepseek-v4.1-flash': { inputPer1M: 0.25, outputPer1M: 0.9 },
  // Promotional standard rates through 2026-12-31; update for 2027 pricing.
  'gemini-3.8-flash':           { inputPer1M: 0.75, outputPer1M: 3.75 },
  'gpt-5.6-luna':               { inputPer1M: 0.2, outputPer1M: 1.2 },
  'claude-haiku-4-5-20251001':  { inputPer1M: 1, outputPer1M: 5 },
};

/**
 * Pure cost math: applies explicit per-1M rates to a token count.
 *
 * @param {{ inputTokens?: number, outputTokens?: number }} usage
 * @param {{ inputPer1M?: number|null, outputPer1M?: number|null }} rates
 * @returns {number|null} USD cost, or null when either rate is unset.
 */
function costFromRates({ inputTokens = 0, outputTokens = 0 } = {}, { inputPer1M, outputPer1M } = {}) {
  if (inputPer1M == null || outputPer1M == null) return null;
  return (inputTokens * inputPer1M + outputTokens * outputPer1M) / 1e6;
}

/**
 * Looks up a model's rates in PRICING and computes its cost.
 *
 * @param {string} model
 * @param {{ inputTokens?: number, outputTokens?: number }} usage
 * @returns {number|null} USD cost, or null when the model has no configured rate.
 */
function computeCostUsd(model, usage) {
  return costFromRates(usage, PRICING[model] || {});
}

/**
 * Builds the `usage` block surfaced in the HTTP response body (and logged).
 *
 * @param {string} model
 * @param {{ inputTokens?: number, outputTokens?: number }} usage
 * @param {number} durationMs elapsed LLM execution time in milliseconds
 * @returns {{ model: string, inputTokens: number, outputTokens: number, totalTokens: number, costUsd: number|null, durationMs: number }}
 */
function buildUsageReport(model, usage = {}, durationMs = 0) {
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  return {
    model,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    costUsd: Number.isFinite(usage.inputTokens) && usage.inputTokens >= 0
      && Number.isFinite(usage.outputTokens) && usage.outputTokens >= 0
      ? computeCostUsd(model, usage) : null,
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0,
  };
}

module.exports = { PRICING, costFromRates, computeCostUsd, buildUsageReport };
