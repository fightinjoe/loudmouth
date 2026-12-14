---
kind: spec
status: current
summary: Client v4 IndexedDB library records, atomic lifecycle, namespace isolation, backup/restore, illustration persistence, breakdown cache and acceptance scenarios.
sources: [web/app/src/js/db.ts, web/app/src/js/library-types.ts, web/app/src/js/storage-config.ts, web/app/src/js/preferences.ts, web/app/src/js/breakdown-cache.ts, web/app/src/js/phrase-breakdown.ts]
verified: 2026-12-14
---

# Library storage and lifecycle

Client-owned v4 library persistence, atomic mutations, backup/restore, illustration storage and breakdown caching. Shared v2 card/candidate/breakdown and v4 phrasebook wire contracts live in [card schema](card-schema.md).

## Library records and ownership

The web uses a fresh IndexedDB `loudmouth-topic-v4`, version 1, with seven tables:

| Table | Record |
|---|---|
| cards | `{id,identityKey,lang,type,createdAt,content:Card}` |
| decks | `{id,name,lang,createdAt,lastAccessedAt?,mode,order,readingDisplay,generation?,illustration?}` |
| groups | `{id,deckId,title,position,exchanges:[{id,title,position,starredAt?}],wordFamilies:[{id,title,position}],conversationStarredAt?}` |
| memberships | `{deckId,cardId,createdAt,position,starredAt:string|null}` |
| occurrences | `{id,deckId,groupId?,section?:'thingsToSay'\|'likelyExchanges'\|'exampleConversation',cardId,position,translation,speaker?,exchangeId?,turnIndex?}` |
| provenance | `{id,cardId,deckId,sourceKey,source:Evidence,createdAt}` |
| topicWords | `{id,deckId,groupId,familyId,cardId,position}` |

IDs are UUIDs; timestamps are ISO; positions are nonnegative integers. Card indexed lang/type equal content and creation time is immutable. Membership has one compound deck/card key and owns the star. Only Phrases have occurrences; equal target text shares canonical content and membership but retains independent occurrence IDs and meanings. Things to say omits speaker/exchange metadata. Likely exchanges requires speaker, exchangeId and turnIndex, with position within that turn's response options. Example conversation requires speaker and section-local position, not exchange metadata. Genuine standalone imports omit group/section/speaker/exchange metadata. Groups, exchanges and word families have durable IDs, titles and positions, never title-based identity. Word placements require their owning familyId and position within that family; shared Words retain independent placements with one canonical card and deck membership. Word provenance is unique by card/deck/source key. Historical provenance may reference deleted decks; deckless imports use `deckId:''`. Chunk evidence is not duplicated in provenance.

Generation settings belong to the phrasebook and are the actual sanitized creation request. Imports never fabricate generation/audience settings. Remembered ability is a separate preference updated only after successful commit. `mode` remains stored on `Deck` records for compatibility with frozen libraries, though the unwired Card template setting is removed from the web UI.

### Atomic lifecycle

Generated, cached, saved and starred are distinct properties. Generation and caching alone do not persist learning content. Initial commit validates the entire draft, including unselected topics, before applying selected original indexes in ascending index order. It suppresses Things to say whose exact English source appears in an earlier retained topic. It never removes Word placements across topics: every family retains its items while canonical Word content and membership are shared. Within-topic phrase repetitions, all exchange options and every example line remain. Retained records are saved unstarred in one transaction with groups and their metadata, cards, occurrences, Word placements, memberships and provenance. No global word cap applies. Incoming bounds remain strict; a stored topic may have zero Things to say after deduplication. Duplicate titles remain distinct topics; duplicate phrase IDs, unknown fields, wrong section roles and cross-topic or mismatched evidence reject the whole commit. Evidence for removed Things to say retains its exact snapshot/span without a ref; repeated Word provenance is retained and surviving refs are remapped. No discarded draft refs survive. Cancellation before transaction completion and write failure leave the prior library unchanged; after successful commit the saved book remains.

Starring atomically validates the current deck, resolves/inserts content by identity, records new Word evidence, ensures membership and toggles its star. A new membership starts unstarred then becomes starred. Reuse never resets another membership or overwrites content. Unstarring retains cards, membership and examples. Concurrent toggles serialize; missing decks/cards and cross-language targets fail atomically. Without an active phrasebook there are no star or review controls and no inferred arbitrary membership.

Removing a card from a deck deletes that membership, its Phrase occurrences and its Word placements, not reusable content/evidence. Deleting a deck removes its groups/memberships/occurrences/placements and retains reusable cards and historical evidence, including orphans. Removal compacts positions within each surviving option turn, family, Things to say section or example section. Empty group/exchange/family metadata survives card removal; original turnIndex values survive even when whole turns disappear. No alternative markers are synthesized. Language browse exposes all saved types.

Web card-content editing and the editor-only `updateCard`/`deleteCard` APIs are removed. Phrasebook naming/settings, section-local reordering, stars, review and phrase breakdown remain. Saved historical evidence is not rewritten.

Joined entries are `{key,cardId,card,membership,occurrence?,wordPlacement?,sources}`. Phrase keys identify occurrences; topic Word keys identify placements; unplaced Word/Chunk keys identify deck/card pairs. Presentation uses occurrence translation without mutating content. Language browse has one entry per saved card keyed by card ID and no inferred active membership. Review deduplicates every type by starred membership, selecting the first displayed occurrence or placement. Stars therefore synchronize across all phrase sections and shared Words. Word examples prefer the active deck then creation time and ID.

Web organizes each phrasebook as one scrolling page with four always-present category tabs — **Phrases** (Things to say, headed by topic), **Words** (headed by family title), **Exchanges** (headed by exchange title) and **Conversation** (Example conversation, headed by topic) — while starred memberships, exchanges, and conversations open from the bottom-right **Star FAB** into the **Stars** action pane; supplemental Saved words and Saved chunks sections sit on Words, and Translations on Phrases (see [interaction design](design.md#phrasebook-view)). Optional `starredAt` on an exchange metadata item and `conversationStarredAt` on a group record whole-exchange and whole-conversation stars without breaking frozen v4 libraries; `getStarredByLang` aggregates starred memberships, exchanges, and conversations for a language into the read-only **Starred cards** view. Flashcard Review remains per starred membership. Saved positions are contiguous within a Things to say/example section, an exchange turn's options, a Word family or standalone occurrence bucket; membership positions are contiguous per deck/card type. Exchange and family metadata preserves title and order across reload and backup. New standalone occurrences prepend in incoming order. Reorder requires every current entry key exactly once, rejects movement between buckets, and updates local positions atomically: options cannot cross exchange/turn boundaries and Words cannot cross family boundaries. No pooled vocabulary page, `cardOrder`, `importIndex` ordering or adjacency-derived alternatives exist.

### Namespace isolation and backup

Startup opens only the `loudmouth-topic-v4` library; it does not read, migrate or delete old databases or preferences. New namespaces are `loudmouth-topic-v4.lastDeckId`, `loudmouth-topic-v4.creationLanguage`, `loudmouth-topic-v4.languageAbility.<lang>`, `loudmouth-topic-v4.languageReadingDisplay.<lang>`, `loudmouth-topic-v4.sessionState` (shell, navigation tab/scroll, and phrasebook reading state), and the separate breakdown-cache database `loudmouth-topic-v4.phrase-breakdown`, which is outside the library graph, backup and restore. Breakdowns cached in `sessionStorage` under the earlier `loudmouth-topic-v4.phrase-breakdown.v1:` prefix are not read and end with their tab. Old physical databases and keys remain untouched. Repeated/concurrent initialization cannot erase learning data. Libraries saved by frozen builds must open unchanged in every later build; the [library compatibility test](web/library-test-data.md#library-compatibility-test) checks it. Persisted pending illustration states become failed on startup because their nondurable HTTP requests ended with the previous browser session; startup never regenerates paid art.

`LIBRARY_SCHEMA_VERSION = 4`, independent of common `SCHEMA_VERSION = 2`. Full backup is `{schemaVersion:4,cards,decks,groups,memberships,occurrences,topicWords,provenance}` including exchange/family metadata and all placement relationships. Export reads all seven tables in one readonly transaction. Restore validates the complete graph before one atomic clear/insert transaction. Old/missing versions are rejected. Invalid input or write failure preserves the current library. CardBatch import/export and breakdown remain v2, not compatibility paths for old phrasebooks.

Chinese, Japanese, Spanish (`es`, `es-ES`, `es-419`), Czech, Ukrainian, and French use the same v4 library graph. Production state: [API deployment](api/deployment.md#production).

Restore requires unique IDs and identity keys, valid timestamps, contiguous local positions, matching indexed fields and recomputed identity/source keys. Memberships require existing matching-language cards/decks. Every Phrase membership has an occurrence; every occurrence belongs to a Phrase membership and matching-language deck, with any group belonging to that deck. Section/speaker/exchange/turn rules remain mandatory. Every topic Word placement belongs to a Word membership and a family in a group owned by the same deck. Exchange/family metadata IDs, ownership and positions are validated; no minimum surviving cards is required after deletion, and original turnIndex gaps are allowed. Occurrence and placement IDs cannot collide. Every group has a live deck, including groups emptied by later edits. Provenance targets are existing Words of the snapshot language. Historical deck/source refs may dangle; when source refs resolve, they identify same-language Phrases/occurrences and supplied IDs agree. Historical text need not match edited live text. Never synthesize missing reverse relationships or interpretations.

### Illustration persistence

Optional `DeckIllustration` (`web/app/src/js/library-types.ts`) is one of two shapes, each `{state:'pending'}`, `{state:'failed'}` or ready:

- **Stamps** (every new phrasebook): `{kind:'stamps',requestId,color,stamps}`, the `/context` artwork plan the request was made from (without the ephemeral HMAC `token`); ready adds `artwork:{sprite,layout}`, the [`/phrasebook-image`](api/phrasebook-image.md) result. Colour, subjects and artwork use the shared validators (`ARTWORK_COLORS`, `validateStampSubjects`, `validateStampArtwork` in `api/src/schema/index.ts`): eight subjects with at most two accents, a PNG data-URI sprite within the same byte and 4-megapixel bounds as below (any aspect), and a layout whose every slot lies inside the sprite.
- **Watercolor** (phrasebooks saved before stamps; no `kind`): `{requestId,prompt}`, with ready adding `image:{dataUrl,mediaType:'image/png',width,height}`. Prompt is trimmed, nonblank and at most 2,000 units. The image is validated by `validatePhrasebookImage`: PNG data URI, base64 payload ≤8 MiB, decoded-file size ≤6 MiB, positive integer dimensions ≤4 megapixels and absolute 16:9 ratio error ≤0.03. New watercolor requests are no longer made; saved ones keep rendering.

Ready art stores final PNG bytes, not a provider URL. Commit snapshots optional illustration state without delaying text. `setDeckIllustration(deckId,requestId,next)` updates only an existing deck whose illustration has the same request ID and the same request content (prompt, or colour and every stamp's subject, size and accent); stale/deleted owners and a different shape return false. A ready illustration cannot be overwritten by pending/failed state. The update is transactional, so a late completion cannot recreate a deleted deck or downgrade ready art. Startup marks pending illustrations of both shapes failed. Backups retain and strictly validate both shapes, their states and final bytes.

## Contextual presentation

The breakdown cache (`web/app/src/js/breakdown-cache.ts`) is a device-local IndexedDB database of its own, `loudmouth-topic-v4.phrase-breakdown`, with one `entries` store keyed by `v1:` plus the exact serialized versioned request including refs/context/readings; changing the `v1` prefix (`CACHE_KEY_VERSION` in `web/app/src/js/phrase-breakdown.ts`) discards every entry. An entry holds validated analysis, never authoritative resolved library IDs or stars, the ID of the phrasebook it was opened in, and its last-use time. It keeps at most 500 entries (`BREAKDOWN_CACHE_MAX_ENTRIES`) and removes the least recently used above that, with no expiry by age; deleting a phrasebook removes its entries. Every read is validated against its request, and an invalid entry is removed. Storage is best effort: a failure is a cache miss, and a storage call that takes more than 1.5 s is a miss that makes the rest of the session use only the 50 most recent analyses held in memory. Open, retry, regeneration, close and cache clearing make no library writes. Ready/reopened/toggled targets resolve against current DB identity and membership. Regeneration failure retains existing analysis; saved teaching remains unchanged. A pending save that commits remains durable even when the UI closes; stale UI updates are suppressed.

Source rendering uses the full exact snapshot with only the selected UTF-16 span highlighted. Complete reading tokens can retain ruby; tokens cut at a span boundary render escaped plain text. Masking replaces the span with a constant blank placeholder and leaks no annotation. Never apply Japanese offsets to romaji.

Phrase review uses the active occurrence translation. Word review uses dictionary headword and its own pronunciation, with collapsible historical source examples after reveal. Chunk English-to-target review shows the contextual gloss and full original phrase with the span masked; reveal highlights/fills it. Target-to-English shows full highlighted source and hides gloss until reveal. Role, explanation and full source translation appear after reveal. Chunk audio speaks the full historical phrase. Direction/next-card changes reset reveal; swipe boundaries do not loop.

## Acceptance scenarios

1. Committing a phrasebook saves selected topics with exact cross-topic deduplicated Things to say and complete exchanges, families and examples, unstarred; speculative unselected groups cannot suppress retained content.
2. Opening and closing breakdown without starring creates no derived library rows.
3. Starring a new Word creates it, membership and that membership's star atomically.
4. Equivalent Words across phrasebooks reuse content with independent memberships/stars.
5. Unstarring retains content/membership and removes only current review inclusion.
6. Chunk/Word targets are independent unless explicitly equivalent, in which case one control exists.
7. Cache clearing/regeneration preserves saved content, provenance and stars; explanation changes alone do not duplicate Chunks.
8. Saved `肉も` reviews in `肉も魚も食べません。` with span `[0,2)` highlighted; Word `食べる` reviews its dictionary form with `食べません` as source context.
9. Removing the parent occurrence or phrasebook does not invalidate historical learning targets.
10. Shared Phrases use the active book's occurrence context; repeated appearances agree on membership star.
11. Failed stars leave no partial relationships; backup round trips preserve content, interpretations, ordering, independent stars and durable source snapshots.
12. Equal-title topics remain separate; a Things to say phrase absent from exchanges/examples survives reload and backup. Exact repeated Words retain placements in every family/topic, with accumulated provenance and one membership/star/Review entry; related words and distinct senses remain.
13. Reorder and deletion preserve local positions, exchange/family titles and IDs, original turnIndex values, evidence snapshots and independent occurrence meanings. Options cannot move across turns; Words cannot move across families.
14. Stale/deleted illustration owners cannot overwrite saved art; startup fails interrupted pending work without network calls, while ready stamp sprites and saved watercolor PNG bytes survive backup and reload.
