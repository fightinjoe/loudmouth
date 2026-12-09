---
kind: record
status: current
summary: Add a server setting that switches the text provider, model and reasoning level per endpoint, so models compared in evals can be tried in the app.
verified: 2026-12-05
---

# Switch text providers and models per endpoint

Part of the [backlog](../backlog.md).

- **What:** add a server-side setting that chooses the provider, model and reasoning level for each text endpoint, starting with `/phrase-breakdown`, instead of one `LLM_BACKEND_DEFAULT` for all of them. It covers the production adapters (Gemini on Vertex AI, DeepSeek on OpenRouter) and models reachable through OpenRouter, such as Gemini 4 Hydrogen and GPT-5.6 Luna, each with a pricing entry so admission can still reserve its cost. Clients still cannot choose a model.
- **Why:** owner request, 2026-12-05, after the [breakdown model comparison](../../evals/results/2026-12-05-breakdown-model-comparison.md): the models trade speed, cost and teaching quality differently, and trying one in the app today needs a code change. Current facts: `LLM_BACKEND_DEFAULT` (`getBackendName` in `api/src/llm-config.js`) picks one backend for translation, `/context`, `/phrasebook-title` and `/phrase-breakdown` together and rejects `deepseek-v4.1-flash`; only `PHRASEBOOK_GENERATION_BACKEND` is separate ([API operations](../../api/operations.md)). The registry has no OpenRouter adapter for models other than DeepSeek, the reasoning level is fixed in each caller's code, and admission fails closed for a backend without a rate in `api/src/pricing.js` (`api/src/protection/policy.js`).
- **Open questions:** who switches it: deployment environment variables per environment, a runtime operator setting without a redeploy, or also an in-app developer setting like the [diagnostics mode](developer-diagnostics.md); and whether a switch applies per endpoint only or also per language.
- **Done when:** the breakdown model can be switched between at least Gemini 3.5 Flash Lite, DeepSeek V4.1 Flash and one OpenRouter-only model without a code change, admission prices each choice, tests cover the selection, and [API operations](../../api/operations.md) and [API design](../../api-design.md) describe the setting.
