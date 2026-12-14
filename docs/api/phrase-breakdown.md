---
kind: spec
status: current
summary: "POST /phrase-breakdown contract: exact-source contextual chunks, dictionary Words and Word/Chunk save targets."
sources: [api/src/phrase-breakdown/index.js, api/src/phrase-breakdown/prompt.js, api/src/phrase-breakdown/prompt.txt, api/src/schema/index.ts, api/src/reading.js, api/src/protection/body.js]
verified: 2026-12-14
---

# POST /phrase-breakdown

## Purpose and boundaries

Analyze the active occurrence of one Phrase independently of phrasebook creation. The model chooses meaningful chunks, teaching explanations, dictionary Words and proposed Word equivalence. Code owns the trust boundary: storage IDs are withheld from the model; source alignment, UTF-16 offsets, evidence, cards, target selection and final response validation are deterministic.

This endpoint keeps no content between calls. It makes one server-selected model call and returns a complete analysis, not partial required content. Analysis does not save anything. Source snapshots are exact historical content; refs are advisory navigation hints, not authority to reinterpret text or translation. See the [API overview](../api-design.md) for shared routing, backend selection, trust and usage conventions, and [shared cards](../card-schema.md#content-types) for Card/Candidate types. Structural validity and exact spans do not establish accurate teaching or pronunciation.

## Request and response

### Request

```json
{
  "schemaVersion": 2,
  "source": {
    "snapshot": {
      "lang": "ja",
      "text": "肉も魚も食べません。",
      "translation": "I don't eat meat or fish.",
      "reading": [["肉", "にく"], ["も", null], ["魚", "さかな"], ["も", null], ["食", "た"], ["べません。", null]]
    },
    "ref": {"cardId": "saved-card-id", "occurrenceId": "active-occurrence-id"}
  },
  "context": {
    "generation": {"seed": "vegan dinner", "ability": "basics", "answers": {}},
    "groupTitle": "Dietary restrictions",
    "speaker": "you"
  }
}
```

| Field | Required / bounds and meaning |
|---|---|
| `schemaVersion` | Required, exactly `2`; old request formats are rejected. |
| `source.snapshot` | Required exact active phrase form/translation. `lang` is `zh`, `ja`, `es`, `cs` or `uk`; text/translation are nonblank strings, each at most 2,000 UTF-16 units, and `text` must contain at least one non-punctuation/non-whitespace character. Optional nonblank `romanization` is at most 2,000 units; optional `reading` follows the exact alignment rules below. |
| `source.ref` | Optional `{cardId?,occurrenceId?}`; when present has at least one nonblank ID. IDs do not reach the model. |
| `context` | Optional active teaching context; may contain only `generation`, `groupTitle`, `speaker`. Do not substitute another phrasebook's situation. |
| `context.generation` | Optional complete `{seed,ability,answers}`. Seed is nonblank and at most 200 units; ability exactly `none`, `basics` or `conversational`; answers is a map with at most five nonblank labels/values, at most 200/500 units respectively. |
| `context.groupTitle` | Optional nonblank string, at most 500 units. |
| `context.speaker` | Optional `you` or `partner`. |

All present fields, including readings, are validated. Unknown keys (including client `llm`), null in place of optional fields, malformed required data and unsupported enums return `400`. Source text is **not trimmed**: its exact contents remain the offset basis, and the translation/readings remain those of the active occurrence. A present ReadingToken array is nonempty; each token is exactly `[nonemptyBase, nonblankAnnotation | null]`, and bases concatenate exactly to associated text, including whitespace and punctuation. See also [strict validation](../card-schema.md#strict-validation).

### Model task and raw output

The trusted prompt receives `JSON.stringify({source: request.source.snapshot, context?})`: the exact snapshot and optional active context, never storage IDs/refs. Trusted instructions remain separate from this untrusted task content. The model emits a smaller analysis shape, not wire cards or spans:

```ts
{chunks: [{
  text: string, gloss: string, role: string, explanation: string,
  equivalentWordIndex: number | null,
  words: [{surface?: string, occurrence?: number, text: string,
           translation: string, partOfSpeech: string, senseKey: string,
           reading?: ReadingToken[], romanization?: string}],
  grammar?: {name: string, note: string} | null,
  examples?: {text: string, translation: string,
              reading?: ReadingToken[], romanization?: string}[] | null
}]}
```

There are 1–32 raw chunks, each with nonempty text of at most 2,000 UTF-16 units. Unknown raw fields and malformed required fields are rejected. Every retained meaningful chunk requires nonblank gloss (≤500), role (≤200) and explanation (≤1,000 units), and 0–32 Words. Model Word text is nonblank and ≤2,000; its translation is nonblank and **≤500**, not the general card translation ceiling of 2,000. POS is one of `noun`, `verb`, `adjective`, `adverb`, `pronoun`, `determiner`, `preposition`, `postposition`, `conjunction`, `particle`, `interjection`, `numeral`, `expression`, `other`. `senseKey` is an English concept identifier matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`, at most 120 units.

Japanese/Chinese generated Words require dictionary-headword-aligned ReadingToken arrays with a nonblank annotation on every Han character (matching `/phrasebook`); inline reading notation in their Word text is rejected. When a Japanese/Chinese Word or example text contains no Han characters (or iteration/shime marks `々`/`〆`) and the model omits `reading` or returns an empty/null-base placeholder such as `null`, `[]` or `[[null, null]]`, the server normalizes it to `[[text, null]]`; non-empty mismatched readings still fail. Spanish (`es`, `es-ES`, `es-419`), Czech, French, and Ukrainian Words omit readings: any model `reading`, including `null`, is discarded before card validation. Ukrainian uses native Cyrillic, and omitted Word or example romanizations are populated deterministically with `ukrainianRomanization` (`api/src/reading.js`). Optional romanization is shaped with shared pronunciation helpers: Japanese can use mechanical fallback from its own readings; other supplied romanization passes the Latin-script helper (allowing Latin letters, combining marks, digits, punctuation, spaces, currency symbols, degree and basic math symbols). Retained romanization is nonblank and at most 2,000 units. Neither structural alignment nor mechanical shaping verifies phonetic accuracy. No fragment reading is manufactured by cutting a source reading token, and inflected source readings are never reused as dictionary-form readings.

Model `grammar` and `examples` are optional teaching extras. A missing or `null` value, or an empty `examples` array, omits the key from the response; absence is always valid. Each present value is checked on its own against exact fields and the wire limits below, and an invalid one is dropped instead of failing the analysis: a malformed `grammar`, any example that is malformed, repeats an earlier example's `text`, or comes after four valid ones, and both fields on a punctuation-only chunk. Japanese/Chinese example text must not contain inline reading notation and needs a `reading` aligned to it with a nonblank annotation on every Han character; example romanization is shaped as for Words, including the Japanese fallback from the example's own reading. Other languages discard any supplied example `reading`. The handler logs `breakdown_extras_dropped` with only the count and gives that request's usage event `failureLevel` 1. The prompt asks for a grammar note only when a chunk shows a reusable pattern, and for one or two examples, the second contrasting a close alternative when there is one, only on chunks worth reusing ([evaluation](../evals/results/2026-12-05-breakdown-grammar-examples.md)).

### Wire response, alignment and evidence

```ts
{
  schemaVersion: 2,
  chunks: {
    start: number, end: number, text: string,
    gloss: string, role: string, explanation: string,
    words: Candidate[], // Word only, 0..32
    target: {kind: 'word', index: number} | {kind: 'chunk', card: Chunk},
    grammar?: {name: string, note: string},
    examples?: {text: string, translation: string,
                reading?: ReadingToken[], romanization?: string}[] // 1..4
  }[],
  flags: ({code: 'word-source-missing', chunkIndex: number, wordIndex: number,
           reason: 'omitted' | 'unresolved'}
        | {code: 'reading-mismatch', chunkIndex: number, wordIndex: number}
        | {code: 'reading-mismatch', chunkIndex: number, exampleIndex: number})[],
  usage: {model: string, inputTokens: number, outputTokens: number,
          totalTokens: number, costUsd: number | null, durationMs: number}
}
```

The response has 1–32 ordered meaningful chunks. Exact UTF-16 `[start,end)` spans select each chunk's text in the original snapshot, do not split surrogate pairs, and cover every meaningful source character. Only punctuation/whitespace gaps are permitted. Positions cannot be guessed and chunks cannot be reordered. Punctuation-only chunks without Words and with null equivalence are discarded after alignment, without shifting retained offsets; Words/targets on such chunks and all-empty or all-punctuation analyses are invalid.

`grammar` and `examples` are optional per-chunk teaching extras; a chunk without either is valid. `grammar` names the pattern (nonblank `name`, ≤80 units) and explains it (nonblank `note`, ≤1,000). `examples` holds 1–4 further target-language sentences, each with nonblank `text` (≤500), distinct within the chunk, and a nonblank English `translation` (≤500). An empty array is invalid, so producers omit the key. Japanese/Chinese examples require a ReadingToken array whose bases concatenate to `text`; other languages must not carry an example `reading`. Optional example `romanization` is nonblank and at most 2,000 units. Neither field adds evidence, flags or a save target.

The prompt asks for a meaningful Word `surface` without surrounding whitespace, plus a zero-based `occurrence` selecting its left-to-right **overlapping** match inside that chunk. Code treats both as optional evidence hints. A resolvable surface is at most 2,000 units; occurrence must be an explicit nonnegative safe integer even for a unique surface. Code derives absolute offsets, source language, exact snapshot and optional refs. Every present Word Evidence must match the request's snapshot/refs, select nonempty meaningful text, avoid surrogate splits and stay inside the containing chunk. The server does not trust model IDs/snapshots, infer inflections or guess repeated occurrences.

A valid dictionary Word survives missing or unresolved hints without `sources`. For example, `眠い` remains a Word beside the source-aligned Chunk `眠くなってきたのかも` when the model wrongly supplies the dictionary form `眠い` as the encountered surface. Every source-less Word receives exactly one flag:

- `omitted`: **both** `surface` and `occurrence` were absent.
- `unresolved`: either hint was present but partial, malformed, unmatched, out of range or splitting a surrogate pair. Missing occurrence is unresolved even when the surface is unique.

Flag indexes refer to returned chunks/Words **after** punctuation-only chunks are removed. `flags` is required and empty when every Word has evidence and every reading passes the syllable check. Duplicate flags, bad indexes, flags for evidenced Words and unflagged source-less Words are invalid. Optional flags cannot excuse invalid required Words, readings, POS or senseKey; present evidence is still strict at the wire boundary.

A Chinese Word or example whose reading has a token with more or fewer pinyin syllables than Han characters, such as `["高兴", "gāo"]`, is kept with a `reading-mismatch` flag that names it by `wordIndex` or `exampleIndex` (owner decision 2026-12-10). The check is `readingSyllableMismatches` in `api/src/schema/index.ts`, described under [readings](phrasebook.md#readings-and-japanese-pronunciation). The validator rejects a `reading-mismatch` flag on a reading that passes the check, or a repeated one, but accepts a failing reading without a flag, so cached analyses from before the check stay valid. The request's source reading is not flagged: it is the phrase's own reading, and a defect there came from `/phrasebook`. The web app marks every shown reading that fails the check, including the source phrase and Chunk targets ([phrase breakdown (web)](../design.md#phrase-breakdown-web)). The handler logs `breakdown_reading_mismatch` with only the count.

### Equivalence and target choice

Every meaningful chunk has exactly one target; other distinct Words retain their own controls. `equivalentWordIndex` must be null or an in-range nonnegative integer; malformed/out-of-range values reject the analysis. A Word is the target only when its resolved source covers the chunk apart from edge punctuation/whitespace **and** its normalized dictionary text equals that edge-trimmed source span. Normalization is NFC plus trim, preserving accents and case; it does not stem or case-fold. When `equivalentWordIndex` is null, the server applies the same test to each Word and uses the first that passes; otherwise the target is a contextual Chunk. The model often leaves the index null for a chunk that is exactly one of its Words (见到 with the Word 见到, 你们。 with 你们: 4 of 24 local chunks on 2026-12-10), which showed the same item twice as a Chunk and a Word (owner report, 2026-12-10).

An in-range claim lacking evidence, covering only part of the chunk or naming a different dictionary form safely falls back to a Chunk, retaining every valid Word. Examples:

| Source and Word | Result |
|---|---|
| `caluroso` / `caluroso`, exact evidence | One Word target. |
| `肉も` / `肉` | Distinct contextual Chunk and Word targets; partial coverage is not equivalence. |
| `食べません` / `食べる` | Distinct Chunk and dictionary Word targets; inflection is not equivalence. |
| `aqui.` / `aquí` | Distinct targets; accent differences are preserved rather than failing the entire analysis. |

A Chunk target preserves exact source text/evidence, `translation = gloss`, role and explanation. Contextual rendering uses the original snapshot, not fabricated sliced readings. The final shared validator rechecks target equivalence, exact snapshots/refs, spans/coverage, cards and flags against the **full original request**, and rejects an invalid Word target.

`usage` follows shared accounting: actual reply model ID, nonnegative integer token counts with `totalTokens = inputTokens + outputTokens`, finite nonnegative charge/estimate or `null` for unknown cost, and rounded wall-clock duration. Usage does not establish learning quality.

### Client boundary

The web validates the full response against the exact request before using or caching it, and renders a chunk's grammar note and examples only when present. Cache keys include refs, context and readings; cached analysis is not authoritative storage IDs or stars. Opening, retrying, regenerating, closing and clearing cache do not implicitly save content. Only explicit starring performs a durable save/membership operation, preserving exact evidence snapshots. Detailed cache, stale-result, regeneration and close behavior is authoritative in [phrase breakdown (web)](../design.md#phrase-breakdown-web); persistence, identity, stars and saved teaching ownership are in [contextual presentation](../library-lifecycle.md#contextual-presentation) and [atomic lifecycle](../library-lifecycle.md#atomic-lifecycle). Client cache/save outcomes are not API stages.

## Pipeline and step outcomes

These IDs name logical checkpoints, not an additional log emitted for every row. Classify scoped success/warning/failure using the [shared criteria](../evals/index.md#step-outcomes-and-criteria), not merely the presence of an error or normalization. Runtime failure levels stay out of the wire response. Bounds and exact-source requirements above apply to this single pipeline description.

| Step | Responsibility / success | Warning / recovery | Failure |
|---|---|---|---|
| `breakdown.request` | Shared request parser validates exact snapshot, optional refs/context, language, readings and bounds. | Source text remains untrimmed and exact. | Unknown/invalid fields or old request format: `400`. |
| `breakdown.prompt` | Trusted builder serializes snapshot and active context without storage IDs/refs. | No substituted prompt or source. | Required task/build failure cannot yield analysis. |
| `breakdown.call` | Timeout helper/provider returns one reply, model and usage. | No application retry, even for optional hints. | Provider failure/timeout: `502`. The optional handler signal cancels the call on client disconnect or the admission deadline. |
| `breakdown.decode` | Direct model JSON parser decodes the reply. | No fence stripping or arbitrary repair. | Malformed JSON: `502`, no retry. |
| `breakdown.analysis.validate` | Validate bounded chunk teaching fields, required Word data, optional grammar/examples and equivalence index. | Optional evidence can be absent/unresolved; missing, `null` or empty grammar/examples are omitted; invalid grammar or examples are dropped one by one (`breakdown_extras_dropped`, count only). | Unknown/malformed required fields, invalid Words or malformed/out-of-range equivalence reject analysis. |
| `breakdown.align` | Exact ordered chunk text becomes UTF-16 spans covering meaningful source. | Punctuation/whitespace-only gaps are allowed. | Guessed positions, surrogate splits, missing meaningful text or reordered chunks fail. |
| `breakdown.normalize` | Retain meaningful chunks and language-appropriate Word and example fields. | Remove empty punctuation chunks, dropping any grammar/examples they carried, discard non-Japanese/Chinese Word and example readings, and normalize omitted/empty/null-base readings on non-Han Japanese/Chinese Words and examples to `[[text, null]]`; ordinary shaping has no dedicated warning. | Words/targets on punctuation-only chunks or all-empty analyses are invalid. |
| `breakdown.enrich` | Resolve optional surface/occurrence to exact snapshot/ref/span. | Missing/unresolved hints retain valid Words and add `word-source-missing`, reason `omitted` or `unresolved`. | Never infer inflections or guess repeated positions; evidence cannot rescue invalid required content. |
| `breakdown.assemble` | Construct one Word or contextual Chunk target per meaningful chunk, flags and usage. | Null equivalence uses the first Word that passes the equivalence test, else Chunk; in-range unsuitable Word claim safely falls back to Chunk, preserving Words, without dedicated runtime warning. A Chinese Word or example reading that fails the syllable check is kept with `reading-mismatch` (`breakdown_reading_mismatch`, count only). | Malformed/out-of-range index or invalid required target/card fails. |
| `breakdown.validate` | Shared wire validator checks complete response against original request: spans/coverage, cards, evidence/ref containment, equivalence and flags. | Source-less Words must each have exactly one flag. | Invalid final analysis: `502`, no retry. |
| `breakdown.respond` | Handler returns complete `200` analysis. | Source warnings permit success/level 1; current usage level is flag-based, not every logical normalization. | Invalid required work returns controlled error, not partial analysis; client cache/save outcomes stay separate. |

`breakdown.quality` reviews teaching accuracy, target choice, dictionary meaning and pronunciation. It is **evaluation-only**, not an emitted runtime stage, semantic retry trigger or automatic endpoint failure threshold. Exact spans alone do not establish accurate explanation.

## Execution limits and recovery

- One server-selected provider call has a 4,096-output-token ceiling and default 15-second deadline; an alternate adapter uses its configured timeout.
- There is no application-level or SDK transport retry, including malformed required output or missing optional evidence. Optional evidence recovery never requests another model call.
- Invalid input returns `400`; provider failure, timeout, malformed JSON and invalid required analysis return `502`. Configuration/programming failures may return `500` under shared handling.
- The optional handler signal carries the router's disconnect and admission-deadline cancellation to provider work ([API protection](../api-design.md#api-protection)). Cancellation prevents new attempts but does not prove remote billing stopped. A web close can abort fetch and suppress stale UI updates without cancelling an already committed save; server work and client persistence have distinct lifetimes.
- Provider input and reply sizes follow the [shared provider bounds](../api-design.md#provider-work-bounds); oversize fails with `502`, without truncation or another call.

## Known implementation gaps

- The request body limit is the API's 64 KiB maximum (`BODY_LIMITS` in `api/src/protection/body.js`), but the field checks do not bound the total size: reading annotations and the `ref` IDs have no length limit. A field-valid request can therefore be refused with 413; for example, a 2,000-unit Japanese snapshot with one reading token per character is about 73 KB. Real cards are far smaller.
- Successful usage `failureLevel` is currently derived from whether `flags` (including `reading-mismatch`) is nonempty or any grammar or example was dropped; it does not individually report every pronunciation normalization or safe equivalence fallback. Such shaping must not be described as an emitted warning when none is recorded.
- The prompt (`api/src/phrase-breakdown/prompt.txt`) asks for a grammar note only when a chunk shows a reusable pattern and for 1–2 examples only on chunks worth reusing, so many chunks have neither. Example readings are checked for alignment with the example text, not for correctness: a wrong but aligned reading reaches the learner ([evaluation](../evals/results/2026-12-05-breakdown-grammar-examples.md)).
- A client whose validator predates `reading-mismatch` rejects a response that carries it, as for the extras below (web builds before 2026-12-10 and iOS builds before 2026-12-12).
- Clients whose validator predates `grammar` and `examples` reject any chunk carrying them, so their breakdowns fail with an invalid-response error (web builds before 2026-12-05 and iOS builds before 2026-12-12; see [API deployment](deployment.md#production) for what each environment runs). `schemaVersion` stays 2 and the extras are not opt-in. The owner accepted this on 2026-12-05 because neither client is live.

## Implementation references

- [`api/src/phrase-breakdown/index.js`](../../api/src/phrase-breakdown/index.js): `parsePhraseBreakdownRequest`, `validatePhraseBreakdownResponse`, `performPhraseBreakdown`, `handlePhraseBreakdown`, alignment, evidence and target construction.
- [`api/src/phrase-breakdown/prompt.js`](../../api/src/phrase-breakdown/prompt.js): trusted snapshot/task builder; [`prompt.txt`](../../api/src/phrase-breakdown/prompt.txt): canonical contextual-teaching prompt.
- [`api/src/schema/index.ts`](../../api/src/schema/index.ts): `validateBreakdownRequest`, `validateBreakdownResponse` and shared card, reading and evidence validators.
- [`api/src/reading.js`](../../api/src/reading.js): shared pure pronunciation helpers; [`api/src/llms/timeout.js`](../../api/src/llms/timeout.js): shared single-call timeout helper.
