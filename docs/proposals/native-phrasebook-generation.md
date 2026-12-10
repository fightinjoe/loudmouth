---
kind: proposal
status: proposal
summary: Proposed native-first /phrasebook pipeline that writes each topic in the target language and then glosses it into English, as a parallel pipeline beside the current English-first one; pipeline shape, gloss pass, readings from the writer, card gloss, model per language, checks, cost, the results of tests 1 to 9 and the next steps. Not approved.
sources: [api/src/phrasebook/index.js, api/src/phrasebook/parse.js, api/src/phrasebook/prompt.txt, api/src/phrasebook/translate-prompt.txt, api/src/llm-config.js, api/src/protection/policy.js, api/src/pricing.js, api/evals/scripts/eval-native-phrasebook.js]
verified: 2026-12-09
---

# Native-first phrasebook generation

Nothing on this page is implemented or approved. The current pipeline is owned by [POST /phrasebook](../api/phrasebook.md); this page proposes a second pipeline beside it. [Test 1](../evals/results/2026-12-03-native-phrasebook-comparison.md) and [test 2](../evals/results/2026-12-03-native-phrasebook-test-2.md) have run; the [next steps](#next-steps) fix the remaining quality problems before a build decision.

## Problem

Today a model writes each topic in English (`api/src/phrasebook/prompt.txt`) and a second model translates it (`api/src/phrasebook/translate-prompt.txt`). Code uses the English as the card gloss without checking it. That causes 2 problems:

1. **Source drift.** In one captured request (seed "Surf vacation in Costa Rica", `es`, 5 topics, DeepSeek on 2 OpenRouter hosts, no retry, no flags), 2 topics came back with Spanish source text: "Ask about ocean conditions" had 39 of 44 cards with Spanish on both sides, and exchange and Word-family titles were Spanish. Test 1 reproduced it in 2 of 52 topics, the same Costa Rica topic and a Ukrainian one. The prompt already says "English only". No code check catches this, and a check for "not English" does not work in every language.
2. **No native idiom.** English-first generation cannot produce what a local says when no English line leads to it. In test 1 the current pipeline wrote no "pura vida", "mae" or "tuanis" in 3 Costa Rica phrasebooks; every native arm did.

## Proposal

Add a second pipeline that returns the same v4 `/phrasebook` response:

1. **Native generation:** a model writes each topic directly in the target language, in the same four-section shape as today.
2. **Gloss:** a second, different model reads that topic and adds the English gloss, English titles, Word fields and source spans. For `ja` and `zh`, the writer has already put the readings inline ([readings](#readings-decided-by-the-tests)).

A server setting selects the pipeline for each language. The app, the iOS client, the card schema and the response contract do not change. A language moves to the native pipeline only after its own results are good; the other languages stay on the English-first pipeline.

What this fixes:

- **Drift becomes harmless.** Target-language text is the correct output. No native arm in test 1 drifted. The remaining risks, a non-English gloss or wrong-language target text, are easier to check (see [checks](#checks)).
- **Native idiom and register.** Local words, partner lines that sound like a local ("¿De dónde nos visita?", "Qué dicha", "у вас золоті руки"), and a regional variety chosen while the text is written.
- **An independent check.** The gloss model reads text it did not write. In test 1 it reported 10 real spelling and grammar errors in the native text without a request to review style.

## Results so far

Details: [test 1](../evals/results/2026-12-03-native-phrasebook-comparison.md) (8 arms, 5 languages), [test 2](../evals/results/2026-12-03-native-phrasebook-test-2.md) (Spanish and Japanese, 1 phrasebook at a time, blind reviews) [test 3](../evals/results/2026-12-03-native-phrasebook-test-3.md) (learner facts, conflict flags, Jev) [test 4](../evals/results/2026-12-03-native-phrasebook-test-4.md) (facts in English, rules routed by Jev) [test 5](../evals/results/2026-12-03-native-phrasebook-test-5.md) (severity from `/context`, behavior by severity) [test 6](../evals/results/2026-12-03-native-phrasebook-test-6.md) (topics chosen after the answers) [test 7](../evals/results/2026-12-03-native-phrasebook-test-7.md) (topics revised from the draft) [test 8](../evals/results/2026-12-03-native-phrasebook-test-8.md) (the owner's slimmer rule set, rubric 3.0) and [test 9](../evals/results/2026-12-03-native-phrasebook-test-9.md) (conversations in order for the gloss, placeholders).

- **Drift:** today's pipeline drifted in 2 of 52 topics; no native arm drifted.
- **Spanish quality:** blind reviewers ranked native conversation-first best in 22 of 32 reviews (today's pipeline: 4) and in 10 of 16 in test 2 (today: 1). Today's Spanish has Spain words in Costa Rica and literal calques.
- **Japanese quality:** a tie. Today's Japanese has Gemini's spelling errors; native Japanese has none but often breaks the learner's "fully vegan" answer.
- **Speed:** with 1 phrasebook at a time, native 2-call generation takes 10.3 to 11.0 s against 10.4 s today across 6 requests. Japanese with readings takes about 17 s against about 15 s today.
- **Cost:** about the same as today with 2 calls; 3 to 4 times lower with 1 call.
- **Readings:** the writer must add them. Annotation by a second model fails or writes silent errors.
- **Today's pipeline had a second defect,** a translation shifted by one line that still passed validation. Since 2026-12-04 translations are matched to their English by key ([record](../evals/results/2026-12-04-keyed-translation.md)); the gloss call must do the same.
- **Learner facts:** asking the writer to list the learner's hard facts first (`learnerFacts`) cut Japanese conflicts from 11 to 4, but a facts list written in the target language fixed the wrong regional word for the allergen in a Mexico City chapter ("cacahuete" for "cacahuate"). In every arm, allergy chapters also have conversation-level safety errors, such as staying after the kitchen says it fries in peanut oil.
- **Conflict flags** from the gloss model or from Jev are precise but catch few conflicts (2 or 3 of 13 to 19); most conflicts are about the course of a conversation, not one line.
- **Jev** classifies a request as none, preference, hard or safety in about 0.2 s for about $0.00002, in line with a reader's judgment.
- **Facts in English, routed by Jev (prompt v3)** is the best version so far: ranked best in 17 of 32 topics (v1: 4, v2: 11), the fewest material errors, and only Mexico City's "cacahuate". Allergy chapters still keep ordering in a kitchen that uses the allergen.
- **Severity from `/context`, behavior by severity (owner decision: depends on severity):** a Jev-routed safety section makes `/context` ask "How does a reaction start?" with 3 fixed answers (11 of 12 allergy runs; production 0), and the child's age or the urgency where they matter. A behavior rule per answer (prompt v4) cut material safety errors on the peanut request from 47 to 19 and is nearly clean at the eating-only level, but at the airborne level the learner rarely leaves.
- **Topics after the answers (prototype of a separate topics call):** about 1.1 s, topics that follow the answers and the same severity rule text, and fewer safety errors at the airborne level (10 to 4 in 2 phrasebooks); no gain at the eating-only level, where a "refusing modified dishes" topic invited dishes with the allergen left off. It also pruned the Costa Rica topics too far.
- **Topics revised from the draft (prompt v3):** the topics call starts from `/context`'s draft topics, changes what each answer calls for and keeps the rest. It kept "Report lost gear" and "Chat with locals" for Costa Rica, followed the allergy policy, scored 3.7 fit and 3.4 retention against 2.6 and 2.9 for the draft, and was preferred in whole-phrasebook reviews. Median 0.95 s. Owner view: the extra call is acceptable because generation starts at the same time, and the call should see all answers, not only safety answers.

## Pipeline shape

### Kept: one call per topic, 2 stages

Each topic keeps its own generation call and its own gloss call, as today.

| Shape | Result | Reason |
|---|---|---|
| One generation call per topic, then one gloss call per topic | **Proposed** | Topics run in parallel, so latency is about 1 generation plus 1 gloss; generation runs at most four topics at a time, so a fifth or sixth topic waits for a free worker, as today. A failure or retry affects 1 topic. It fits the current recovery rules, `topicWorkLimits` and admission. Test 1: about 2 s more than today with DeepSeek. |
| One generation call for all topics | Rejected | A model writes output one token at a time, so 6 topics in one call take about 6 times as long. The 6,000-token output cap does not fit 6 topics in `ja`. One bad reply fails the whole phrasebook. |
| One bulk gloss or translation call for all topics | Rejected | Same latency, cap and failure problems. Long flat arrays also make index alignment less reliable. The only gain, consistent glosses and sense keys across topics, is small. |
| Conversation call, then an expand call that adds Things to say and Words, then gloss | Not now | A third serial stage, about 3 to 5 s. Conversation-first field order in one call (next section) is the cheaper form and showed no measurable change. |
| One call per topic that writes target text and English together | Tested; a cost option, not the default | With DeepSeek (test 2) it is 3 to 4 times cheaper but not faster: it writes about twice the output, and longer calls meet more slow hosts. Reviewers ranked it below 2 calls in Costa Rica and above them for the haircut. With Flash Lite it is fast but thin; with Gemini 3.8 Flash it is too slow (test 1). It loses the independent check. |

### Changed: conversation first

The model writes JSON fields in schema order, so the generation schema asks for `exampleConversation` first. Code sets the display order, so the app does not change. Blind reviewers preferred conversation first over today's order in Spanish (22 against 6 of 32 reviews); Japanese showed no difference.

### Changed: no wait for all topics

Today translation starts only when every English topic is accepted. In the native pipeline, each topic's gloss call starts when its own generation is accepted, so latency is the slowest single topic (generation plus gloss), plus the wait for a generation worker when there are more than four topics. When a topic fails, sibling work is still cancelled; gloss calls that already ran are lost cost, at most 1 call for each topic.

## Stage contracts (sketch)

### Native generation

- **Input:** the same task as today, `{seed, language, ability, answers, topic, otherTopics}`, with new instructions.
- **Output:** the same shape as the English reply (`EnglishModelOutput` in the [contract](../api/phrasebook.md#model-tasks-and-raw-authoring-output)), with every string in the target language, including exchange and Word-family titles. Words are dictionary forms. No English and no romanization. For `ja` and `zh`, every kanji or hanzi carries its reading inline, as today's translation does (`api/evals/native-phrasebook/native-reading-ja.txt`, `native-reading-zh.txt`).
- **Reuse:** the reply has the same shape, so `readGenerationReply` and `combineGenerationAttempts` in `api/src/phrasebook/parse.js` apply unchanged, with the same repair flags and retry rules. A line with a kanji or hanzi left without a reading earns one more call; the [next steps](#next-steps) replace that with a repair of only those lines.
- **Instructions** (current candidate: `api/evals/native-phrasebook/native-prompt-v3.txt` with `facts-section-v6.txt`; earlier versions were removed on 2026-12-04 and are in git history at `5262b73`): written in English. They keep the four sections, the ability rules, the "no English escape" rule and the rule against universal phrases in Things to say and Words. New rules:
  - Write as a local speaker in the place the seed implies says it, in the regional variety of that place. If no place is implied, use the most widely spoken variety.
  - Use standard everyday speech. Use a local expression only where locals really use it in this situation, and never in lines about health, allergies, medicine, safety, money owed or legal matters.
  - For each partner, choose the form of address a local would use, and keep it with that partner.
  - Name the script for each language: kanji and kana, never rōmaji; simplified characters, never pinyin; Ukrainian Cyrillic, never Russian forms. Without this line Flash Lite wrote whole Japanese topics in rōmaji.
- The English haircut example did not pull the output toward translated text in test 1: the native haircut chapters use their own content ("máquina del dos", "patillas", Bizum).

### Gloss

Current candidate: `api/evals/native-phrasebook/gloss-prompt-v4.txt` with `gloss-romanization-ja.txt`.

- **Input:** the task, the English topic title, the target-language titles, and every phrase and word as a flat list with its section, speaker and exchange index. For `ja`, each entry also carries its text with inline readings, so the romanization follows them.
- **Output:** one object per input entry, so a gloss travels with its other fields:

```ts
type GlossModelOutput = {
  exchangeTitles: string[]; familyTitles: string[];    // English UI titles
  phrases: {gloss: string; problem?: string; romanization?: string}[];   // romanization: ja
  words: {gloss: string; partOfSpeech: PartOfSpeech; senseKey: string;
          source?: {phraseKey: string; surface: string; occurrence: number};
          problem?: string; romanization?: string}[];
};
```

- **Gloss rules:** a short, natural English equivalent that keeps every name, number, negation, condition and request. A local expression gets a short note in parentheses: "Dude, what a good wave you caught! (Costa Rican slang; mae = dude)".
- **`problem`:** a short note only when the text is not in the target language, mixes in another language, has a clear grammar or spelling error, or makes no sense in the situation. Code logs it; the response does not carry it.
- **Keys, not positions:** each entry carries the key of its input entry, as in today's keyed translation, so a skipped line cannot shift later glosses. That test also showed the cost of the format: one object per line cost about 85% more output tokens than compact `"key|text"` strings, so the gloss reply needs the compact form where it can.
- **Schema:** Vertex rejects schemas with exact item counts on arrays of objects for long topics (`400 INVALID_ARGUMENT`, schema too complex), and also a property per key. Keys make a missing entry visible instead.
- **Card assembly:** code maps the output onto the current translation contract and calls `validateTranslationResponse` and `assemblePhrasebook`: `text` and its readings come from the writer, and `translation` is the gloss.

## Decisions to make

### Readings: decided by the tests

The model that writes the Japanese or Chinese text adds its readings inline. In test 2, DeepSeek did this in 6 of 6 phrasebooks with no missing readings and no doubled okurigana, and its readings agree with the kuromoji analyzer as often as today's (95%). A second model that annotates text it did not write fails or makes silent errors: Flash Lite wrote okurigana twice (煮干[にぼし]し) and changed text while copying it, and Gemini 3.8 Flash was slow and still failed 2 of 6. Deterministic analyzers misread counters and common words (一人, 何, 肚子).

The cost: DeepSeek's Japanese output grows by about 60% (about 3 s per topic), and a missing reading reruns the topic.

### Card gloss: one string or a note field

The card has one required `translation` string. The shared schema already accepts optional `notes` and `formality` (`'slang'` among its values) on every card (`docs/card-schema.md`), but neither client shows them. Test 1 put notes in parentheses in the gloss, about 1 to 4 per phrasebook depending on the arm, mostly for local expressions; Gemini 3.8 Flash sometimes wrote notes longer than the 6 words allowed. The owner will decide after reading the output whether to move notes to `notes` or `formality`.

### Model for each language

- **Generation:** DeepSeek. It keeps today's chapter size and speed and writes the best local Spanish and error-free Japanese text. Its weakness is the learner's facts, which the [next steps](#next-steps) address. It made a few grammar errors in Czech ("dva zastávky", "zahnotu"), which the gloss model reported. Gemini 3.8 Flash is too slow; Flash Lite is thin and makes spelling errors when it writes the target language, which is also where today's Japanese typos come from.
- **Gloss:** Flash Lite, which takes 3 to 4 s per topic. Its English is sometimes literal ("Listo" as "Ready").
- **Fallback on a DeepSeek 429:** the one-call shape on Flash Lite is the fastest single call that returns a complete topic, at the cost of a thinner chapter.

### Selection setting

A new server setting in `api/src/llm-config.js`, for example `PHRASEBOOK_PIPELINE`, with `english-first` as the default and a list of native languages. Clients cannot choose it, as with `PHRASEBOOK_GENERATION_BACKEND`.

### Module layout

A new folder `api/src/phrasebook-native/` for the orchestrator, the prompts and the gloss mapping. It imports the shared request parsing, generation reply repair, `validateTranslationResponse` and `assemblePhrasebook` from `api/src/phrasebook/` instead of copying them, as the test runner does. The final response goes through the same `validatePhrasebookResponse`.

## Checks

Every content check is soft (owner decision 2026-12-03): a failing reply earns at most one more call; after that, code repairs at the card level (drops the card, or keeps it without readings) and reports a response flag at failure level 1. Only a topic left with no usable content fails, as today's "no phrases" rule does. No check fails a whole phrasebook because of one card. Since 2026-12-04 today's endpoint also repairs or drops single bad translation items with flags ([POST /phrasebook](../api/phrasebook.md#model-tasks-and-raw-authoring-output)); an unreadable reply rejects the attempt, and so does a conversation line without a usable translation until the [Translation unavailable](../todo/backlog/translation-unavailable.md) form exists. The native test runner repairs or drops single Words the same way.

The script checks are general rules for the current 5 languages and must be extended per language as languages are added.

| Check | Languages | How |
|---|---|---|
| Target text is in the target script | `zh`, `ja`, `uk` | Each line has Han, kana or Cyrillic letters, as required. A reply that fails earns one more generation call. |
| Ukrainian is not Russian | `uk` | Letters that exist in Russian but not in Ukrainian (ы, э, ъ, ё) fail the line. |
| No Latin letters inside Cyrillic or CJK words | `uk`, `ja`, `zh` | Test 1 found a Latin š in a Ukrainian word ("оближеš"). |
| A drifted topic | all | Many cards with text equal to gloss. Single equal cards are normal: loanwords such as `longboard`. |
| Gloss is English | `zh`, `ja`, `uk` | The gloss, outside its parentheses, has no Han, kana or Cyrillic letters. |
| Gloss is English | `es`, `cs` | Only the drift check. Spanish or Czech letters in a gloss are usually place names (Anděl, Můstek). |
| Readings fit the text | `ja`, `zh` | Every kanji or hanzi has an inline reading. A line without one earns one more generation call; a Word still without one is dropped with a flag, a phrase is kept without readings. |
| Problems reported by the gloss model | all | Logged for monitoring; not a failure. |

## Cost, limits and protection

- DeepSeek native with Flash Lite gloss costs about the same as today ($0.011 to $0.022 against $0.010 to $0.024 per phrasebook in test 2); one call per topic costs $0.003 to $0.006.
- `topicWorkLimits` in `api/src/phrasebook/index.js`, `buildWorkPlan` in `api/src/protection/policy.js` and `PRICING` in `api/src/pricing.js` must price the new stages before a release. The calls for each topic stay the same: up to 3 generation calls and up to 3 gloss calls.

## Next steps

Current candidate (owner decisions 2026-12-03): prompt v6 (`api/evals/native-phrasebook/facts-section-v6.txt` with placeholders in curly braces, `safety-section-v5.txt`, `safety-levels-v6.json`) with gloss prompt v4 (`gloss-prompt-v4.txt`: the chapter as conversations in order), `/context` with the "Why do you avoid it?" question (`api/evals/context-safety/safety-section-v3.txt`), and a topics call that revises the draft topics with all answers (`topics-prompt-v4.txt`). Quality is judged with [rubric 3.0](../evals/rubric.md): correctness first, then orientation, coverage and value. Pointed rules for single cases stay out of prompts and code.

1. **English-meaning correctness.** Conversations in order cut English-meaning errors by about a third (test 9). Remaining errors are short replies taken literally and notes left inside the English; a stronger gloss model is the next general lever, at a measured cost.
2. **Translation unavailable.** Today's endpoint is soft for single items since 2026-12-04, and keeps a conversation line that only lacks a reading (interim); a conversation line with no usable translation needs the planned [Translation unavailable](../todo/backlog/translation-unavailable.md) form on web and [iOS](../todo/backlog/ios-translation-unavailable.md).
3. **Placeholders.** Curly braces in the model output and card text (square brackets collide with reading syntax); the app would show them as `[name]` ([backlog item](../todo/backlog/proper-noun-placeholders.md)).
4. **When `/context` asks the avoid question.** Jev still decides whether `/context` adds its safety section; "tacos without cilantro" did not get the question. Decide whether every seed with something to avoid should get it.
5. **Cut slow-host waits.** When a DeepSeek call has not answered after about 10 s, send a second copy and keep the first answer.
6. **Repair only missing readings.** Ask again for the lines without readings, not the whole topic.
7. **Then decide** between 2 calls and 1 call per topic; 1 call stays the cheaper option.

## Open questions

- **Safety-critical topics** (allergies, medicine): falling back to the English-first pipeline does not help; it made the same allergy errors in test 3. Jev's `safety` class now selects extra rules instead. See [contexts that need care](../business.md#contexts-that-need-care).
- **Register across topics:** each topic chooses its own form of address, by partner. Does one phrasebook need one register for the learner across all topics?
- **Too much slang:** Gemini 3.8 Flash used "pura vida" up to about 6 times in one phrasebook. The prompt rule may need a limit.
- **Related work:** `feat/327-english-slang` studies English regional slang. Its findings about slang evaluation can feed the blind review.
