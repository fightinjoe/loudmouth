---
kind: ledger
status: current
summary: "Backlog of decided work without a milestone: 2027 gemini-3.8-flash pricing update, creation-flow redesign, Spanish variants, phrasebook artwork, breakdown improvements, preset packs, /context checklist topics, sensitive-context classification of seeds, exchange titles, placeholders, a Translation unavailable line on web and iOS, notes outside English meanings, a stronger English-meaning model, switching text providers per endpoint, diagnostics mode, changing a remembered ability, dependency upkeep, DeepSeek load testing, translation thinking level, the Flash Lite injection leak, prompt follow-ups, deck card headings, category markers, chapter-sheet swipe, Review entry point, Japanese romaji cards, skipping unchanged gateway rollouts and loading the Japanese font only when needed; prompt improvements hold Chinese reading syllables, /context topic granularity and checklist rules, exchange titles, translation-prompt shaping and thanks to hosts; future work holds usage-based suggestions, a learner insight store, partial retry of English sections, lessons from the Anki community, SMS alerts and moving todos to an issue tracker after the launch."
verified: 2026-12-14
statuses:
  - open
  - in-progress
  - blocked
  - done
---

# Backlog

Decided work not yet assigned to a milestone.

| Date       | Status | Description                                                                                                      | Details                                          |
| ---------- | ------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 2026-12-10 | open | **UX: Review & modal a11y**<br>Honor deck.readingDisplay in Review, add keyboard/button navigation, keep reveal non-destructive, and add Escape/focus-trap to bottom sheets | [details](backlog/review-ux-modal-a11y.md) |
| 2026-12-10 | open | **API: 2027 pricing**<br>Update promotional gemini-3.8-flash rates in api/src/pricing.js before 2026-12-31 expiry | [details](backlog/gemini-flash-2027-pricing.md) |
| 2026-12-08 | in-progress | **UI: Phrasebook tiles**<br>Tiled rubber-stamp background and base and accent colours for each phrasebook | [details](backlog/phrasebook-artwork.md) |
| 2026-12-05 | open | **API: provider switching**<br>Add a setting that switches the provider, model and reasoning level per text endpoint, starting with /phrase-breakdown | [details](backlog/provider-switching.md) |
| 2026-12-04 | open | **Eval: English-meaning model**<br>Compare stronger models for the English-meaning step on correctness, cost and speed | [details](backlog/gloss-model-comparison.md) |
| 2026-12-04 | open | **Content: notes field**<br>Move notes on local expressions out of the English meaning into a separate notes field and show them in the apps | [details](backlog/gloss-notes-field.md) |
| 2026-12-04 | open | **iOS: translation unavailable**<br>Validate and show the Translation unavailable line form in the native app once the API defines it | [details](backlog/ios-translation-unavailable.md) |
| 2026-12-04 | open | **API + Web: translation unavailable**<br>Keep a conversation line whose translation is broken, flag it and show Translation unavailable instead of failing the topic | [details](backlog/translation-unavailable.md) |
| 2026-12-02 | open | Keep the Noto Sans JP font rules and files out of the main CSS and the build unless Japanese is used | [details](backlog/japanese-font-size.md) |
| 2026-11-27 | open | **Errors: inventory and diagnosis**<br>Document every error the clients can show, how each appears, how it is logged and diagnosed, and what is deliberately hidden | [details](backlog/error-messages.md) |
| 2026-11-27 | open | **Deploy: gateway rollout**<br>Skip creating and rolling out a new API Gateway config when the generated spec matches the one the gateway serves | [details](backlog/gateway-skip-unchanged.md) |
| 2026-11-19 | open | Classify situation seeds in /context as safety-critical, vulgar or sensitive, and handle each class in the clients | [details](backlog/context-classification.md) |
| 2026-11-15 | open | **Security: injection leak on Flash Lite**<br>Stop Flash Lite English generation from copying instruction content into a chapter when the seed asks for it | [details](backlog/flash-lite-injection-leak.md) |
| 2026-11-15 | open | **API: translation thinking level**<br>Set minimal reasoning on the Gemini Flash Lite translation call in `/phrasebook`, as English generation does | [details](backlog/translation-minimal-reasoning.md) |
| 2026-11-13 | open | **API: Japanese romaji cards**<br>One topic's Japanese Key phrases came back romanized instead of in kanji and kana | [details](backlog/japanese-romanized-text.md) |
| 2026-11-13 | open | **API: DeepSeek load testing**<br>Load-test English generation and plan provider capacity and concurrency limits | [details](backlog/deepseek-load-testing.md) |
| 2026-11-13 | in-progress | **Content: Spanish variants**<br>Offer Spanish (Latin America) and Spanish (Spain) as separate languages | [details](backlog/spanish-variants.md) |
| 2026-11-12 | open   | **UX: phrase breakdown**<br>Review and improve phrase breakdown design and content, and extend it to Words       | [details](backlog/breakdown-review.md)           |
| 2026-11-12 | open   | **UX: Language ability**<br>Let learners change the ability remembered for a language                            | [details](backlog/update-ability.md)             |
| 2026-11-12 | open   | **Content: static phrasebooks**<br>Static preset packs to replace repair-style `/context` topics                 | [details](backlog/preset-packs.md)               |
| 2026-11-12 | open   | **Content: placeholders**<br>Placeholder support for learner-supplied proper nouns                               | [details](backlog/proper-noun-placeholders.md)   |
| 2026-11-12 | open   | **Eval: show API response flags**<br>Developer diagnostics mode showing API response flags                       | [details](backlog/developer-diagnostics.md)      |
| 2026-12-08 | done | ~~**Cost: staging monitoring**<br>On or after 2026-12-09, read the staging bill by service and compare the monitoring cost with the estimate~~ | [details](backlog/staging-monitoring-cost.md) |
| 2026-12-04 | done | ~~**UX: Review entry point**<br>Show the Review starred cards button only in the Starred chapter sheet~~ | [details](backlog/review-in-starred.md) |
| 2026-12-04 | done | ~~**UX: Chapter sheet swipe**<br>Close the chapter sheet that lists cards (Words, Key phrases and so on) with a swipe down~~ | [details](backlog/chapter-sheet-swipe.md) |
| 2026-12-04 | done | ~~**UI: Category markers**<br>Remove or tone down the Words, Key phrases, Exchanges and Conversation glyphs on the phrasebook landing~~ | [details](backlog/category-markers.md) |
| 2026-12-04 | done | ~~**UI: Deck card headings**<br>Explore two-line headings or wider deck cards in Figma so topic and group titles stop truncating~~ | [details](backlog/deck-card-headers.md) |
| 2026-11-13 | done   | ~~**UI: Phrasebook creation flow**<br>Implement the updated phrasebook creation flow from Figma~~ | [details](backlog/creation-flow-figma.md)        |
| 2026-11-13 | done   | ~~**NPM install scripts**<br>Decide which blocked npm install scripts to allow and commit the setting~~ | [details](backlog/npm-install-scripts.md)        |
| 2026-11-13 | done   | ~~**NPM cleanup**<br>Update web development tooling flagged by npm audit and deprecation warnings~~ | [details](backlog/web-dev-dependencies.md)       |

## Future work

| Date       | Status | Description                                                                                          | Details                                       |
| ---------- | ------ | ---------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 2026-12-07 | open | Casual and intensive subscription tiers, each with week, month and year | [details](backlog/subscription-tiers.md) |
| 2026-12-02 | open | **Monitoring: SMS alerts**<br>Send the admission alerts to an SMS channel as well as email, kept across monitoring re-provisioning | [details](backlog/sms-alerts.md) |
| 2026-11-30 | open | **Product: learner insight**<br>A purpose-built store for learners' situation seeds, separate from API logs, designed with the privacy policy | [details](backlog/learner-insight-store.md) |
| 2026-11-19 | open | Learn from the Anki community how decks are shared, authored and reviewed, for use if early users want easier review or customization | [details](backlog/anki-community.md) |
| 2026-11-14 | open | **Tooling: Issue tracker**<br>Move todo tracking from the wiki to an issue tracker after the launch | [details](backlog/issue-tracker.md) |
| 2026-11-13 | open | **API: partial retry**<br>Regenerate only a failed section of an English reply, compared with the merging approach | [details](backlog/partial-retry.md) |
| 2026-11-13 | open   | **UX: Personalized suggestions**<br>Tailor suggested situations and phrasebooks to the learner's use | [details](backlog/usage-based-suggestions.md) |

## Vis-d

### UI

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-11-27 | open | Create a fallback background image for phrasebooks whose generated cover failed | [details](backlog/fallback-cover-image.md) |

## Prompt improvements

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-10 | open | **Prompt: Chinese reading syllables**<br>Stop the translation model from bracketing two hanzi with one pinyin syllable, as in 很高[hěn], or one hanzi with a whole word | [details](backlog/chinese-reading-syllables.md) |
| 2026-11-14 | open | **Content: /context topics**<br>Review topic granularity for broad seeds such as directions, where narrow sibling topics overlap | [details](backlog/context-topic-granularity.md) |
| 2026-11-14 | open | **Content: /context topics**<br>Adopt the checklist rule that keeps courtesy and repair topics out of `/context` | [details](backlog/context-checklist-specificity.md) |
| 2026-11-14 | open | **Content: exchange titles**<br>Review DeepSeek exchange titles and try removing people-centred ones | [details](backlog/exchange-titles.md) |
| 2026-11-12 | open   | **Content: streamline prompts**<br>Evaluate moving deterministic shaping out of the translation prompt           | [details](backlog/translation-prompt-shaping.md) |
| 2026-11-12 | open   | **Content: phrasebook polish**<br>Keep thanks to hosts out of Things to say in a future English prompt iteration | [details](backlog/host-thanks.md)                |
