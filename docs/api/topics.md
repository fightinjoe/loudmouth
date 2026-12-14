---
kind: spec
status: current
summary: "POST /topics contract: revises /context draft topics using the learner's answers and ability in one fast model call."
sources: [api/src/topics/index.js, api/src/topics/prompt.js, api/src/topics/prompt.txt, api/src/schema/index.ts, api/src/protection/body.js, api/src/protection/policy.js]
verified: 2026-12-14
---

# POST /topics

## Purpose and boundaries

Second step of guided creation: after the learner answers the clarifying questions from [`/context`](context.md), one fast model call revises `/context`'s `draftTopics` to reflect the learner's answers and ability, returning the conversation checklist shown before [`/phrasebook`](phrasebook.md) generation. The API retains no session state. See the [API overview](../api-design.md) for shared routing, trust, admission, and usage conventions.

## Request and response

### Request

```json
{
  "seed": "dinner at a friend's house, I'm allergic to sesame",
  "language": "es",
  "ability": "basics",
  "answers": { "How does a reaction start?": "From traces or shared cookware" },
  "draftTopics": [
    { "label": "Explain the allergy", "checked": true },
    { "label": "Ask about dishes", "checked": true }
  ]
}
```

| Field | Required | Rules |
|---|---|---|
| `seed` | yes | Nonblank string, at most 200 characters before trimming. |
| `language` | yes | One of `zh`, `ja`, `es`, `es-ES`, `es-419`, `cs`, `uk`, `fr`. |
| `ability` | yes | `none`, `basics`, or `conversational`. |
| `answers` | yes | JSON object with 0–5 entries; keys 1–200 chars, values 1–500 chars. |
| `draftTopics` | yes | Array of 1–6 `{ label, checked }` items (`label` 1–120 chars, boolean `checked`). |

Client-supplied `llm` and unknown fields are rejected with `400`. Body limit is 32 KiB (`BODY_LIMITS['/topics']` in `api/src/protection/body.js`), route weight is `3` (`api/src/protection/policy.js`).

### Response

```ts
{
  checklist: { label: string; checked: boolean }[];
  usage: {
    model: string; inputTokens: number; outputTokens: number; totalTokens: number;
    costUsd: number | null; durationMs: number;
  };
}
```

Validates 1–6 unique trimmed nonblank labels (≤ 120 characters) and boolean `checked` through `validateTopicsResponse` (`api/src/schema/index.ts`). Excess valid items beyond `PHRASEBOOK_MAX_TOPICS` (6) are clamped with a `topics_clamped` warning; malformed or duplicate labels fail with `502`.

## Execution limits and implementation references

- Uses `LLM_BACKEND_DEFAULT` (`registry[getBackendName()]`), `TOPICS_MAX_TOKENS = 600`, `TOPICS_TIMEOUT_MS = 15000`, single call, no application retries.
- [`api/src/topics/index.js`](../../api/src/topics/index.js): `parseTopicsRequest`, `validateTopicsResponse`, `performTopics`, `handleTopics`.
- [`api/src/topics/prompt.js`](../../api/src/topics/prompt.js) and [`api/src/topics/prompt.txt`](../../api/src/topics/prompt.txt): builds trusted instructions separate from JSON-serialized task input.
