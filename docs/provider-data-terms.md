---
kind: spec
status: current
summary: "What each outside service keeps of HatchPhrase's requests and whether it trains on them: OpenRouter, the DeepSeek hosts, cover artwork on Vertex AI through OpenRouter, Vertex AI, Firebase Auth, Hosting and App Check, and reCAPTCHA (Google Cloud Fraud Defense), with HatchPhrase's routing settings. Checked 2026-12-08."
sources: [api/src/llms/openrouter.js, api/src/phrasebook-image/index.js, api/src/llms/genai.js, api/src/llm-config.js, web/app/src/js/api-identity.ts]
verified: 2026-12-10
---

# Provider data terms

This page owns what the outside services that handle HatchPhrase's requests keep and how they use it, read from each service's published terms and documentation on 2026-12-08. The legal requirements these terms feed are on [US privacy requirements](privacy-requirements.md); the facts behind the published policy are in the [privacy record](todo/antsy-aphid/privacy.md#facts-behind-the-policy). Published terms describe defaults: account and project settings that only the owner can see are listed under [settings to verify](#settings-to-verify).

## Summary

| Service | Receives | Keeps | Trains on it |
|---|---|---|---|
| OpenRouter (router) | Prompt text for English generation and covers | No prompts or responses unless the account opts in; request metadata (token counts, latency); content flagged as possible CSAM | No, unless the account opts in |
| DeepSeek hosts, through OpenRouter | English generation prompts | Nothing: only zero-data-retention endpoints are used (since 2026-12-08) | No |
| Google Vertex AI, through OpenRouter | Cover artwork prompts (stamp subjects) | Prompts its abuse classifiers flag, up to 90 days (Safety Retention) | No |
| Vertex AI (Gemini), HatchPhrase's Google Cloud project | Translation, `/context`, `/phrasebook-title`, `/phrase-breakdown` prompts, and English generation on fallback | Prompts flagged by abuse classifiers up to 90 days; an in-memory cache up to 24 hours | No |
| Firebase Authentication | Anonymous sign-in from the browser | IP addresses a few weeks; each anonymous user record until HatchPhrase deletes it | No |
| Firebase Hosting | Every page request | IP addresses a few months | No |
| Firebase App Check | App Check tokens | Not kept (no replay protection) | No |
| reCAPTCHA Enterprise (Google Cloud Fraud Defense) | Browser and device signals, a `_GRECAPTCHA` cookie | Under the Cloud Data Processing Addendum | No; used only to provide and secure the service |

## OpenRouter

- OpenRouter stores no prompts or responses unless the account turns on private input and output logging or lets OpenRouter use inputs and outputs to improve its product; both are off by default. It keeps request metadata, such as token counts and latency, without content. It samples a few prompts for anonymous categorization. From 2026-10-27 it screens every request for child sexual abuse material and may keep flagged content for review and reporting.
- It describes every endpoint with one of three data policy tiers: zero data retention (ZDR), Safety Retention (kept only to prevent abuse, never trained on), and retention and training. Where it cannot establish a policy, it assumes the endpoint retains and trains.

## DeepSeek hosts

- `callDeepSeek` sends `DEEPSEEK_PROVIDER_ROUTING` (`api/src/llms/openrouter.js`): `data_collection: 'deny'`, `zdr: true`, `max_price` at the reserved rate and three ignored hosts. On 2026-12-08, 33 endpoints served `deepseek/deepseek-v4.1-flash`; 17 were within `max_price` and not ignored.
- **`data_collection: 'deny'` excludes only hosts that may train on prompts**, such as DeepSeek's own API. Hosts that keep prompts without training stay eligible. Of the 17, 15 are ZDR endpoints; the other two are Baidu Qianfan and Alibaba Cloud Int., which OpenRouter lists as keeping prompts "for unknown period" without training. Baidu is the cheapest endpoint, and it answered 11 of the 48 attempts in the [2026-11-13 local reliability run](evals/results/2026-11-13-generation-reliability-local.md), the most of any host.
- **`zdr: true`** (owner decision 2026-12-08, [decisions](decisions.md)) limits routing to the 15 ZDR endpoints (InferenceNet, DeepInfra, River, Relace, Reka, CoreWeave, Fireworks, Cohere, Ionstream, Crusoe and DigitalOcean on 2026-12-08), which leaves out Baidu and Alibaba. With the account's default setting, it also admits Safety Retention endpoints; none of the 17 is one. If no ZDR endpoint can serve a request, OpenRouter rejects it rather than fall back to a host that keeps prompts.

## Cover artwork

- `performPhrasebookImage` (`api/src/phrasebook-image/index.js`) sends the stamp-sheet prompt to `google/gemini-3.1-flash-lite-image` (`IMAGE_MODEL`) through OpenRouter, with `only: ['google-vertex']` (`IMAGE_PROVIDER`) and no data policy setting. The prompt is fixed style text plus the eight short English stamp subjects that `/context` plans from the learner's seed, which can restate it ([`/phrasebook-image`](api/phrasebook-image.md)).
- OpenRouter serves Google models on Vertex under Safety Retention since 2026-10-18: Google keeps no prompts by default but may keep prompts its safety classifiers flag for up to 90 days, for abuse monitoring, and does not train on them. OpenRouter's ZDR endpoint list marks this model's Vertex endpoint as Safety Retention (checked 2026-12-08).
- Watercolor covers saved before 2026-12-08 were made by Black Forest Labs (`black-forest-labs/flux.2-klein-4b`) through OpenRouter, which listed it as keeping prompts for 30 days without training. Black Forest Labs' own FLUX API Service Terms (revised 2026-08-04) license it to train on a direct customer's inputs and outputs; HatchPhrase was not a direct customer.

## Vertex AI

- Google does not use customer data to train or fine-tune models without permission ("Training restriction" in the Service Specific Terms).
- **Abuse monitoring.** For Google models that are not "Google Frontier Models", Google logs a prompt only when its safety classifiers flag it, keeps it up to 90 days in the project's region, and may have it reviewed by people. For Google Frontier Models, Google logs every prompt and response for up to 30 days inside the customer's environment. Google's model documentation does not designate `gemini-3.5-flash-lite` a Google Frontier Model (checked 2026-12-08; the designation appears only on its cybersecurity models), so only flagged prompts are logged.
- **Caching.** Implicit in-memory caching is on by default: inputs and outputs stay in memory, scoped to the project, for at most 24 hours and are never used for training. Durable caching stores derived key-value data when memory runs out.
- Request-response logging to BigQuery is off by default.

## Firebase

- **Authentication** logs IP addresses and user agents to prevent abuse during sign-up and sign-in and keeps the IP addresses for a few weeks. It keeps each user record, anonymous ones included, until the project deletes the user; deleted data leaves backups within 180 days. Clearing site data in the browser does not delete the record. HatchPhrase deletes no anonymous users yet: a daily job that deletes those unused for 30 days is built and not yet provisioned ([anonymous user cleanup](api/environment-setup.md#anonymous-user-cleanup); [privacy record](todo/antsy-aphid/privacy.md#facts-behind-the-policy), fact 11).
- **Hosting** keeps the IP addresses of page requests for a few months, to detect abuse and report usage.
- **App Check** does not keep attestation material; it sends it to the attestation provider (reCAPTCHA Enterprise). Its tokens are valid for at most 7 days and are kept only when replay protection is used, for at most 30 days. HatchPhrase does not use replay protection: neither the web client nor the API requests or consumes limited-use tokens.

## reCAPTCHA Enterprise

- reCAPTCHA Enterprise is now part of Google Cloud Fraud Defense. Since 2026-04-02 Google acts as a data processor under the Google Cloud Terms of Service and the Cloud Data Processing Addendum, and the customer is the sole data controller. Google processes the data only to provide, maintain and secure the service, never for personalized advertising.
- Google removed the references to its Privacy Policy and Terms from the reCAPTCHA badge on that date and recommends that customers remove them from their own sites. A site that hides the badge must say "This site is protected by reCAPTCHA."
- It sets a necessary cookie, `_GRECAPTCHA`, on `www.google.com`, where other Google cookies may exist; `www.recaptcha.net` can serve it instead.

## Settings to verify

Not visible from the repository or the published terms; the owner checks them in each account. HatchPhrase's own Google Cloud settings (production model, log retention, IP addresses in request logs) are in the [privacy record](todo/antsy-aphid/privacy.md#facts-behind-the-policy), facts 8 and 10.

- OpenRouter privacy settings, checked by the owner on 2026-12-08: routing to providers that may train is off, OpenRouter's use of inputs and outputs is off, account-wide ZDR enforcement is off (set to "ZDR only" it would block covers, whose only endpoint uses Safety Retention), and the account has no guardrails. The Safety Retention choice and private input and output logging were not found in the settings; OpenRouter documents their defaults as Safety Retention allowed and logging off. With Safety Retention allowed, `zdr: true` also admits Safety Retention endpoints; none of the DeepSeek endpoints within `max_price` was one on 2026-12-08.
- Vertex AI request-response logging is off for `gemini-3.5-flash-lite` in both projects, checked by the owner on 2026-12-08: `fetchPublisherModelConfig` for the `global` location, which both deployments use (`GCP_VERTEX_LOCATION=global`), returns 404 with no `PublisherModelConfig` set, and logging stays off until `setPublisherModelConfig` creates one.

## Sources

Read 2026-12-08.

- OpenRouter: [Data Collection](https://openrouter.ai/docs/guides/privacy/data-collection), [Provider Logging](https://openrouter.ai/docs/guides/privacy/provider-logging) (provider data policy table), [Zero Data Retention](https://openrouter.ai/docs/guides/features/zdr.md), [Provider Routing](https://openrouter.ai/docs/guides/routing/provider-selection), endpoint lists [`/api/v1/models/deepseek/deepseek-v4.1-flash/endpoints`](https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash/endpoints) and [`/api/v1/endpoints/zdr`](https://openrouter.ai/api/v1/endpoints/zdr).
- Black Forest Labs: [FLUX API Service Terms](https://bfl.ai/legal/flux-api-service-terms), [Developer Terms of Service](https://bfl.ai/legal/developer-terms-of-service).
- Google Cloud: [Gemini platform and zero data retention](https://cloud.google.com/vertex-ai/generative-ai/docs/vertex-ai-zero-data-retention), [Abuse monitoring](https://cloud.google.com/vertex-ai/generative-ai/docs/learn/abuse-monitoring), [Service Specific Terms](https://cloud.google.com/terms/service-terms) (section 47), [Fraud Defense FAQ](https://cloud.google.com/recaptcha/docs/faq).
- Firebase: [Privacy and Security in Firebase](https://firebase.google.com/support/privacy).
