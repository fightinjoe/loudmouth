---
kind: spec
status: current
summary: "POST /context contract: clarifying questions, conversation checklist and seed-based stamp artwork plan from one model call."
sources: [api/src/context/index.js, api/src/context/prompt.js, api/src/context/prompt.txt, api/src/ability.js, api/src/llms/timeout.js, api/src/schema/index.ts, api/src/llm-config.js, api/src/llms/genai.js]
verified: 2026-12-14
---

# POST /context

## Purpose and boundaries

Sets up situation preparation: one model call turns a situation, activity, or topic seed and target language into clarifying questions, a conversation checklist, and a seed-based `artwork` plan: a base colour and eight English stamp subjects for the phrasebook's tiled background and emblem. The API retains no setup session or content. The model decides which unknown facts and conversations matter; code owns request limits, ability sanitization, structure, normalization, and usage. Latency is the primary operational metric; under 10 seconds end to end is a target, not a provider-independent guarantee.

The client collects answers, independently requests a title and the artwork (sending `artwork.stamps` and the signed `artwork.token` to [`/phrasebook-image`](phrasebook-image.md)), and later calls [`/phrasebook`](phrasebook.md). Detailed interaction and cancellation behavior belongs to [guided creation](../web/guided-creation.md#guided-creation); persistence belongs to [library storage and lifecycle](../library-lifecycle.md#atomic-lifecycle). See the [API overview](../api-design.md) for shared routing, trust, backend selection, and outcome conventions.

## Request and response

### Request

```json
{"seed":"salsa dancing in Austin, TX","language":"zh"}
```

| Field | Required | Rules |
|---|---|---|
| `seed` | yes | String, nonblank after trimming; at most 200 characters **before** trimming. |
| `language` | yes | One of `zh`, `ja`, `es`, `es-ES`, `es-419`, `cs`, `uk`, `fr`. |
| `ability` | no | `none`, `basics`, or `conversational`; invalid values are omitted. |

The body must be a JSON object, not an array. Client-supplied `llm` is rejected; the server selects the text backend through `LLM_BACKEND_DEFAULT` ([model selection](operations.md#server-owned-model-selection)). Trusted instructions are separate from JSON-serialized user task data, including the language and optional ability; this separation does not eliminate prompt extraction risk.

### Response

```ts
{
  questions: {label: string; options: string[]}[];
  checklist: {label: string; checked: boolean}[];
  artwork: {
    color: 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple';
    stamps: {subject: string; size: 'large' | 'medium' | 'small'; accent?: string}[];
  };
  usage: {
    model: string; inputTokens: number; outputTokens: number; totalTokens: number;
    costUsd: number | null; durationMs: number;
  };
}
```

Runtime validation accepts one or more questions and one or more checklist items. Each question requires a nonblank string label and at least two nonblank string options; each checklist item requires a nonblank string label and boolean `checked`. Strings are trimmed and objects projected to these fields. Every entry is validated before overflow is discarded, including malformed entries in excess tails. Valid overflow is clamped to five questions, five options per question, and six checklist items (`PHRASEBOOK_MAX_TOPICS` in `api/src/schema/index.ts`). A question has no `default` field. The handler does not bound label or option length, but the web client checks the response with `validateContextResult` in `api/src/schema/index.ts`, which limits checklist labels to `MAX_GROUP_TITLE` and question strings to `MAX_CONTENT_STRING` characters, so a longer string succeeds here and fails at the client.

`artwork` is required; its fields are the `ContextArtwork` type in `api/src/schema/index.ts`, and the normalized plan must pass `validateContextArtwork` (`normalizeArtwork` in `api/src/context/index.js`). Artwork is decorative, so style choices never fail setup; content defects do:

- **Repaired with a warning:** a missing or unknown `color` becomes `green`; a missing or unknown stamp `size` becomes `medium`; more than `STAMP_COUNT` (8) stamps keeps the first eight, and stamps beyond the eighth are discarded unexamined; more than `MAX_STAMP_ACCENTS` (2) accents keeps the first two and drops the rest.
- **Repaired silently:** strings are trimmed, each stamp is projected to `subject`, `size` and `accent`, and a null or blank `accent` is omitted.
- **Failure (502):** a missing `artwork` or a `stamps` value that is not an array, fewer than eight stamps, a stamp that is not an object, a `subject` that is missing, blank or not a string, a subject longer than `MAX_STAMP_SUBJECT` (120) characters, or a kept accent that is not a string or is longer than `MAX_STAMP_ACCENT` (60).

Stamps keep the model's order: they are drawn in that order in two rows of four, and the first is the phrasebook's emblem.

Usage reports the actual reply model and token metadata. Costs prefer finite nonnegative provider-reported charges, then configured estimates; unknown cost is `null`. Token defaults do not prove zero consumption. Duration is rounded milliseconds. Warnings are logged, not extra wire fields.

### Prompt guidance, not semantic validation

[`prompt.txt`](../../api/src/context/prompt.txt) owns the semantic rules. It asks for 2–5 questions with 2–5 options each and 4–6 checklist items ([decision](../decisions.md), 2026-11-26); the runtime minima above are deliberately less strict. Questions gather unknown facts about the learner or situation that change which phrases to prepare; they never ask about proficiency, because the client owns ability. When a question asks about an undecided preference, venue, or detail (such as dining setting or neighborhood), the prompt instructs the model to include one natural open option (such as "Any restaurant" or "No preference") within the 2–5 option limit without forcing one onto concrete factual or yes/no questions. The checklist owns **conversations to prepare**, and `checked` is the model's suggested default.

`artwork` is based only on the seed, target language and known ability, before answers are collected. The prompt asks for the one colour most associated with the situation and place, eight clearly different concrete subjects (no people, body parts, text, letters, numbers, flags, logos, brands or religious symbols) with the most recognisable symbol first because it also serves alone as the icon, about three large, three medium and two small, and an accent part on one or two stamps. These are generation instructions, not validated relevance or drawability; see [`/phrasebook-image`](phrasebook-image.md) for how the stamps are drawn and cut.

## Pipeline and step outcomes

These eight IDs are logical documentation/reporting checkpoints, not extra calls or emitted log stages; validation and normalization may interleave in one function. Apply the shared [success/warning/failure method](../evals/index.md#step-outcomes-and-criteria) at the named step and scope. `context.quality` is evaluation-only review of relevance, checklist usefulness, and artwork subject usefulness, not a runtime stage or guarantee.

| Step | Responsibility / success | Warning or recovery | Failure |
|---|---|---|---|
| `context.request` | Parse object into trimmed seed, supported language, sanitized optional ability. | Invalid optional ability is omitted; no dedicated warning event. | Invalid required input or client `llm`: 400 before provider work. |
| `context.prompt` | Build trusted instructions separate from JSON task data and server-selected 2,000-token request. | No alternate prompt/backend recovery. | Configuration/construction errors are not model-output failures; unexpected errors may be 500. |
| `context.call` | Obtain text, reported model, and usage from one provider invocation. | No application retry. | Provider, no-text, or deadline error: 502. |
| `context.decode` | Directly parse model text as JSON. | No fence stripping or JSON repair. | Invalid JSON: failed output attempt and endpoint, 502; wrong decoded shape proceeds to required validation. |
| `context.validate` | Validate all questions/options/checklist entries and the required artwork plan against the bounds above. | No semantic question/style validator or separate final-envelope pass. | Malformed required entries, even beyond retained caps, and artwork content defects: 502. |
| `context.normalize` | Trim/project valid fields, bound lists and repair artwork style fields. | Valid overflow, colour and size fallbacks and dropped accents log `context_clamped` and retain success at failure level 1. Routine trimming/projection is not a logged warning. | Required defects are not repaired by discarding excess tails; validation fails them. |
| `context.assemble` | Attach provider metadata and shared pricing usage to shaped content. | Missing cost stays null; token defaults are not evidence of zero consumption. | No further model call, inferred quality grade, or independent envelope-validation recovery. Unexpected assembly errors may be 500. |
| `context.respond` | Return complete HTTP 200 result. | Clamping succeeds with log warnings, not warning response fields. | Required input: 400; provider/output: 502; unexpected configuration/programming errors may be 500. |

## Execution limits and recovery

One single-turn model call runs per request, with a 2,000-token output ceiling and JSON output (`responseMimeType: application/json` on Vertex, JSON mode through OpenRouter). The timeout is 15 seconds, or the adapter's timeout: 60 seconds on `g-flash`. There is no application-level or SDK transport retry. The handler accepts an optional cancellation signal, which the router connects to client disconnect and the admission deadline ([API protection](../api-design.md#api-protection)). Cancellation aborts outstanding work and prevents new attempts, but does not prove remote billing stopped. Provider input and reply sizes follow the [shared provider bounds](../api-design.md#provider-work-bounds); oversize fails with 502 without truncation or another provider call. Client cancellation/stale-response suppression is a separate boundary, described in [guided creation](../design.md#guided-creation).

## Implementation references

- [`api/src/context/index.js`](../../api/src/context/index.js): `parseContextRequest`, `validateContextResponse`, `normalizeArtwork`, `performContext`, `handleContext`.
- [`api/src/context/prompt.js`](../../api/src/context/prompt.js): `buildContextPrompt`.
- [`api/src/context/prompt.txt`](../../api/src/context/prompt.txt): canonical semantic instructions.
- [`api/src/llms/timeout.js`](../../api/src/llms/timeout.js): single-call deadline and signal cleanup.
- [`api/src/pricing.js`](../../api/src/pricing.js): shared text usage accounting.
