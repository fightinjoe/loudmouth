---
kind: spec
status: current
summary: Web interaction design — pane structure, navigation, phrasebook view, phrase breakdown, and starred-card Review.
sources: [web/app/src/panes/action-pane.ts, web/app/src/panes/content-pane-actions.ts, web/app/src/panes/content-pane-render.ts, web/app/src/js/phrasebook-tabs.ts, web/app/src/components/phrase-breakdown.ts, web/app/src/components/stamp-art.ts, web/app/src/panes/details-pane.ts]
verified: 2026-12-10
---

# HatchPhrase interaction design

> **Naming.** **HatchPhrase** is the product name ([decision](decisions/2026-11-27-product-name.md)) and the web app's page title, manifest name and navigation heading (`web/app/index.html`, `web/app/vite.config.js`, `web/app/src/panes/nav-pane.ts`); code identifiers and infrastructure use the code names `loudmouth` and `catchphrase`. The collection noun is **phrasebook** (one word). This page describes the web client; native iOS state is in [iOS architecture](ios/architecture.md).

The product is organized around one prep-first loop: create a complete phrasebook for a situation, star the cards worth emphasizing, and review those cards. Successful generation commits the complete phrasebook at once.

## Information architecture

The web app follows the [Pane Protocol](web/pane-protocol.html). The stage has four fixed layers, from bottom to top: **shell**, **content**, **details**, and **action**.

- **Navigation pane** (shell) — always present. It contains the illustrated landing page, complete phrasebook library shelves, language-grouped navigation, and the new-phrasebook entry point. Opening library navigation reveals it.
- **Content pane** (content) — shows the selected phrasebook or a browse list. Changing content swaps this pane's screen rather than adding a layer. A phrasebook's categories are tabs on that screen, not separate surfaces.
- **Details pane** (details) — an expanding phrase-card modal over a scrim on web. It explains one phrase and returns to the original card and content scroll position when dismissed.
- **Action pane** (action) — an optional modal bottom sheet over a scrim. Its kinds are guided **creation** (including language selection), **review**, phrasebook **settings**, and **json** export (opened from settings). At most one action pane is open.

A pane's component name identifies its fixed layer and behavior; its content name identifies what it currently renders. For example, **creation** and **review** are content modes hosted by the same action pane, not separate pane components.

## Navigation pane

The web navigation uses an illustrated-paper direction: a fixed foreground speech-bubble title, slab typography, contextual artwork, and quiet reading surfaces. HatchPhrase is a personal language textbook for preparation and learning, not live translation.

First use shows the empty home screen from [Figma frame 1352:23417](https://www.figma.com/design/sn5VMavDDp38gSwsRVRhcS/CatchPhrase?node-id=1352-23417): the frog pattern fills the screen behind one speech bubble ("HatchPhrase", "Custom phrasebooks for real situations") and a large **Create phrasebook** button below the middle of the screen. Example situations live in creation's Suggestions list, not on the home screen. Returning users see every retained phrasebook in a two-row horizontal shelf, ordered by most recent access/creation, plus language-grouped navigation and a separate creation action. Counts describe unique saved cards. Ready illustrations belong to their actual phrasebooks: a book's thumbnail shows its emblem stamp alone, coloured like the header and fitted with padding on plain paper, or a saved watercolor cover for books made before stamps; missing, failed, and pending artwork uses neutral frog paper. Language browsing has no inferred star state; starring and Review always require a phrasebook. There is no message asking learners to add the app to their home screen ([owner decision](todo/antsy-aphid/library-durability.md#decisions-and-state), 2026-12-05).

Selecting a phrasebook opens its content pane. Language browsing retains every card type.

## Guided creation

Guided creation opens the full-height **Creation** action pane directly from the empty home screen and the library's creation actions (`situation → thinking → questions → topic checklist → building → phrasebook`). The complete specification — language picker, clarifying questions, speculative topic generation, parallel naming, stamp artwork, commit/invalidation rules and error recovery — lives in [guided creation (web)](web/guided-creation.md).

## Phrasebook view

The design is the refinements in [Figma section 1376:37362](https://www.figma.com/design/sn5VMavDDp38gSwsRVRhcS/CatchPhrase?node-id=1376-37362). A web phrasebook is one vertically scrolling page: the illustration, then category tabs — **Words**, **Phrases**, **Exchanges**, **Conversation** — over the active category, which gathers that category from every topic. This supersedes the iteration 6 landing of category cards with a modal chapter sheet (`explorations/phrasebook-organization/PHRASEBOOK_ORGANIZATION.html`) and the iteration 5 topic decks.

The fixed title layer starts as a speech-bubble title over the illustration, with Library on the left and Settings on the right. Once the page scrolls past 150 px the bubble gives way to a slim single-line title bar; it returns below 110 px, so small scrolls near the threshold do not flicker. The illustration and the target-language pill scroll away; the tabs then pin under the title bar. Switching tab keeps a scrolled page below the illustration, so the tabs stay pinned and the title stays slim.

The four category tabs are always present, in that order; a category without content shows a short empty message. A star-icon **Starred** tab follows only while the phrasebook has stars; its accessible name carries the count. The selected tab persists while the learner moves between phrasebooks, except Starred, which returns to Words. Tapping a tab or Arrow/Home/End on the focused tab bar changes tab. On a phone too narrow for all five tabs the bar scrolls and keeps the selected tab in view.

A category page is a run of sections, each a sticky heading over one rounded stack of cards. Words sections are word families, Phrases sections are each topic's Things to say, Exchanges sections are exchanges, and Conversation sections are each topic's example conversation. Topics follow stored Group position and are identified by Group ID even when titles duplicate; empty families, exchanges and topic sections are omitted. Unplaced entries follow as **Saved words** and **Saved chunks** on Words and **Translations** on Phrases. Tapping a section heading collapses or expands it; collapsed sections, scroll and focus survive card and star updates. Exchange headings also have a sound control that plays each turn's first option in order.

Exchanges and conversations show speakers only by card edge: partner cards have a gray left border and the learner's cards a gray right border. Explicit response options inside one turn are separate cards in that turn, announced as alternatives with a visually hidden “or”; “or” never appears between adjacent example lines or is inferred from matching speakers. Example conversation is linear, one phrase per speaker turn. Each Phrase occurrence supplies its own translation, topic, section, and local position; exchange options also retain exchange ID and turn index. Repeated occurrences may share a durable Phrase without sharing presentation state. Exact-English cross-topic Things to say duplicates are removed at commit. Every Word-family placement remains even when the canonical Word is shared across topics. Exchange and family titles, IDs and order are durable. Topic Word placements are not copied into Saved words.

The **Starred** page starts with **Review starred cards**, disabled when nothing is starred, then **Words** and **Phrases** sections. It contains each starred membership once in saved entry order, the same order as Review; repeated Phrases use their first saved occurrence and translation. Each row shows its context (topic and Word family) and an **In context ›** link that switches to the entry's category tab, expands its section, scrolls the row under the pinned headings and briefly highlights it. Unstarring the last card leaves an empty Starred page open until the learner leaves it.

Saving a whole exchange as one review item is not implemented; the exploration records it only as a schema proposal, and stars remain per card.

Ready stamp artwork fills the masked header with a repeating lattice of the book's eight stamps on plain paper, the same at every width: one scale for all stamps puts the tallest at 100 CSS px, rows of equal cells alternate with rows shifted half a cell, and each stamp's base ink is the book's palette colour shifted slightly per stamp, with accent parts in the palette's accent ink. The palette and the lattice rule are owned by the shared schema (`ARTWORK_PALETTE`, `StampLayout` in `api/src/schema/index.ts`). Books saved before stamps keep their 16:9 watercolor cover, which fills the header without repeating; saved artwork is never regenerated automatically. Missing, pending, and failed artwork uses the repeating static frog paper. The collapsed title bar has no artwork. Ready completion changes only the illustration and library thumbnail, without remounting cards or resetting scroll, focus, or reorder.

Phrasebook color comes from `--phrasebook-*` tokens in `web/app/src/styles/textbook.css`, all derived from one `--phrasebook-accent`. No per-phrasebook accent is persisted yet, so every phrasebook uses the default green.

Typography uses Hepta Slab titles, Roboto Condensed tab and section labels, Manrope target-language card text, and Inter light italic English. Target language and any reading precede English. Japanese displays script with available furigana or romaji according to the phrasebook reading setting; absent romaji retains script. Chinese pinyin remains ruby-aligned. Word definitions remain smaller optional teaching text. Chunk cards show the full immutable source with its saved span highlighted.

Every card ends in a sound control that speaks it: Phrases their pronunciation, Words their dictionary headword, and Chunks the full preserved source snapshot. Tapping a Phrase row opens its breakdown; tapping any other card speaks it. There is no long press.

Starring is a secondary action on cards with a membership in the active phrasebook: swiping a row left reveals its star, and keyboard focus on the star reveals it too; the next tap on the row closes the tray instead of activating the row. Stars update every occurrence of a membership without changing another phrasebook, and starred rows are tinted blue. Unstarring keeps the saved card, membership, and evidence. Live counts are announced; removing a focused Starred row moves focus to the same entry's star, the star now at that position, or the Starred page rather than losing it.

**Reorder cards** is a row in the Settings sheet of a stored phrasebook; it closes the sheet and puts the current category in reorder mode, with **Cancel** and **Done** in the title layer. It is unavailable on Starred. **Done** saves and **Cancel** restores. Reordering stays within one topic's Things to say or Example conversation section, within a single exchange turn's options, or within a single Word family. It updates placements or occurrences, never canonical card identity, exchange/turn ownership or family ownership. Card-content editing and its swipe edit/delete actions are removed from the web app; card taps do not open an editor. Phrasebook settings, including naming, open from the title layer's Settings button. Their About section holds **Privacy notice**, a plain link to the static page `/privacy.html` (`web/app/public/privacy.html`), which opens in the same tab and links back to the app; it is the only link to the notice in the app. Source details and language browsing remain available; language-wide browsing is a plain list with no tabs and no star/review controls without a phrasebook.

Physical-device thumb reach, VoiceOver, and iOS Safari gesture behavior require their own checks. Very long titles with enlarged text remain a hierarchy stress case. A new situation starts guided creation from navigation rather than extending an existing phrasebook.

## Phrase breakdown (web)

The reference is `explorations/phrase-breakdown/PHRASE_BREAKDOWN.html`, restyled by the refinements in [Figma section 1376:37362](https://www.figma.com/design/sn5VMavDDp38gSwsRVRhcS/CatchPhrase?node-id=1376-37362). The existing details layer hosts the expanding-card interaction; it is not a fifth layer or an action-pane mode. A geometric copy grows from the tapped card over 400 ms, without scaling text, into a gray sheet that spans the 480 px app width from just below the top edge to the bottom, with 40 px top corners. The original row stays in place but hidden, preserving list geometry and scroll. Closing reverses to it. Reduced motion skips animation. Close floats bottom-right while the body scrolls.

The source phrase sits full-bleed at the top with its sound control: target language first, ruby above the characters, English beneath. Japanese reading mode does not also show romaji. Selecting a semantic chunk highlights it in the source and shows two stacks of cards styled like the phrasebook's:

1. What it is: the chunk with its contextual English meaning, role, and explanation; an optional **Grammar: …** row that discloses a short note in place; and its nested dictionary-form Words with part of speech. A chunk that is exactly one dictionary Word is shown once, as that Word.
2. How it is used: optional example sentences with English, each with its own sound control.

Grammar and examples appear only when the API supplies them ([phrase breakdown API](api/phrase-breakdown.md)). Every card speaks its own text. **SHOW ALL** highlights every chunk and stacks their cards in source order; **SHOW SELECTED** restores the last individual selection. Selecting a chunk exits all-mode. The count and toggle follow the cards; a single-part phrase has no toggle. Reopening resets selection and detail scroll. Each API chunk has exactly one primary target: either an equivalent Word or a distinct contextual Chunk. Candidate cards carry a star beside the sound control that resolves the current phrasebook's durable membership state when details opens and after every toggle; the analysis cache never supplies card IDs or star state. With no active phrasebook, analysis remains available but save controls are unavailable.

Opening calls `/phrase-breakdown` with the exact occurrence snapshot, source references, and only the active phrasebook context. The source remains visible during loading and errors; **Retry** makes a new request after failure. **Regenerate** bypasses the cache while retaining the current analysis if the new request fails. When a failure carries a server wait (`Retry-After`), **Retry** and **Regenerate** stay disabled until it ends. Valid teaching and candidates are cached on the device in IndexedDB, keyed by the serialized exact versioned request, including refs, context, and readings, so reopening a phrase after a reload or on a later day shows it without a new request; [library storage and lifecycle](library-lifecycle.md#contextual-presentation) owns the cache's limits and failure behavior. Invalid entries, including older responses without `flags`, are removed. Deleting a phrasebook removes the breakdowns opened in it. Editing the request source or context therefore cannot reuse stale analysis. Opening, closing, retrying, regenerating, and cache clearing make no library writes; only an explicit successful star action saves or reuses a card and membership. Ready/reopened targets resolve stars from IndexedDB, not cached analysis. Regenerate never overwrites saved teaching. Closing aborts the client request and suppresses stale UI updates, not an already committed star. Atomic starring and Word-evidence persistence follow [library storage and lifecycle](library-lifecycle.md#atomic-lifecycle).

The phrasebook is inert while details is open. Focus enters Close; Tab stays within the modal. Close, Escape, the scrim, or swiping the sheet down by at least 80 px dismiss it and restore focus to the original card without scrolling. The swipe starts anywhere on the sheet but only while its content is scrolled to the top; otherwise dragging down scrolls the content. The sheet follows the finger and eases back when released short of the threshold. Opening an action pane or navigating/replacing content releases details immediately, without a delayed focus restoration that could interrupt the next pane. There is no sibling traversal.

## Review

Review is a full-height action-pane mode opened from **Review starred cards** at the top of a stored phrasebook's Starred tab. Its study set contains one joined entry per starred membership in saved entry order, the same order as the Starred page; a repeated Phrase uses that phrasebook's first occurrence. Default order preserves that list, while the saved reverse or random setting is applied once when the review session opens. With no starred memberships, the button is disabled.

Each target keeps its own review contract:

- A **Phrase** uses the chosen occurrence's translation, so a shared Phrase in another phrasebook cannot change its interpretation.
- A **Word** presents its dictionary headword, own reading, and sense translation as the primary target. After reveal, a collapsible **Source examples** section shows full preserved snapshots with the encountered span highlighted and the historical source translation. Current-phrasebook examples come first, followed by the remaining examples chronologically. No evidence means no source section.
- A **Chunk** always uses its full original-script source snapshot. English-to-target shows the contextual gloss and masks only the selected span with a constant blank; reveal restores and highlights it without leaking ruby from a partially cut reading token. Target-to-English highlights the span immediately but keeps the gloss hidden until reveal. Role, explanation, and full source translation appear after reveal, and audio speaks the full source phrase rather than the fragment.

All targets support a session-only direction toggle, hidden-answer reveal, press-and-hold peek, direction-independent target audio, and left/right swipe navigation. Changing direction or moving to another entry hides the answer again. Review does not loop and has no end-of-deck summary: navigation stops at the first and last entry. Closing returns to the same phrasebook. Source snapshots remain usable after their parent Phrase, occurrence, or phrasebook is edited or deleted.

---

See [guided creation](web/guided-creation.md) for the creation flow, [journeys](journeys.md) for end-to-end flows, [card schema](card-schema.md) for persisted card and reading-token shapes, and [library storage and lifecycle](library-lifecycle.md) for client storage and atomic lifecycle rules.
