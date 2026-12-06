---
kind: record
status: current
summary: Write the privacy policy and store privacy disclosures covering what learners type and which model providers receive it.
verified: 2026-12-01
---

# Privacy policy and data handling

Part of [Launch: Antsy Aphid](../antsy-aphid.md).

- **What:** a short, generic public privacy policy (the App Store privacy details moved to [Launch: Busy Beetle](../busy-beetle/store-listings.md)): the library stays on the device, what learners enter in the app is sent off the device to generate phrasebooks by us and third-party AI services, and no other data is processed or shared. It also covers the persistent anonymous identity, the anti-abuse check (reCAPTCHA) and the usage counts kept under that identity. It does not name the model providers or state log retention (owner, 2026-12-01). The text is `web/app/public/privacy.html`, linked from the "Privacy notice" row in phrasebook settings (owner, 2026-12-01); the Google Fonts request was removed so the "no other data" sentence holds.
- **Why:** owner accepted the suggestion, 2026-11-12. Requests are forwarded to third-party model providers selected in `api/src/llm-config.js` (English generation goes to DeepSeek and covers to Black Forest Labs, both through OpenRouter: [operations](../../api/operations.md#server-owned-model-selection), [`/phrasebook-image`](../../api/phrasebook-image.md)). The App Store requires a privacy policy and privacy details for any listing, and a public web launch needs the same policy. [API protection](../../api-design.md#api-protection) adds pseudonymous identity and anti-abuse processing: no visible account does not mean no personal or pseudonymous data is processed. API logs carry no learner text, provider output or error text, only sizes and fixed error fields ([structured diagnostics](../../api/operations.md#structured-diagnostics)); collecting seeds for product insight is a separate channel still to be designed with this policy ([decision](../../decisions/2026-11-30-content-free-api-logs.md)).
- **Done when:** the policy is published at a stable URL linked from the web app, and it is checked against the providers' data-retention terms.

## Facts behind the policy

Checked against the repository on 2026-12-01. The repository shows code and configuration, not the live projects.

| # | Fact | Source |
|---|---|---|
| 1 | The library (phrasebooks, cards, stars, generation settings including the seed and answers) is stored only in the browser's IndexedDB `loudmouth-topic-v4`. Since 2026-12-05, phrase breakdowns are also kept on the device, in the IndexedDB database `loudmouth-topic-v4.phrase-breakdown`; each entry holds the breakdown request, including the phrasebook's seed and answers, and is removed with its phrasebook. There is no server copy and no sync. | [card schema](../../card-schema.md#library-records-and-ownership), [breakdown cache](../../card-schema.md#contextual-presentation), [brief](../../brief.md#platform-and-architecture) |
| 2 | `/context` receives the seed, language and ability. `/phrasebook-title` receives the seed. `/phrasebook` receives the seed, language, ability, answers (including free "Other" text) and the topic checklist. | `web/app/src/js/phrasebook-api.ts`, [guided creation](../../design.md#guided-creation) |
| 3 | `/phrase-breakdown` receives the phrase and, when known, the phrasebook's original seed, ability and answers again (`BreakdownGenerationContext` in `api/src/schema/index.ts`). | `web/app/src/js/phrasebook-api.ts` |
| 4 | `/phrasebook-image` receives an English image instruction that `/context` writes from the seed. It can restate details of the seed. | [`/phrasebook-image`](../../api/phrasebook-image.md) |
| 5 | English generation for `/phrasebook` goes to DeepSeek v4.1 Flash through OpenRouter, which picks among several third-party DeepSeek hosts. The request sets `data_collection: 'deny'`, which excludes hosts that may store prompts, and ignores three named hosts. | `api/src/llm-config.js` (`getPhrasebookGenerationBackendName`), `DEEPSEEK_PROVIDER_ROUTING` in `api/src/llms/openrouter.js` |
| 6 | Translation, `/context`, `/phrasebook-title` and `/phrase-breakdown` go to Google Gemini (`gemini-3.5-flash-lite`) on Vertex AI (`vertexai: true`), not the consumer Gemini API. Gemini also generates English when DeepSeek is rate limited. | `api/src/llm-config.js` (`getBackendName`, `PHRASEBOOK_GENERATION_FALLBACKS`), `api/src/llms/genai.js`, [model selection](../../api/operations.md#server-owned-model-selection) |
| 7 | Covers go to Black Forest Labs (`black-forest-labs/flux.2-klein-4b`) through OpenRouter, with `only: ['black-forest-labs']`. This request sets no `data_collection` preference. | `IMAGE_MODEL` in `api/src/phrasebook-image/index.js` |
| 8 | Anthropic (`claude`) and OpenAI (`chatgpt`) are also in the registry. They receive data only if an operator sets `LLM_BACKEND` to them; the default and the deployment default are Gemini. | `LLM_REGISTRY` in `api/src/llm-config.js`, `api/scripts/deployment-config.js` |
| 9 | API logs carry no learner text, provider output, error text or tokens, only sizes and fixed fields, since 2026-11-30. A test enforces it. | [structured diagnostics](../../api/operations.md#structured-diagnostics), [decision](../../decisions/2026-11-30-content-free-api-logs.md), `api/src/test/log-hygiene.test.js` |
| 10 | Logs from the API service, the monitor job and the gateway go to an `api-protection` log bucket with 30-day retention. A sink copies logs; it does not remove them from other buckets. The repository does not set `_Default` retention or an exclusion, and says to audit it. | `api/scripts/provision-protection-monitoring.js`, [environment setup](../../api/environment-setup.md#monitoring-alerts-and-invoice-budget) |
| 11 | The first generation request loads Firebase and the reCAPTCHA Enterprise script. Reading needs neither. The app signs in anonymously once and the Firebase SDK keeps that identity in the browser. Standard anonymous Auth has no automatic cleanup. | `web/app/src/js/api-identity.ts`, [brief](../../brief.md#platform-and-architecture) |
| 12 | Every generation request carries a Firebase ID token and an App Check token. reCAPTCHA Enterprise (Google) scores the browser to issue App Check tokens. | [API protection](../../api-design.md#api-protection) |
| 13 | The Firestore admission ledger keys each caller by `sha256(projectId, uid)` and stores quota, reservation and cost state, never prompts, images, tokens or library content. Inactive records get `deleteAfter`, 35 days after their window closes (`RETENTION_MS`): the caller's UTC day for caller records, the calendar month for finished reservations, which also hold the caller key. A Firestore TTL policy deletes them. | `reserve` in `api/src/protection/ledger.js`, `api/deploy.sh`, [API protection](../../api-design.md#api-protection) |
| 14 | Fonts are bundled from the Fontsource packages and served from the app's own origin (since 2026-12-02); before that, every page load fetched them from Google Fonts. | `web/app/src/styles/fonts.css` |
| 15 | The policy is the static page `web/app/public/privacy.html`, served by Firebase Hosting at `/privacy.html` and precached by the service worker. The "Privacy notice" row in phrasebook settings links to it (`PRIVACY_NOTICE_URL` in `web/app/src/components/deck-settings.ts`). | `web/app/firebase.json`, `web/app/vite.config.js`, `web/app/e2e/privacy-and-fonts.spec.js` |

## Open items

- **Provider terms**, not researched: check that the generic wording is enough for OpenRouter, the DeepSeek hosts it picks, Black Forest Labs, Google Vertex AI, Firebase and reCAPTCHA Enterprise. The page links Google's privacy policy and terms for reCAPTCHA.
- **Live configuration**, not checkable from the repository: `LLM_BACKEND` in production, `_Default` log retention and other sinks, whether platform request logs keep IP addresses, and the OpenRouter account's training and logging settings.
