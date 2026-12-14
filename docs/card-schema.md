---
kind: spec
status: current
summary: Normative v2 common card/exchange/breakdown contract and v4 four-section phrasebook wire shapes, validation and identity rules.
sources: [api/src/schema/index.ts]
verified: 2026-12-14
---

# Card schema

Common cards, content exchange and breakdown use v2. Four-section phrasebooks and full-library backups use v4. The canonical executable content types and validators live in `api/src/schema/index.ts` (`@catchphrase/card-schema`). Client IndexedDB tables, atomic commit/star/reorder lifecycle, backup/restore, illustration persistence and breakdown caching live in [library storage and lifecycle](library-lifecycle.md). Cards never contain persistence metadata. Character and Grammar are deferred. There is no `sentence` type or compatibility reader for older generated phrasebooks.

## Content types

```ts
type Lang = 'zh' | 'ja' | 'es' | 'es-ES' | 'es-419' | 'cs' | 'uk' | 'fr';
type ReadingToken = [string, string | null];
type PartOfSpeech = 'noun' | 'verb' | 'adjective' | 'adverb' | 'pronoun'
  | 'determiner' | 'preposition' | 'postposition' | 'conjunction'
  | 'particle' | 'interjection' | 'numeral' | 'expression' | 'other';
type Form = { text: string; reading?: ReadingToken[]; romanization?: string };
type Snapshot = Form & { lang: Lang; translation: string };
type SourceRef = { cardId?: string; occurrenceId?: string };
type PhraseSource = { snapshot: Snapshot; ref?: SourceRef };
type Evidence = PhraseSource & { span: { start: number; end: number } };
type CommonCard = Form & {
  lang: Lang; translation: string; definition?: string;
  formality?: 'casual' | 'polite' | 'formal' | 'slang' | 'vulgar';
  notes?: string; example?: Form & { translation?: string };
};
type Word = CommonCard & { type: 'word'; partOfSpeech: PartOfSpeech; senseKey: string };
type Phrase = CommonCard & { type: 'phrase' };
type Chunk = CommonCard & { type: 'chunk'; source: Evidence; role: string; explanation: string };
type Card = Word | Phrase | Chunk;
type Candidate = { card: Card; sources?: Evidence[] };
```

Word means a dictionary-form lexical item in one sense, including multiword expressions. Phrase means a complete communicative utterance. Chunk means an expression in an exact historical phrase context. `notes` is teaching prose, never a relationship or speaker encoding. `definition` disambiguates meaning; `translation` is the displayed equivalent. `senseKey` is a canonical English concept identifier, such as `consume-food`, not a display gloss.

## Strict validation

Every external JSON boundary accepts `unknown` and returns a validated concrete value or throws an Error naming its field path. Validators do not mutate inputs or silently drop fields. Reject unknown fields, metadata (`id`, `deckIds`, `state`, `context`), arrays/null instead of objects, unsupported variants and invalid enums.

Required text and translation are nonblank strings of at most 2,000 UTF-16 units, preserved exactly. Optional values are omitted, not empty strings/arrays or null. Optional prose is nonblank: role ≤200, explanation ≤1,000, definition/notes/romanization ≤2,000. `senseKey` matches `^[a-z0-9]+(?:-[a-z0-9]+)*$`, at most 120 units. The exceptions to the no-null rule are reading annotations and membership `starredAt`.

Reading tokens contain exactly two elements: a nonempty base and null or a nonblank annotation. Unannotated whitespace and punctuation are allowed. Concatenated bases equal associated text exactly, including example text. Example translations are validated. Card readings are optional; generated Japanese and Chinese Words require dictionary-headword-aligned readings at the producer boundary. Spanish (`es`, `es-ES`, `es-419`), Czech, French, and Ukrainian may omit readings. Legacy `es` stays accepted for existing libraries while creation offers `es-ES` (Spain) and `es-419` (Latin America). Ukrainian content uses native Cyrillic, not Russian substitutes, with deterministic Cabinet of Ministers (2010) Latin romanization populated on generated cards and breakdowns; the web speech locale is `uk-UA` (and `fr-FR`, `es-ES`, `es-MX` for French and Spanish variants). Structural validation does not prove phonetic or semantic accuracy.

Evidence uses integer UTF-16 `[start,end)` bounds within the exact snapshot, cannot split surrogate pairs, and selects nonempty meaningful text. Its snapshot language equals the target card language. Chunk text equals the selected snapshot substring. Word candidates alone may carry a nonempty `sources` array; Chunks carry mandatory evidence in content. A present ref has at least one nonempty ID. Refs are advisory navigation hints; deleted/missing refs do not invalidate evidence, and live refs never reinterpret historical snapshots.

All strings are untrusted plain text. Persist them unescaped; render through escaped text/attributes or DOM text/value properties. Ruby renderers escape bases and annotations independently. Validation does not make strings safe HTML, URLs or executable actions.

## Identity

Normalization is NFC plus trim only. Preserve case, accents, width, internal whitespace and punctuation. Do not stem, case-fold, use NFKC or match English translations. Identity functions validate inputs first and return JSON-string tuple keys:

- Word: `['word', lang, normalizeIdentityText(text), partOfSpeech, senseKey]`.
- Phrase: `['phrase', lang, normalizeIdentityText(text)]`.
- Chunk: `['chunk', lang, source.ref?.occurrenceId ?? null, source.snapshot.text, source.span.start, source.span.end]`.
- Evidence: `[snapshot.lang, snapshot.text, snapshot.translation, ref?.occurrenceId ?? null, span.start, span.end]`.

Saved content is never overwritten by identity reuse. `eat` and `to eat` with the same headword/POS/key reuse one Word; different keys remain separate. Sense generation is model quality, not a semantic merge guarantee. Phrase occurrences keep their own translations. Chunk identity excludes teaching prose, readings and source card ID; repeated positions and edited source text remain distinct. Reference-free imported Chunks use snapshot text/span context. New historical translations may add examples, never overwrite existing ones.

## Versioned boundaries

`SCHEMA_VERSION = 2`. Content batches are `{schemaVersion:2,cards:Candidate[]}`. Individual exports use the same one-Candidate envelope. Content export includes unique cards and all Word evidence, not memberships, stars or conversation structure. Any invalid candidate invalidates the entire import. Old-format imports are rejected.

`PHRASEBOOK_SCHEMA_VERSION = 4`. `/phrasebook` returns `{schemaVersion:4,title,groups,flags,usage}`. Each of 1–6 groups (`PHRASEBOOK_MAX_TOPICS`; a phrasebook saved under the earlier limit of eight stays valid, because the limit is checked on responses and at commit, not on stored phrasebooks) is `{id,title,thingsToSay,likelyExchanges,words,exampleConversation}`:

- `thingsToSay`: `{id,card:Phrase}` items without speaker.
- `likelyExchanges`: `{id,title,lines}` exchanges. Each has at least two turns `{speaker:'you'|'partner',responses:[{id,card:Phrase}]}`, with at least one explicit alternative per turn.
- `words`: `{id,title,items:Candidate[]}` families of Word candidates, at least two per family; an empty family list is allowed.
- `exampleConversation`: empty, or at least two `{id,card:Phrase,speaker:'you'|'partner'}` lines.

Either speaker may start an exchange or example, and consecutive turns or lines may share a speaker (a speaker can say two things in a row). In a `/phrasebook` response, Things to say, Likely exchanges and Example conversation are empty only with a `{code:'section-missing',groupIndex,section}` flag; stored groups are validated by the group rules alone, so the library accepts them. Section counts have no maximum: counts above `PHRASEBOOK_COUNT_LIMITS` (8 Things to say, 4 exchanges, 6 turns per exchange, 3 alternatives per turn, 12 conversation lines, 18 Words per topic) are kept with `count-overrun` flags. English repairs add `content-dropped`, `word-family-merged` and `speaker-repeated` flags. A kept Chinese card whose reading token has more or fewer pinyin syllables than Han characters adds `reading-mismatch`. Flag shapes and the rules that tie them to content are in [POST /phrasebook](api/phrasebook.md#wire-response-and-source-evidence).

The user-facing order is **Things to say**, **Likely exchanges**, **Words** with family titles, **Example conversation**. No `alternative` flag or adjacency-derived alternative exists. Legacy `essentials`, `vocab`, `dialogue`, `phrases`, `featuredPhraseIds` and line scores are rejected. Server UUIDs are draft handles for groups, exchanges, families and occurrences; phrase IDs are globally distinct. Evidence refs address any phrase occurrence within their owning group and match its exact snapshot. Omitted Word evidence is normal and has no flag; unresolved supplied hints produce `{code:'vocab-source-missing',groupIndex,wordIndex,reason:'unresolved'}`, with `wordIndex` in flat family/item order. Group order follows checklist index, even when titles repeat. Commit remaps selected draft refs to fresh local IDs. `/context` returns required seed-based `artwork` (`ContextArtwork`, base colour and eight stamp subjects) alongside questions, checklist and usage; `/phrasebook-title` remains an unversioned title envelope.

Translation is keyed: every English phrase and Word has a key, and the model returns `phrases` as `"key|text"` strings (Japanese `"key|text|romanization"`) and `words` as objects with their `key`; optional Word hints are `{phraseKey,surface,occurrence}`. Code matches each translation to its English by key, never by position, and reconstructs nesting ([POST /phrasebook](api/phrasebook.md)). Continuation compatibility between alternatives and later turns is not semantically validated; it remains a low-priority quality warning, not a runtime diagnostic or blocking check.

`/phrase-breakdown` accepts `{schemaVersion:2,source:PhraseSource,context?}`. Context may contain `generation:{seed,ability,answers}`, `groupTitle`, and `speaker`. Seed ≤200; ability is `none|basics|conversational`; at most five answers with labels ≤200 and values ≤500; group title ≤500. The source includes the active occurrence translation and current phrase form. IDs are not sent to the model.

Breakdown returns `{schemaVersion:2,chunks,flags,usage}`, with 1–32 ordered meaningful chunks covering all meaningful source text. Each contains `{start,end,text,gloss,role,explanation,words:Candidate[],target,grammar?,examples?}`, with optional [teaching extras](api/phrase-breakdown.md#wire-response-alignment-and-evidence). Words are Word-only, 0–32 per chunk. `target` is `{kind:'word',index}` or `{kind:'chunk',card:Chunk}`. Word evidence is optional; every present Evidence and every mandatory Chunk snapshot/ref must match the request, with Word spans inside their containing chunk. Source alignment tolerates uncovered punctuation/whitespace, never surrogate splits or guessed repeated-word offsets. Gloss and model Word translation are at most 500 units.

Every breakdown Word without `sources` has exactly one flag `{code:'word-source-missing',chunkIndex,wordIndex,reason:'omitted'|'unresolved'}`. A Chinese Word or example whose reading fails the same syllable check may carry `{code:'reading-mismatch',chunkIndex,wordIndex}` or `{code:'reading-mismatch',chunkIndex,exampleIndex}`; such a flag on a reading that passes is rejected ([POST /phrase-breakdown](api/phrase-breakdown.md#wire-response-alignment-and-evidence)). Indices refer to the returned chunk/Word arrays; `flags` is required and may be empty. Invalid indices, duplicate flags, flags for evidenced Words, and unflagged missing evidence are rejected. Missing or unresolved model surface/occurrence hints do not invalidate an otherwise valid dictionary Word. Present evidence is still validated, never silently discarded at the wire boundary.

Equivalence is explicit and requires evidence: the indexed Word's encountered surface covers the chunk except edge punctuation/whitespace, and its normalized dictionary text equals that edge-trimmed source span. A Word without evidence cannot be selected as an equivalent target. The shared wire validator rejects invalid Word targets. At the model-output boundary, an in-range equivalence claim that fails these checks instead produces an exact-source Chunk target, retaining the validated dictionary Words; malformed or out-of-range indices remain errors. `caluroso` has one Word control; `食べません` versus `食べる`, `肉も` versus `肉`, and `aqui.` versus `aquí` have distinct Chunk and Word controls. Every meaningful chunk has exactly one target; other distinct Words retain independent controls.

## Client library lifecycle

IndexedDB `loudmouth-topic-v4` tables, atomic commit/star/removal/reorder rules, namespace isolation, v4 backup/restore validation, stamp/watercolor illustration persistence, the device-local breakdown cache and end-to-end acceptance scenarios live in [library storage and lifecycle](library-lifecycle.md).
