---
kind: spec
status: current
summary: POST /phrasebook wire contract, model authoring tasks, soft repair rules, readings, quality limitations and implementation references.
sources: [api/src/phrasebook/parse.js, api/src/phrasebook/prompt.js, api/src/phrasebook/prompt.txt, api/src/phrasebook/translate-prompt.txt, api/src/phrasebook/reading-rules-ja.txt, api/src/phrasebook/reading-rules-zh.txt, api/src/reading.js, api/src/ability.js, api/src/schema/index.ts]
verified: 2026-12-14
---

# POST /phrasebook

## Purpose and boundaries

Generate four sections for every selected topic: **Things to say**, **Likely exchanges**, **Words** (organized into titled families), and a linear **Example conversation**, in that display order. English authors the material; translation receives the complete topic, not a request to score or select lines. Alternatives are explicit response arrays within an exchange turn, never inferred from adjacent speakers. Code owns validation, index association, readings, evidence, UUIDs, flags and usage. Optional evidence never decides whether an otherwise valid Word survives.

The API keeps no phrasebook content and returns a complete response, not streamed or partial required content. Generation and translation backends are independently server-owned; the client cannot select them. Execution stages, concurrency, retry budgets and recovery live in [POST /phrasebook pipeline and limits](phrasebook-pipeline.md). See the [API overview](../api-design.md) for shared routing, [admission](../api-design.md#api-protection), backend configuration, trust and accounting conventions, and [card content and validation](../card-schema.md#content-types) for shared types. Structural acceptance is not a guarantee of translation, pronunciation or teaching quality.

## Request and response

### Request

```json
{
  "seed": "ordering vegan food",
  "language": "ja",
  "ability": "basics",
  "answers": {"Where are you eating?": "Standard restaurant"},
  "checklist": ["State my dietary restrictions", "Ask about hidden ingredients"]
}
```

| Field | Rules |
|---|---|
| `seed` | Required nonblank string, at most 200 UTF-16 units after trimming. |
| `language` | Required: `zh`, `ja`, `es`, `es-ES`, `es-419`, `cs`, `uk` or `fr`. `es-ES` targets Peninsular (Spain) Spanish, `es-419` targets Latin American Spanish, and Ukrainian uses native Cyrillic with deterministic Latin romanization. |
| `ability` | Exactly `none`, `basics` or `conversational`; missing or invalid values, including wrong types, casing or whitespace, are ignored and default to `basics`. Only the sanitized enum reaches prompts. |
| `answers` | Required question-to-answer string map, possibly empty; at most five entries, labels at most 200 and values at most 500 units after trimming. |
| `checklist` | Required ordered list of 1–6 nonblank topic strings (`PHRASEBOOK_MAX_TOPICS` in `api/src/schema/index.ts`), each at most 120 units after trimming. Duplicate topics are allowed. |
| `llm` | Rejected; requests cannot override server backend selection. |

Seed, answer labels/values and topics must remain nonempty after trimming. Trimmed answer-key collisions return `400`. Ability controls which material is worth spending lines on, not grammar difficulty: `none` includes first-week language, `basics` assumes it, and `conversational` prioritizes situation-specific language. At every level, generic language (greetings, thanks, apologies, polite openers, "Could you help me?") stays out of Things to say and Words; `none` learners meet it in Likely exchanges and the Example conversation. The prompt also asks for English-only output, no "Do you speak English?" line, nothing that belongs to another topic of the same request, and at most one alternative on a turn after the first, used only when the outcome differs; the parser accepts any number of alternatives on every turn and flags more than three responses (counts below). The learner chooses the topic count.

### Model tasks and raw authoring output

Every call keeps fixed teaching instructions separate from the user's task data. [`english.prompt`](phrasebook-pipeline.md#english-generation) does **not** ask a model to write a custom prompt or substitute the seed into `prompt.txt`. It pairs that unchanged file with a JSON string containing `{seed,language,ability,answers,topic,otherTopics}`: `topic` is **one** checklist entry and `otherTopics` lists the request's other entries in order, so each call knows which subjects belong to other chapters. `generationTasks` in `api/src/phrasebook/index.js` owns that split. The reply carries no title; code attaches the requested one. The English model is asked to return:

```ts
type EnglishModelOutput = {
  thingsToSay: string[];
  likelyExchanges: {
    title: string;
    turns: {speaker: 'you' | 'partner'; say: string; or?: string[]}[];
  }[];
  words: {title: string; items: string[]}[];
  exampleConversation: {speaker: 'you' | 'partner'; text: string}[];
};
```

A turn's `say` is its main line and `or` holds alternatives for that turn; read in order, the `say` lines are the exchange, and code reads each turn as one response array `[say, ...or]`. The same shape is sent to the provider as an enforced response schema (`buildGenerationResponseJsonSchema`) that also caps each list at the size the prompt asks for: 1–8 Things to say, 1–4 exchanges of 2–4 turns with at most one `or` line, at most three Word families of two to six items, and 2–10 example lines (owner decision 2026-11-14). The parser does not rely on those caps: a provider that ignores them is caught by the repair and count rules below. English entries are nonblank strings of at most 2,000 UTF-16 units; exchange and family titles are at most 120 units. Each section has a minimum and no maximum: Things to say needs at least one phrase; Likely exchanges at least one titled exchange of at least two turns with at least one response each; Example conversation at least two lines; Words may be empty, and each family needs at least two words. Either speaker may start, and consecutive turns may share a speaker. Unknown fields at any level reject that entry; on the reply, including a `title`, a `topics` wrapper or legacy `alternative` or `featuredPhraseIds` markers, they make the whole reply unreadable.

English replies are repaired entry by entry rather than rejected as a whole (owner decisions 2026-11-13). Each repair is reported as a response flag:

| Defect | Handling | Flag |
|---|---|---|
| Blank, oversized, wrong-typed or malformed entry (phrase, response, turn, line, word, exchange or family) | Dropped | `content-dropped`, reason `invalid-entry` |
| Exchange left with fewer than two turns | Dropped | `content-dropped`, reason `too-few-turns` |
| Word family left with one word | The word joins the nearest earlier family with two or more words, else the first later one; without such a family, lone words join the first lone word's family | `word-family-merged` with the receiving `familyIndex` |
| Lone word with no other family | Dropped | `content-dropped`, reason `single-word-family` |
| Same speaker on consecutive turns or lines | Kept: a speaker can say two things in a row, which should not be grouped into one response | `speaker-repeated` with `lineIndex` (and `exchangeIndex`) |
| Section missing, wrong type, or below its minimum after drops | One more full-topic attempt; each section is taken from the earliest attempt that could use it | `section-missing` with an empty section if no attempt could use it |

A reply that cannot be read at all (invalid JSON, a value that is not an object, an unknown top-level field, or a completion that is empty or cut off at the token limit) uses the same single extra attempt; a missing top-level field is a missing section, as in the table. The request fails with `502` only when no attempt for a topic was readable, or when the combined topic has no phrases (Things to say, Likely exchanges and Example conversation all missing).

Nothing is trimmed or rejected for being too long. Counts above these limits (`PHRASEBOOK_COUNT_LIMITS` in `api/src/schema/index.ts`) are kept and reported as `count-overrun` flags at failure level 1 (owner decisions 2026-11-13; the Words limit rose from 10 to 18, the three families of six the prompt asks for, on 2026-11-14):

| `section` | Counted | Flagged above |
|---|---|---|
| `thingsToSay` | Things to say phrases | 8 |
| `likelyExchanges` | Exchanges in the topic | 4 |
| `exchangeTurns` | Turns in one exchange (`exchangeIndex`) | 6 |
| `responses` | Alternative responses in one turn (`exchangeIndex`, `lineIndex`) | 3 |
| `exampleConversation` | Example conversation lines | 12 |
| `words` | Words across all families of the topic | 18 |

[`translation.prompt`](phrasebook-pipeline.md#translation) pairs the translation instructions and language reading rules with `{seed,language,ability,answers,topic}` as a JSON string. `topic` is one accepted four-section English topic in which every phrase and Word is `{key, text}` (`keyedTranslationTopic` in `api/src/phrasebook/parse.js`; exchange turns hold their responses in `options`). Keys follow `translationKeys`: `s<i>` for Things to say, `x<exchange>.<turn>.<option>` for exchange responses, `c<i>` for example lines and `w<family>.<item>` for Words. The translation model is asked to return translated strings and word descriptions, each with its key, not cards, IDs or source snapshots:

```ts
type TranslationModelOutput = {
  phrases: string[]; // "key|text", Japanese "key|text|romanization"
  words: {key: string; target: string; partOfSpeech: string; senseKey: string;
          romanization?: string; // Japanese only
          source?: {phraseKey: string; surface: string; occurrence: number}}[];
};
```

Each translation is matched to its English entry by key, never by position (owner decision 2026-12-04), so a skipped or reordered entry cannot shift later lines onto the wrong English. Phrases are compact strings because one object per line roughly doubled output tokens, and a schema with one property per key is too complex for Vertex on large Japanese topics; the response schema (`buildTranslationResponseJsonSchema`) carries no item counts and grows with the topic only through the enums of valid Word keys and source phrase keys, so code checks phrase keys and completeness. In a before-and-after test the keyed strings cost about 16% more and added about 0.3 s per Spanish topic ([record](../evals/results/2026-12-04-keyed-translation.md)). IDs and nesting are reconstructed by code. Target strings are trimmed, nonblank and at most 2,000 units, and must remain nonblank after stray reading brackets are removed. Word targets are dictionary forms; POS must be one of `noun`, `verb`, `adjective`, `adverb`, `pronoun`, `determiner`, `preposition`, `postposition`, `conjunction`, `particle`, `interjection`, `numeral`, `expression`, `other`. `senseKey` is an English concept identifier matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`, at most 120 units. English family items supply each Word's displayed translation. Unknown top-level fields are rejected outside explicitly recoverable enrichment.

Translated items are repaired or dropped rather than rejected as a whole (owner decision 2026-12-03: content checks are soft; only a topic with nothing usable fails). `validateTranslationResponse` returns the English topic without the dropped entries, and assembly uses it. Each drop is a response flag; repairs are logged as `phrasebook_translation_repair` at level 1:

| Defect | Handling | Flag |
|---|---|---|
| Unreadable reply, unknown top-level field, or `phrases` or `words` not an array | The attempt is rejected. One more attempt if the topic's budget allows | – |
| Unknown, duplicate or malformed key | Ignored; the first entry for a key wins | – (logged) |
| English entry whose key is missing | It has no translation and is handled as an invalid entry below | as below |
| Part of speech in the wrong case, or unknown | Lowercased, or `other` | – (logged) |
| Malformed or missing `senseKey` | Rebuilt from it, else from the English Word | – (logged) |
| Word with an invalid target, unknown fields, or (`ja`, `zh`) a Han character without a reading | Dropped | `content-dropped`, section `words`, reason `invalid-entry` |
| Word family left with one Word | Dropped | `content-dropped`, reason `single-word-family` |
| Things to say line or alternative exchange response with an invalid target, or (`ja`, `zh`) a Han character without a reading | Dropped | `content-dropped`, reason `invalid-entry`; `section-missing` when Things to say is left empty |
| Conversation line (an exchange turn's first response or an example line) whose only problem is a Han character without a reading (`ja`, `zh`) | Kept without that reading (interim, owner decision 2026-12-04): dropping it would reject the topic | – (logged) |
| Conversation line with no usable translation (missing key, blank or invalid target) | The attempt is rejected, as above; its `validation_error` names the line ([diagnostics](operations.md#structured-diagnostics)). A "translation unavailable" display is [planned](../todo/backlog/translation-unavailable.md) instead | – |
| Word source whose phrase key is unknown or was dropped | Source removed | `vocab-source-missing` |
| Chinese phrase or Word whose reading misses or adds a syllable, such as 很高[hěn] | Kept; the web app marks it ([readings](#readings-and-japanese-pronunciation)) | `reading-mismatch` |

An English `word-family-merged` flag follows its family's new index, and is removed with the family.

The native translation schema uses `phrases` (keyed strings) and `words` (keyed objects, with a romanization for Japanese). Native schema constraints do not repair malformed JSON or establish linguistic correctness; adapters without schema support retain prompt/validation handling.

### Wire response and source evidence

```ts
{
  schemaVersion: 4,
  title: string,
  groups: {
    id: string, title: string,
    thingsToSay: {id: string, card: Phrase}[],
    likelyExchanges: {
      id: string, title: string,
      lines: {speaker: 'you' | 'partner', responses: {id: string, card: Phrase}[]}[]
    }[],
    words: {id: string, title: string, items: Candidate[]}[], // Word cards only
    exampleConversation: {id: string, card: Phrase, speaker: 'you' | 'partner'}[]
  }[],
  flags: ({code: 'vocab-source-missing', groupIndex: number,
           wordIndex: number, reason: 'unresolved'}
        | {code: 'count-overrun', groupIndex: number, section: string,
           received: number, limit: number,
           exchangeIndex?: number, lineIndex?: number}
        | {code: 'content-dropped', groupIndex: number, section: Section,
           reason: 'invalid-entry' | 'too-few-turns' | 'single-word-family'}
        | {code: 'word-family-merged', groupIndex: number, section: 'words',
           familyIndex: number}
        | {code: 'speaker-repeated', groupIndex: number,
           section: 'likelyExchanges' | 'exampleConversation',
           exchangeIndex?: number, lineIndex: number}
        | {code: 'section-missing', groupIndex: number, section: Section}
        | {code: 'reading-mismatch', groupIndex: number, section: Section,
           index?: number, exchangeIndex?: number, lineIndex?: number,
           responseIndex?: number, wordIndex?: number})[],
  // Section = 'thingsToSay' | 'likelyExchanges' | 'words' | 'exampleConversation'
  usage: {model: string, inputTokens: number, outputTokens: number,
          totalTokens: number, costUsd: number | null, durationMs: number}
}
```

There are 1–6 groups in original request order, each with the exact submitted topic title and the section minimums above, except that Things to say, Likely exchanges and Example conversation may be empty when, and only when, a `section-missing` flag names them. Response `title` remains the seed fallback; independent local naming is unchanged. Title/group-title bounds are 200/120 units. Server UUIDs identify groups, exchanges, families and draft occurrences. Phrase occurrence IDs remain globally unique even for equal target text. Things to say carries no speaker; exchanges attach the speaker to each turn, and the linear example attaches it to each line. No section accepts `alternative` flags. Legacy `essentials`, `vocab`, `dialogue`, `phrases`, `featuredPhraseIds` and score fields are not v4 and are rejected. Flags must reference a group and match the content: a `count-overrun` reports a real count above its section limit, with `exchangeIndex` exactly for `exchangeTurns` and `responses` and `lineIndex` exactly for `responses`; a `speaker-repeated` turn repeats the previous turn's speaker; a `section-missing` section is empty; a `word-family-merged` index is a family; a `reading-mismatch` locates a card that fails the [syllable check](#readings-and-japanese-pronunciation) by section: `index`, `exchangeIndex`/`lineIndex`/`responseIndex`, flat `wordIndex`, or `lineIndex`. Such a flag on a passing card is rejected; a failing card may be unflagged. Duplicate identifying flags are rejected; `content-dropped` and `word-family-merged` may repeat. Every flag is logged as a `phrasebook_flag` event.

Phrase/Word text and English translation are nonblank, at most 2,000 units. Optional romanization is nonblank and at most 2,000 units. Cards carry no storage metadata. `ReadingToken` is exactly `[nonemptyBase, nonblankAnnotation | null]`; a present reading is nonempty and its bases concatenate exactly to card text. Generated Japanese/Chinese Words require their own dictionary-headword-aligned readings; source readings are not an inflection heuristic. See also [shared strict validation](../card-schema.md#strict-validation).

A Word `source` selects a translated phrase in the same topic by its `phraseKey`, which code maps to the kept phrase's flat index. Its `surface` is nonblank, at most 2,000 units, unpadded, contains a letter or number, and has no reading markup. Its explicitly supplied nonnegative integer `occurrence` selects a left-to-right **overlapping** exact match after inline readings are normalized. Even a unique surface requires an occurrence; code never guesses positions or inflections or uses English substrings. For example, a unique surface without `occurrence` is unresolved rather than implicitly occurrence 0.

Code constructs the exact source snapshot, UTF-16 `[start,end)` span and draft occurrence ref. Evidence must stay within that phrase, select meaningful text, not split surrogate pairs, and cannot cross topics or mismatch snapshots. Refs are advisory; snapshots remain the historical source of truth. Omitted source produces neither evidence nor a flag. Present but unresolved source is dropped with `vocab-source-missing` / `unresolved`, preserving the valid Word; required target/POS/senseKey and reading validation remain strict. `wordIndex` addresses the flattened family/item order, not a family-local index.

`usage` uses actual reply model IDs, nonnegative integer token counts (`totalTokens = inputTokens + outputTokens`), finite nonnegative cost or `null`, and rounded wall-clock milliseconds. Failed validation attempts and provider-error replies with usage contribute known usage; any unknown cost component keeps aggregate cost null. Overlapping calls are not added as latency.

### Readings and Japanese pronunciation

Kanji/hanzi `base[reading]` runs become ReadingToken pairs; stray bracket annotations are removed. Japanese kana/katakana are not ruby-annotated, and adjacent unannotated tokens merge. Language reading rules are inserted into `{{READING_RULES}}`; Spanish (`es`, `es-ES`, `es-419`), Czech, French, and Ukrainian insert an empty string. Ukrainian phrases and Words receive deterministic Cabinet of Ministers (2010) Cyrillic-to-Latin romanization via `ukrainianRomanization` (`api/src/reading.js`).

Each Japanese phrase and Word carries its own romanization. Nonempty Latin-script romanizations are retained. A missing or invalid one uses WanaKana conversion of that target's kana and inline readings. Fallback or omission logs `phrasebook_romanization_fallback`, level 1, without a chunk retry or `502`. Japanese and Chinese Words, Things to say lines and alternative responses with a Han character but no reading are dropped; conversation lines are kept without that reading (see the soft-check table above).

A Chinese reading token needs one pinyin syllable per Han character; the translation model sometimes writes 很高[hěn] (no gāo) or 一[yībàn]. `readingSyllableMismatches` (`api/src/schema/index.ts`) splits the annotation into toneless syllables (one that starts with a, o or e needs a separator before it, as in standard pinyin; 儿 may be an erhua `r`) and fails a token with no split of one syllable per character. 谢谢[xièxie] passes; non-pinyin annotations and Japanese are not judged. A failing card is kept with `reading-mismatch` (owner decision 2026-12-10); a prompt fix is [planned](../todo/backlog/chinese-reading-syllables.md).

The Japanese prompt requires modified Hepburn with learner-readable spacing: particles は/へ/を are `wa`/`e`/`o` by grammatical function, inflected endings stay attached, and `desu` is separate. Long vowels use macrons, including katakana ー, while conventional `ei`/`ii` remain. Small っ doubles consonants (`matcha` before `ch`); syllabic `n` uses an apostrophe before vowels/`y` (`kin'en`, `shin'yō`). Sentence starts and proper names are capitalized. 私はビーガンです。 should become `Watashi wa bīgan desu.`. These are prompt requirements, not schema guarantees.

Mechanical fallback is narrower: it inserts a space before ruby-annotated runs, changes segment-final `ha` to `wa` before whitespace/punctuation/end, and capitalizes phrase output. Thus `これには出汁[だし]が入[はい]っていますか` becomes `Koreniwa dashiga haitteimasuka`. Internal `ha` is unchanged; genuine words ending in `ha` can also change. Other particle readings/macron conventions remain mechanical. Valid model romanization is never rewritten, and the Latin-script check does not prove Hepburn correctness. Existing stored cards are not rewritten.

### Client boundary

The client must validate the **full** response and submitted checklist association before filtering selected original indexes; duplicate titles are not identity. Generation finishing causes no implicit save or navigation. A stored selected topic may have no Things to say after client deduplication, but the incoming response must still meet the bounds above. Word placements are never deduplicated across topics. Detailed setup, selection, invalidation and retry interactions belong to [guided creation](../web/guided-creation.md#guided-creation); commit/deduplication, ID/ref remapping, stars and namespace ownership belong to [atomic lifecycle](../library-lifecycle.md#atomic-lifecycle) and [namespace isolation](../library-lifecycle.md#namespace-isolation-and-backup). Evidence always preserves its exact original snapshot/span, even if a client removes the referenced draft occurrence. Web builds before 2026-12-10 and the iOS Core validator, which has no port of the check, reject a response with `reading-mismatch`; neither client is live.

## Pipeline, limits and recovery

Logical generation/translation step boundaries, intermediate data shapes, concurrency, per-topic call budgets, DeepSeek fallback, deadlines and settlement accounting live in [POST /phrasebook pipeline and limits](phrasebook-pipeline.md).

## Quality limitations

- Explicit response arrays preserve options within each exchange turn; they do not establish that options are meaningfully different rather than paraphrases.
- **Low-priority quality warning:** structural validation does not determine whether a later exchange turn is a sensible continuation after every preceding alternative. Continuation semantics remain unvalidated; no runtime diagnostic is emitted for this quality warning, and there is no semantic rejection or additional blocking quality call.
- Word families are an authoring target, not a semantic guarantee: broad topic buckets, mixed categories and near-duplicate Words can still occur. Structural bounds do not prove usefulness.
- Meaning, pronunciation, dictionary-form and source-evidence errors remain possible despite valid output. There is no accepted linguistic baseline or broad quality certification.
- A topic generated by the fallback model is thinner than a DeepSeek one ([candidate R4 evaluation](../evals/results/2026-11-14-english-prompt-candidate-r4.md)), so a phrasebook can mix two densities when only some topics hit a rate limit.
- Speaker order is not guaranteed: an exchange or example can contain two turns in a row by one speaker (flagged `speaker-repeated`).
- Chinese readings can drop or add a syllable (`reading-mismatch`): each of the three local Chinese phrasebooks of 2026-12-10 had 3 to 9 such cards ([defect collection](../evals/defects.md)).

Integration runs are recorded in the [evaluation results ledger](../evals/results.md).

## Implementation references

- [`api/src/phrasebook/index.js`](../../api/src/phrasebook/index.js): `generationTasks`, `buildGenerationResponseJsonSchema`, `generateTopic`, `generateTopics`, `translateTopic`, `translateTopics`, `performPhrasebook`, `handlePhrasebook`; scheduling, fallback, deadlines and cancellation.
- [`api/src/phrasebook/parse.js`](../../api/src/phrasebook/parse.js): request parsing, `readGenerationReply`, `combineGenerationAttempts`, `validateGenerationResponse` (both for one attempt), `validateTranslationResponse`, `assemblePhrasebook`.
- [`api/src/phrasebook/prompt.js`](../../api/src/phrasebook/prompt.js): trusted task builders; [`prompt.txt`](../../api/src/phrasebook/prompt.txt) and [`translate-prompt.txt`](../../api/src/phrasebook/translate-prompt.txt): canonical prompts; [`reading-rules-ja.txt`](../../api/src/phrasebook/reading-rules-ja.txt) and [`reading-rules-zh.txt`](../../api/src/phrasebook/reading-rules-zh.txt): reading requirements.
- [`api/src/reading.js`](../../api/src/reading.js): shared pure pronunciation helpers.
- [`api/src/schema/index.ts`](../../api/src/schema/index.ts): `validatePhrasebookResponse` and shared card/evidence/wire validation; [`api/src/pricing.js`](../../api/src/pricing.js): cost accounting.
