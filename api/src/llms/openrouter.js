'use strict';
const { serializeInput, readBoundedJson } = require('./bounds');
const { recordProviderReply, isTerminalRejection } = require('../protection/work');

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEEPSEEK_MODEL = 'deepseek/deepseek-v4.1-flash';
const OPENROUTER_GEMINI_MODEL = 'google/gemini-3.5-flash-lite';
// Last-resort cap on every OpenRouter call: OpenRouter retries failed or timed-out providers, but a slow,
// still-streaming one only loses later traffic. Callers' own timeouts are usually shorter.
const OPENROUTER_TIMEOUT_MS = 120000;
// OpenRouter routes across every DeepSeek provider: require_parameters keeps only those that support the
// strict response schema, the throughput preference (tokens/s over a rolling 5-minute window) moves slow
// providers to the back, data_collection excludes providers that may train on prompts, and zdr keeps only
// zero-data-retention endpoints, so no host stores prompts (data_collection alone admits hosts that keep
// prompts without training; owner decision 2026-12-08). Providers that keep
// failing validation or quality are ignored (2026-11-13 live samples): Wafer and Novita write the schema's
// properties in alphabetical order, generating the example conversation first; Wafer then left required
// sections empty (3 of 8 calls failed) and Novita ran away to the 6,000-token limit. OpenInference wrote the
// English source in the target language and 14–35-turn exchanges in 3 of 4 replies.
// max_price caps each call at the rate admission reserves for (`PRICING` in src/pricing.js), so routing
// can never pick a provider that costs more than was reserved; it leaves out the dearest DeepSeek hosts
// (owner decision 2026-11-26). USD per million tokens.
const DEEPSEEK_PROVIDER_ROUTING = Object.freeze({
  allow_fallbacks: true,
  require_parameters: true,
  data_collection: 'deny',
  zdr: true,
  ignore: ['wafer', 'novita', 'open-inference'],
  preferred_min_throughput: { p90: 150 },
  max_price: { prompt: 0.25, completion: 0.9 },
});
// The same Gemini model and Vertex AI standard tier as the direct adapter (src/llms/genai.js), reached through
// OpenRouter so its charge comes back with each reply. The endpoint tag excludes Vertex's flex and priority
// tiers and Google AI Studio, so prompts stay on Vertex; max_price also caps each call at the rate admission
// reserves for (`PRICING` in src/pricing.js). USD per million tokens.
const OPENROUTER_GEMINI_ROUTING = Object.freeze({
  only: ['google-vertex/global'],
  allow_fallbacks: false,
  require_parameters: true,
  data_collection: 'deny',
  max_price: { prompt: 0.3, completion: 2.5 },
});

/**
 * One provider attempt; orchestration owns validation and retries. A strict schema fixes the reply's
 * structure; JSON mode alone still let providers misplace brackets inside strings (2026-11-13 live sample).
 * `jsonMode` asks for a JSON object when no schema is supplied.
 */
async function callOpenRouter(model, routing, reasoning, jsonMode, prompt, { maxOutputTokens, signal, responseJsonSchema }) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw Object.assign(new Error('OPENROUTER_API_KEY environment variable is not set'), { providerNotStarted: true });
  const timeout = AbortSignal.timeout(OPENROUTER_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(OPENROUTER_URL, {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: requestSignal,
    body: serializeInput({
      model,
      messages: [
        { role: 'system', content: prompt.instructions },
        { role: 'user', content: prompt.input },
      ],
      max_tokens: maxOutputTokens,
      ...(reasoning ? { reasoning } : {}),
      provider: routing,
      ...(responseJsonSchema ? {
        response_format: { type: 'json_schema', json_schema: { name: 'response', strict: true, schema: responseJsonSchema } },
      } : jsonMode ? { response_format: { type: 'json_object' } } : {}),
      stream: false,
    }),
  });
  let data;
  try {
    data = await readBoundedJson(response);
  } catch (cause) {
    const error = new Error('OpenRouter returned invalid JSON', { cause });
    error.status = cause.providerTerminal && !response.ok ? response.status : 502;
    error.providerTerminal = response.ok
      ? cause.providerTerminal === true : isTerminalRejection(response.status);
    throw error;
  }
  const usage = data?.usage;
  const reply = {
    model: typeof data?.model === 'string' && data.model ? data.model : model,
    ...(typeof data?.provider === 'string' ? { provider: data.provider } : {}),
    ...(usage ? { usage: {
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
      ...(Number.isFinite(usage.cost) && usage.cost >= 0 ? { costUsd: usage.cost } : {}),
    } } : {}),
  };
  const choice = data?.choices?.[0];
  const text = choice?.message?.content;
  const upstreamError = data?.error || choice?.error;
  const terminal = response.ok && !upstreamError && choice?.finish_reason !== 'error'
    || isTerminalRejection(response.status)
    || (response.ok && isTerminalRejection(upstreamError?.code));
  recordProviderReply(reply, { terminal });
  if (!response.ok || data?.error || choice?.error || choice?.finish_reason !== 'stop'
    || typeof text !== 'string' || !text.trim()) {
    const error = new Error(!response.ok || upstreamError
      ? 'OpenRouter request failed'
      : 'OpenRouter returned an empty, truncated, or incomplete completion');
    error.status = response.ok ? (Number(upstreamError?.code) === 429 ? 429 : 502) : response.status;
    if (upstreamError?.code !== undefined) error.code = upstreamError.code;
    // A completed request whose text is unusable (for example cut off at max_tokens) is a bad reply, not a provider failure.
    if (response.ok && !upstreamError) error.incomplete = true;
    error.reply = reply;
    error.providerTerminal = terminal;
    throw error;
  }
  return { ...reply, text };
}

function callDeepSeek(prompt, { maxOutputTokens = 6000, signal, responseJsonSchema } = {}) {
  return callOpenRouter(DEEPSEEK_MODEL, DEEPSEEK_PROVIDER_ROUTING, { enabled: false }, false, prompt,
    { maxOutputTokens, signal, responseJsonSchema });
}
callDeepSeek.timeoutMs = OPENROUTER_TIMEOUT_MS;

/**
 * Gemini 3.5 Flash Lite through OpenRouter. Like the direct adapter it always asks for JSON (a schema when the
 * caller supplies one, otherwise JSON mode) and keeps the model's default reasoning unless asked.
 */
function callOpenRouterGemini(prompt, { maxOutputTokens = 1024, signal, responseJsonSchema, reasoning } = {}) {
  return callOpenRouter(OPENROUTER_GEMINI_MODEL, OPENROUTER_GEMINI_ROUTING,
    reasoning === 'minimal' || reasoning === 'low' ? { effort: reasoning } : null, true, prompt,
    { maxOutputTokens, signal, responseJsonSchema });
}

module.exports = { callDeepSeek, callOpenRouterGemini, DEEPSEEK_MODEL, OPENROUTER_GEMINI_MODEL };
