---
kind: spec
status: current
summary: "POST /phrasebook generation and translation pipeline: intermediate data shapes, logical step outcomes, execution limits, retries and recovery."
sources: [api/src/phrasebook/index.js, api/src/phrasebook/parse.js, api/src/phrasebook/prompt.js, api/src/llm-config.js, api/src/llms/openrouter.js, api/src/pricing.js, api/src/protection/policy.js, api/src/protection/work.js]
verified: 2026-12-10
---

# POST /phrasebook pipeline and limits

Execution stages, intermediate shapes, concurrency, retry budgets and recovery for [`POST /phrasebook`](phrasebook.md). Wire request/response shapes, soft repair tables, readings and quality limitations live in [POST /phrasebook](phrasebook.md).

## Pipeline and step outcomes

Read each row as **what code or a model does**, **which data it consumes/produces**, then **how it can continue or stop**. Only `english.call` and `translation.call` ask models to generate content. The English rows run per topic; translation waits for all English topics to succeed.

These are logical responsibilities, not 18 separate functions or emitted logs. In particular, `english.decode` and `english.validate` share `readGenerationReply`, and `english.normalize` is its per-entry repair plus `combineGenerationAttempts`; the corresponding translation work shares `validateTranslationResponse`. Checks and shaping can interleave, but no accepted result is returned until all required checks pass.

### Intermediate data shapes

- **Model input** is `{instructions: string, input: string}`: fixed teaching instructions plus user-specific JSON text. Preparing it is code work, not another model call.
- **English model reply** / **Translation model reply** is the text returned by that model call, wrapped by the backend integration as `{text: string, model: string}` plus token/cost metadata when available. The default English integration reads `text` from the provider response's `choices[0].message.content`. A **saved model reply** is that text recorded for later inspection; it is not an additional pipeline step.
- **Decoded English** / **Decoded translation** is `JSON.parse(reply.text)`, not yet accepted as the required `EnglishModelOutput` / `TranslationModelOutput` ([model tasks](phrasebook.md#model-tasks-and-raw-authoring-output)). Valid JSON can still contain forbidden fields.
- **Shaped English** is code's accepted, repaired English data: every usable list item, explicit exchange responses and word families, plus the repair flags. “Normalize” means deterministic shaping, not a second model rewriting the content:

```ts
type EnglishTopic = {
  title: string; // the requested topic, attached by code
  thingsToSay: string[];
  likelyExchanges: {title: string; lines: {speaker: 'you' | 'partner'; text: string[]}[]}[];
  words: {title: string; items: string[]}[];
  exampleConversation: {speaker: 'you' | 'partner'; text: string}[];
};
// One topic's combineGenerationAttempts return (flags gain groupIndex at assembly):
type ShapedEnglish = {topic: EnglishTopic; flags: Omit<PhrasebookFlag, 'groupIndex'>[]};
```

Each exchange line's `text` is `[say, ...or]`, so the turn owns its alternative response array. Example conversation is a separate linear sequence, not a branch of an exchange. `phrasebook.english.join` preserves original topic order; the orchestrator tracks recovery levels separately.

**Shaped translation** is the accepted return from `validateTranslationResponse` for one topic:

```ts
type ShapedTranslation = {
  phrases: string[];
  words: TranslationModelOutput['words'];
  // Japanese arrays can have undefined entries when pronunciation cannot be recovered:
  phraseRomanizations?: (string | undefined)[];
  wordRomanizations?: (string | undefined)[];
  flags: ({code: 'vocab-source-missing'; wordIndex: number; reason: 'unresolved'}
        | {code: 'content-dropped'; section: Section; reason: 'invalid-entry' | 'single-word-family'}
        | {code: 'section-missing'; section: 'thingsToSay'})[];
  failureLevel: 0 | 1;
  topic: EnglishTopic;            // the English topic without dropped entries
  familyMap: Map<number, number>; // original family index -> kept index
};
```

Its target strings still contain any inline `base[reading]` notation. Optional `source` remains a checked `{phraseIndex,surface,occurrence}` hint, with the index into the kept phrases (code maps the model's `phraseKey`), not a source snapshot or card ID. `phrasebook.assemble` turns these strings/hints into cards, reading tokens, IDs and exact source snapshots/spans, returning `{schemaVersion,title,groups,flags}`. The orchestrator adds aggregate `usage`, then checks the complete [phrasebook response](phrasebook.md#wire-response-and-source-evidence).

### English generation

| Step | What happens | Input → output | Outcome boundaries |
|---|---|---|---|
| `phrasebook.request` — check the user's request | Code trims/checks the seed, language, ability, answers and ordered topic list. | HTTP body → accepted task with the [request fields](phrasebook.md#request). | Invalid required input/key collision/client `llm`: 400 before model calls. Invalid optional ability defaults to basics. |
| `english.prompt` — prepare English model input | Code uses unchanged `prompt.txt` as instructions and JSON-serializes the task for this topic, with the request's other topic titles in `otherTopics`; it does not interpolate user values into the instructions. | Accepted task + one topic → **Model input**. | Construction must retain the user's task and topic identity; no model call, semantic repair or prompt substitution here. |
| `english.call` — ask the English model | Backend code sends the instructions, the task and the strict response schema (`buildGenerationResponseJsonSchema`: fields, types, speakers and list caps) to the server-selected model (reasoning disabled on default DeepSeek; minimal reasoning on Gemini/fallback), then extracts its returned text and accounting metadata. The provider enforces the schema: OpenRouter `response_format` for DeepSeek and the local-only OpenRouter Gemini backend, `responseJsonSchema` for Gemini on Vertex. DeepSeek goes through OpenRouter's performance routing: no fixed provider, fallbacks allowed, only providers that support the schema (`require_parameters`), a `preferred_min_throughput` of p90 150 tokens/s, `data_collection: 'deny'` and `zdr: true` (only zero-data-retention endpoints, [provider data terms](../provider-data-terms.md#deepseek-hosts)), `ignore` for providers that kept failing validation, and a `max_price` equal to the rate admission reserves for (`PRICING` in `api/src/pricing.js`), which leaves out the dearest hosts (`DEEPSEEK_PROVIDER_ROUTING` in `api/src/llms/openrouter.js`). | **Model input** → **English model reply** (`reply.text` plus metadata). | Receiving text succeeds here, not at later content checks. Provider/deadline errors fail the call. A rate limit (429) from DeepSeek hands this topic's call to Gemini 3.5 Flash Lite; a backend without a fallback uses 429 backoff ([limits](#execution-limits-and-recovery)). A completed reply that is empty or cut off at the token limit spends the validation retry instead. |
| `english.decode` — read the reply as JSON | Code trims exterior whitespace and parses `reply.text` into an object; it does not remove or rewrite object fields. | **English model reply** text → **Decoded English**. | Invalid JSON rejects the attempt; valid JSON alone does not prove the requested shape. No fence stripping or arbitrary repair. |
| `english.validate` — check the English fields/content bounds | `readGenerationReply` checks the reply's top-level fields, then every entry of every section, including each exchange turn's `say` and `or` responses. | **Decoded English** → per-section checked data or `null` for an unusable section, or a thrown error for an unreadable reply. | Unreadable replies and unusable sections earn one more full-topic attempt (see [repair](phrasebook.md#model-tasks-and-raw-authoring-output)). Semantic continuation compatibility is not validated. |
| `english.normalize` — shape accepted English | Code attaches the requested title, reads each `{say, or}` turn as one response array, drops invalid entries, merges lone words into families and keeps repeated speakers, recording a flag for each. `combineGenerationAttempts` takes each section from the earliest attempt that could use it. It does not generate or translate sentences. | Checked attempts → **Shaped English** for this topic. | Nothing is clamped; counts above their limits are flagged at assembly. A section no attempt could use is left empty with `section-missing`; a topic with no phrases fails. |
| `phrasebook.english.join` — collect every English topic | Code waits for all English jobs and places accepted topics and their flags at their original request indexes. | Per-topic **Shaped English** → `{topics: EnglishTopic[], flags}`. | Translation starts only with all required topics. Exhausted failure blocks translation and aborts siblings; completion order/duplicate titles cannot change association. |

### Translation

| Step | What happens | Input → output | Outcome boundaries |
|---|---|---|---|
| `translation.prompt` — prepare translation model input | Code combines translation instructions with reading rules, serializes the task and the complete accepted topic with a key on every phrase and Word, and builds the keyed response schema. | Task + **EnglishTopic** → **Model input** and provider response schema where supported. | All four English sections travel together; the topic is never guessed or substituted. |
| `translation.call` — ask the translation model | Backend code requests all translated sections for one topic and extracts the returned text/metadata; topic jobs run in parallel. | **Model input** + response schema → **Translation model reply**. | Provider/call/deadline failure fails required work; existing 429 backoff may recover. A completed reply that is empty or cut off at the token limit spends the validation retry instead. No extra call merely for optional enrichment. |
| `translation.decode` — read the translation as JSON | Code parses the model's text into an object without repairing it. | **Translation model reply** text → **Decoded translation**. | Syntax failure rejects the attempt; no fence stripping/repair. An available validation retry may recover. |
| `translation.validate` — check required translated content | Code checks keys, target strings and dictionary Word fields/readings against the accepted English topic, repairing labels and dropping single bad items ([soft checks](phrasebook.md#model-tasks-and-raw-authoring-output)). | **Decoded translation** + **EnglishTopic** → checked translated data and the trimmed English topic, or validation error. | An unreadable reply, a conversation line without a usable translation, or a topic left with zero phrases rejects the attempt; other bad items are dropped with flags. |
| `translation.align` — match translations to their English | Code matches every translated phrase and Word to its English entry by key, then removes dropped entries from both sides together. | Keyed translated entries + English topic → checked one-to-one associations. | Never match by position; a missing key leaves only that entry without a translation. Drops remove an entry from both sides and remap source indexes. Each Japanese romanization stays with its own entry. |
| `translation.normalize` — shape text and pronunciation | Code trims target strings, checks that their readings can form valid cards, and retains or mechanically rebuilds Japanese pronunciation. | Checked translated data → shaped strings/pronunciation arrays. | Pronunciation fallback/omission is level 1, not another model call. Inline reading notation remains in returned strings until card assembly. |
| `translation.enrich` — check optional word-source hints | Code maps a supplied `phraseKey` to the kept phrase's index and checks whether the hint's surface/occurrence identifies an exact translated phrase occurrence; keeps the hint or drops it with a flag. | Optional raw source hints → checked hints or missing-source flags in **Shaped translation**. | Omitted hints are valid without flags. Present unresolved hints warn at level 1; valid required Word content survives. Snapshots and IDs are built later. |
| `phrasebook.translation.join` — collect every translation | Code waits for every topic's accepted translation and retains the original topic order. | Per-topic **Shaped translation** → ordered translation array. | Required translation failure aborts sibling work; no partial phrasebook or title/completion-order reassociation. |

### Final response

| Step | What happens | Input → output | Outcome boundaries |
|---|---|---|---|
| `phrasebook.assemble` — build cards and the response | Code pairs flat source/translated items, rebuilds four-section nesting, converts inline readings into card reading tokens, creates IDs and exact source evidence, adds the English repair flags and a `count-overrun` flag for each count above its limit, and combines flags. The orchestrator adds usage and logs each flag. | English topics + flags + ordered translations → complete **Phrasebook response** candidate. | Optional flags/unknown cost alone do not invalidate content. Missing required results/invalid cards prevent a response. |
| `phrasebook.validate` — check the complete response | The shared validator checks groups, exchanges, families, cards, readings, IDs, source relationships, flags against content, missing-section flags and usage. | Response candidate → accepted **Phrasebook response**, or error. | Invalid final contract fails the endpoint; no per-card model repair/retry here. |
| `phrasebook.respond` — send the result to the client | The handler serializes the accepted response as HTTP JSON. | Accepted **Phrasebook response** → HTTP 200 body. | Recovered success remains level 1 in diagnostics; exhausted required work returns a controlled error, never partial required content. Disconnect cancels work. |

`english.quality` and `translation.quality` are separate **evaluation-only** reviews of usefulness, meaning and pronunciation, not more model calls required by this endpoint. For report classifications, use the [shared outcome criteria](../evals/index.md#step-outcomes-and-criteria); [runtime levels](../api-design.md#runtime-failure-levels) stay out of the response body.

## Execution limits and recovery

- At most four English workers run indexed topics. Translation fanout starts only after the complete English barrier; then one job runs per topic. Every job retains its original request index.
- Both generation and translation cap each provider call at 6,000 output tokens. DeepSeek has a 120-second adapter budget, a last-resort cap: OpenRouter retries providers that fail or time out, while a slow but still-streaming provider only loses later traffic to the throughput preference. Gemini 3.5 Flash Lite has 15 seconds (`PHRASEBOOK_CALL_TIMEOUT_MS`), on Vertex or through OpenRouter; alternate adapters keep configured bounds.
- Each topic may make at most three provider calls per stage (`TOPIC_STAGE_MAX_CALLS` in `api/src/phrasebook/index.js`), whatever the reason: 429 retries, the generation fallback and the bad-reply retry all draw on that one budget ([decision](../decisions.md), 2026-11-17). Every provider call has its own timeout. After a 429 the topic waits about 2 and then 4 seconds (`RATE_LIMIT_RETRY_DELAYS_MS`, each varied by up to a quarter so parallel topics do not retry in step) before calling again; the wait is outside the call timeout. English generation on DeepSeek does not wait: a 429 hands that attempt to Gemini 3.5 Flash Lite on the route `LLM_BACKEND_DEFAULT` uses (`getPhrasebookGenerationFallbackBackendName` in `api/src/llm-config.js`; [model selection](operations.md#server-owned-model-selection)) for a single call with the same instructions, task and schema under Gemini's own timeout, and a 429 from the fallback fails the topic (owner decisions 2026-11-14 and 2026-11-17). Other topics stay on DeepSeek, and no other error triggers the fallback. The handover logs `phrasebook_generation_fallback` at level 1, and `usage.model` names every model that replied. Because DeepSeek is routed across providers with fallbacks, a 429 reaches the API only when OpenRouter could not place the call. Translation allows one more attempt per topic when a reply is unreadable (including empty or truncated) or a conversation line has no usable translation; single bad items are dropped without another call. English allows one more full-topic attempt per topic when a reply is unreadable (including empty or truncated) or leaves a section unusable, starting at the primary backend again; item-level defects are repaired without another call. Either retry needs a call left in the topic's budget. Timeouts, 5xx responses and transport errors are never retried.
- The overall 245-second deadline includes queued generation waves and retries; it never resets. Gateway allows 270 seconds and Cloud Run 300 seconds. Required failure cancels sibling work; disconnect aborts work. A request that fails because providers refused a call with 429 returns `503` with code `PROVIDER_BUSY`, a `Retry-After` header and `retryAfterSeconds` (`PROVIDER_BUSY_RETRY_AFTER_SECONDS`); it is still all-or-nothing, with no partial phrasebook. Other exhausted failures return `502`; configuration/programming errors may be `500`.
- Optional evidence/pronunciation recovery makes no additional model call. Retain failed attempts, known usage, unknown charges and recovered final outcomes separately.
- Usage includes all requested topics, including those the client later discards.
- SDK transport retries are disabled. Admission admits exactly the calls this policy allows (`topicWorkLimits`, read by `buildWorkPlan` in `api/src/protection/policy.js`): at the default backends two DeepSeek generation calls, one Flash Lite fallback call and three Flash Lite translation calls per topic, 36 in total for six topics, each within the 6,000-token cap. The dollar reserve covers only the calls that can be billed, two per topic per stage, each bounded from the prompts the request builds; a translation call's input is limited to its prompt plus 48,000 bytes for the generated English topic and its reply schema, and a larger one fails `502` before the provider is called ([reserve and weight](../api-design.md#api-protection)). A normal topic's English uses well under a quarter of that. The reservation prices the server-configured backends, including the fallback; clients cannot select models.
- Provider input and reply sizes follow the [shared provider bounds](../api-design.md#provider-work-bounds). Oversized intermediates fail `502` before another call and are not truncated; fetch-backed responses are bounded before JSON decoding.
- Request accounting retains paid invalid replies and missing usage independently of endpoint success. Local timeout or abort and HTTP 408/5xx responses are not terminal-provider evidence: settlement charges such an attempt its own upper bound, from its measured input and its output cap, and marks the charge as an estimate; the slots are released at once ([API protection](../api-design.md#api-protection)). Explicit request-rejection statuses can establish terminal rejection; a proxy timeout body, even with partial charge metadata, cannot. A provider 429 that reports no usage counts as a known zero charge, in admission accounting and in `usage.costUsd`, so a request that was rate limited and then succeeded still has a known cost.
