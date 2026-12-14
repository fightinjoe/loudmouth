---
kind: spec
status: current
summary: Step-by-step web user journeys — guided creation, browsing and starring a phrasebook, and starred-card Review.
sources: [web/app/src/panes/action-pane.ts, web/app/src/panes/content-pane.ts, web/app/src/components/creation-panel.ts, web/app/src/panes/nav-pane.ts, web/app/src/panes/details-pane.ts, web/app/src/components/review-panel.ts, web/app/src/components/stars-panel.ts, web/app/src/js/phrasebook-tabs.ts]
verified: 2026-12-14
---

# User journeys

These are the web client's journeys. Pane vocabulary is defined in [design](design.md) and the [Pane Protocol](web/pane-protocol.html), endpoint contracts in [API design](api-design.md), and persisted data in the [card schema](card-schema.md). **HatchPhrase** is the product name and **phrasebook** the collection noun.

## Pane map

| Component | Fixed behavior | Content used by these journeys |
|---|---|---|
| **Navigation pane** | Shell layer, revealed when content slides aside | Landing page, library navigation |
| **Content pane** | Main content layer; swaps screens in place | Phrasebook, browse list |
| **Details pane** | Expands from a phrase card over a scrim | On-demand phrase breakdown (web) |
| **Action pane** | Modal bottom sheet over a scrim | Creation, stars (list + embedded review), review, settings, JSON export |

Content names describe what a pane renders; they do not create new pane components. **Creation** and **Review**, for example, are two modes of the action pane.

## Journey 1 — Creating a phrasebook

**One-line:** The learner describes an upcoming situation (or picks a suggestion) in the chosen language, answers a few targeted questions, selects topics to prepare, and receives a complete phrasebook.

**Panes traversed:** Navigation *(landing)* → Action *(creation, including the language dropdown)* → Content *(phrasebook)*.

### Step by step

1. **Start from navigation.**
   - First use shows the empty home screen: a speech bubble over the hatching-chick pattern and one large **Create phrasebook** button.
   - Returning users start from the library's creation bubble or separate creation button.
   - Every entry opens the same full-height action pane on an empty situation field, whose Suggestions list offers example situations.

2. **Check the language.**
   - The language is a dropdown in the pane header. The first run (no remembered language and no saved phrasebooks, or only legacy `es`) opens it expanded with no language selected yet.
   - Otherwise the pane starts on the situation field with the last confirmed language, or the newest saved phrasebook's picker language when no preference exists.
   - Tapping the dropdown grows a full-width picker headed "Choose new phrasebook language" out of it. Choosing a language closes it, updates location-based suggestions for that language, and is remembered; an outside tap or Escape closes it unchanged. The typed situation is kept.
   - Remembered ability and (for Japanese/Ukrainian) script-reading preference are reused per language; otherwise creation asks for them before the context questions.

3. **Enter the situation.**
   - The learner types in the field that asks **What are you preparing for?**, or chooses one of the **Suggestions**, which enters it and submits immediately.
   - Once text is typed, a round submit button and a header clear button appear; Enter also submits. Whitespace-only text does not submit.
   - Submitting remembers the language, calls `/context` with `{ seed, language, ability? }` and independently requests a title. The situation stays as fixed text and "Thinking about the situation…" shows while context is pending.

4. **Answer clarification questions.**
   - Each question is its own card under the situation, with no initial selection. The white backdrop moves from the situation to the waiting message to the card.
   - Clicking a row only selects it; **Next** advances. Generated questions end with an Other radio and a text box with placeholder "Other"; nonblank text is submitted with Next or Enter.
   - The client-owned ability question offers only None, Basic, and Conversational. For Japanese (`"Can you read Hiragana and Katakana?"`) and Ukrainian (`"Can you read Cyrillic?"`), a client-owned Yes/No script-reading question follows when not yet remembered; it is never sent to `/topics` or `/phrasebook` and instead sets the phrasebook's Reading display to Romanized on No.
   - **Back** and **Next** preserve answers; Next is disabled while the current answer is empty.
   - Answers stay in local creation state. Changing an answer invalidates earlier speculative work.
   - Completing the last question advances to topic selection and starts `/phrasebook` for all suggested topics.

5. **Choose topics.**
   - **Which topics should be included?** lists short communicative goals returned by `/topics`.
   - Only the first topic starts checked; all remaining topics start unchecked.
   - The learner may toggle items while keeping at least one and no more than six selected.
   - Back returns to the last question without discarding answers or unchanged generation work.
   - Generation finishes in the background without saving or navigating away.

6. **Generate the phrasebook.**
   - **Create** reuses the speculative request rather than sending another request.
   - The action pane shows `Building your phrasebook…` for at least 1000 ms after Create, or until generation finishes if longer, then starts saving the selected result.
   - Backend selection is not exposed in the client.

7. **Commit and open.**
   - Only explicit Create plus a successful response creates the local phrasebook and imports cards.
   - Selected topics retain checklist order and all four sections: **Things to say**, **Likely exchanges**, **Words** in titled families, **Example conversation**. Only exact-English Things to say is deduplicated across retained topics; all exchange options, example lines and Word placements remain, without pooling or a global word cap.
   - The action pane closes and the new phrasebook opens in the content pane.

### State and failure rules

- Phrasebook creation state is ephemeral. Dismissing (scrim, swipe down from the header, or Back on the situation) aborts outstanding requests and discards uncommitted results; the confirmed language preference survives.
- Back walks topics → individual questions in reverse → situation; Back on the situation dismisses creation. Back while context is pending aborts it and returns to the editable situation; Back while building dismisses.
- Choosing another language clears prior context/answers/checklist and aborts speculative work, while preserving the situation. Submitting it requests fresh context with the new language and ability.
- A context-request error returns to the topic stage on retry. A generation error returns to the checklist stage on retry and starts fresh generation. Previously entered choices remain available.
- The client never exposes a partly generated or partly imported phrasebook.
- The selected or remembered ability is sent to generation and stored with the phrasebook. Ability is remembered for the language only after a successful commit.
- The v4 web library starts in a fresh namespace; older databases/preferences are untouched, not migrated ([library lifecycle](library-lifecycle.md#namespace-isolation-and-backup)).

## Journey 2 — Browsing and prioritizing a phrasebook

**One-line:** The learner opens a phrasebook, browses conversations and vocabulary, and stars the cards they want in the review set.

**Panes traversed:** Navigation *(library)* → Content *(phrasebook)*, optionally Details *(card)*.

### Step by step

1. **Open a phrasebook.** Selecting a recent or language-grouped phrasebook opens its illustrated page, as does completing creation. The bubble title collapses to a slim bar as the page scrolls, and the category tabs pin beneath it.
2. **Choose a category.**
   - **Phrases**, **Words**, **Exchanges** and **Conversation** tabs are always present (**Phrases** is selected first) and carry over to the next phrasebook. Once the phrasebook has at least one starred item, a phrasebook-accent **Star FAB** (`★ N`) appears in the bottom right.
   - Each category gathers every topic: Words sections are word families, Phrases sections each topic's Things to say, Exchanges sections exchanges, and Conversation sections each topic's example conversation, including topics with equal titles. Section headings stay pinned while their section scrolls, and tapping one collapses or expands it.
   - Unplaced entries appear as **Saved words** and **Saved chunks** on Words and **Translations** on Phrases.
3. **Read an exchange or example.** Exchanges read top to bottom; partner cards have a gray left edge and the learner's a gray right edge. Each titled exchange has explicit response options within a turn, and Example conversation is a separate linear sequence without alternatives. When an exchange or conversation group is expanded, its heading shows a star control (left) and a sound control (right) to star or play the whole group.
4. **Use a card.** Every card's sound control speaks it, and tapping a Word or Chunk also speaks it. Tapping a phrase opens its breakdown. Select any phrase part to inspect its words, an optional grammar note and optional example sentences. The source stays visible during generation and errors, with Retry after a failure.
5. **Prioritize.** Swipe a card left (or focus its star) to reveal the star, which changes the review set without opening details or speaking; expand an exchange or conversation to star the full group. Starred cards show a square top-right corner star tab (`gray-100` fill, `caption` star) on neutral cards. Tapping the bottom-right **Star FAB** opens the `${count} Stars` action pane grouping starred **Words**, **Phrases**, **Exchanges**, and **Conversation** (swiping a card left inside the sheet reveals **In context** and **Remove**), while a language's **Starred cards** view shows that language's starred items read-only under **Phrases**, **Words**, **Exchanges**, and **Conversations**.
6. **Return or maintain content.** Close, Escape, the scrim, or swiping the breakdown down from its top returns to the original card and scroll position. Settings open from the title bar and hold **Reorder cards**, which shows Cancel and Done in the title bar. Neither edits card content. Reorder stays within one topic's section, one exchange turn's response options, or one Word family. Opening another pane dismisses the breakdown rather than stacking task interfaces.

### Key rules

- Occurrences retain group, section, speaker when applicable, and translation through persistence. Exchange options retain exchange ID and turn index; Word placements retain family ownership. Exchange/family titles and ordering survive reload and backup.
- Conversation order and titled Word families come from generated groups; the learner is not asked to file generated cards. Shared Words keep their placements in every topic/family.
- Starring is bounded binary emphasis, not a score or progress state.
- **Review** is toggled via the top-right Words ↔ Cards switch in the Stars action pane. Extending an existing phrasebook is not part of the current flow.

## Journey 3 — Reviewing starred cards

**One-line:** The learner reviews only the cards they starred, reveals answers, changes direction, listens to pronunciation, and swipes through the finite set.

**Panes traversed:** Content *(phrasebook)* → Action *(review)* → Content *(same phrasebook)*.

### Entry

The learner taps the bottom-right **Star FAB** (`★ N`), which appears once at least one item is starred, to open the `${count} Stars` action pane, then flips the top-right **Words ↔ Cards** switch ON to enter Review. Review receives every starred individual card ordered by the phrasebook's saved card order (`default`, `reverse`, or `random`). Removing the final star inside the Stars pane leaves the sheet open at `0 Stars` with the Cards switch disabled, and closing hides the Star FAB.

### Review states

1. **Prompt.** The first card opens with its answer hidden. The header shows the current prompt language and a direction toggle.
2. **Reveal.** The eye control keeps the answer visible. Pressing and holding the hidden-answer area peeks at the answer only until release.
3. **Direction.** The direction control switches English→target and target→English for the current session. Switching direction hides the answer again.
4. **Audio.** The sound action always speaks the target-language side, regardless of display direction or reveal state.
5. **Navigate.** Swipe left for the next card and right for the previous card. A newly reached card starts hidden.
6. **Finish or close.** The deck does not loop and has no summary screen. Swiping beyond either boundary does nothing. Closing the action pane returns to the same phrasebook.

### Key rules

- Review neither scores nor mutates card mastery.
- Direction is session state and resets when Review is reopened.
- Card ordering applies the phrasebook's saved `order` setting (`default`, `reverse`, or `random`).
- Empty phrasebooks and phrasebooks without starred cards never open an unusable review session.
