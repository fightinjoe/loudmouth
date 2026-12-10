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
  // Vertex standard tier through OpenRouter (`OPENROUTER_GEMINI_ROUTING` in src/llms/openrouter.js);
  // replies carry OpenRouter's charge, which settlement and usage reports prefer.
  'google/gemini-3.5-flash-lite': { inputPer1M: 0.3, outputPer1M: 2.5 },
  // The routing cap (`max_price` in src/llms/openrouter.js): no provider can charge more. Actual
  // charges are usually lower and settle from OpenRouter's reported cost.
  'deepseek/deepseek-v4.1-flash': { inputPer1M: 0.25, outputPer1M: 0.9 },
  // Promotional standard rates through 2026-12-31; update for 2027 pricing.
  'gemini-3.8-flash':           { inputPer1M: 0.75, outputPer1M: 3.75 },
};

/**
 * Provider tokens one call may add around its measured input (`measureInput` in src/llms/bounds.js):
 * role markers, start and end tokens per message, and the provider's own rendering of the reply schema.
 */
const INPUT_FRAMING_TOKENS = 512;

/**
 * The most one text call can be billed, in micro-USD: its measured input bytes plus
 * INPUT_FRAMING_TOKENS at the input rate, plus its output-token cap at the output rate. A rate in
 * USD per million tokens is micro-USD per token. Admission (`buildWorkPlan` in
 * src/protection/policy.js) reserves it per billable call, and settlement charges it for a call
 * whose bill is unknown (`runWithWork` in src/protection/work.js).
 *
 * Why it is an upper bound:
 * - Input. Every configured model tokenizes UTF-8 text with byte-level BPE (DeepSeek) or
 *   SentencePiece with byte fallback (Gemini). Each token covers at least one byte, so
 *   n bytes are at most n tokens in any script: a CJK character is 3 bytes and at most 3 tokens, an
 *   emoji 4 bytes and at most 4. The measure is the JSON encoding of the instructions, the input and
 *   the reply schema, which adds key names and brackets and escapes quotes, backslashes and control
 *   characters into 2 to 6 bytes, so it is never smaller than the texts the provider tokenizes.
 *   Message framing is a few tokens per message; a provider that renders the reply schema into its
 *   own prompt text renders JSON that already averages more than 3 bytes per token, so the measured
 *   schema bytes leave room for it. INPUT_FRAMING_TOKENS covers the rest.
 * - Output, including hidden reasoning. The cap is sent with every call and bounds every billed
 *   output token: Gemini counts thinking tokens against maxOutputTokens (src/llms/genai.js adds
 *   thoughtsTokenCount to the output; through OpenRouter, max_tokens becomes that cap), and DeepSeek
 *   is called with reasoning disabled and max_tokens. This billing premise is checked with the prices
 *   (PRICING_VERIFIED_AT, docs/api/environment-setup.md#inventory-and-prerequisites).
 * - Rates. DeepSeek's rates are the OpenRouter `max_price` routing cap, so no provider charges more.
 *   Gemini through OpenRouter is pinned to Vertex's standard tier (`google-vertex/global`) and capped
 *   at its rate with `max_price`, so the dearer priority tier can never bill it.
 *
 * @param {{ inputBytes: number, maxOutputTokens: number, inputPer1M: number, outputPer1M: number }} call
 * @returns {number|null} integer micro-USD, or null when a value is missing or invalid.
 */
function callBoundMicros({ inputBytes, maxOutputTokens, inputPer1M, outputPer1M } = {}) {
  const counts = [inputBytes, maxOutputTokens].every(value => Number.isSafeInteger(value) && value >= 0);
  const rates = [inputPer1M, outputPer1M].every(value => Number.isFinite(value) && value >= 0);
  if (!counts || !rates) return null;
  const micros = Math.ceil((inputBytes + INPUT_FRAMING_TOKENS) * inputPer1M + maxOutputTokens * outputPer1M);
  return Number.isSafeInteger(micros) ? micros : null;
}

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
 * Builds the `usage` block surfaced in the HTTP response body (and logged). A provider-reported
 * charge (OpenRouter's `usage.cost`, as `costUsd`) wins over the price-table estimate.
 *
 * @param {string} model
 * @param {{ inputTokens?: number, outputTokens?: number, costUsd?: number }} usage
 * @param {number} durationMs elapsed LLM execution time in milliseconds
 * @returns {{ model: string, inputTokens: number, outputTokens: number, totalTokens: number, costUsd: number|null, durationMs: number }}
 */
function buildUsageReport(model, usage = {}, durationMs = 0) {
  const raw = usage && typeof usage === 'object' ? usage : {};
  const inputValid = Number.isSafeInteger(raw.inputTokens) && raw.inputTokens >= 0;
  const outputValid = Number.isSafeInteger(raw.outputTokens) && raw.outputTokens >= 0;
  const inputTokens = inputValid ? raw.inputTokens : 0;
  const outputTokens = outputValid ? raw.outputTokens : 0;
  const reported = Number.isFinite(raw.costUsd) && raw.costUsd >= 0 ? raw.costUsd : null;
  return {
    model,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    costUsd: reported ?? (inputValid && outputValid ? computeCostUsd(model, raw) : null),
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0,
  };
}

module.exports = { PRICING, INPUT_FRAMING_TOKENS, callBoundMicros, costFromRates, computeCostUsd, buildUsageReport };
