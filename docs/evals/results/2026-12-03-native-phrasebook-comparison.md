---
kind: record
status: current
summary: "First comparison test of the native-first phrasebook proposal: the current English-first pipeline against 7 native-first arms on 6 requests in all 5 languages, 3 repetitions each. Native generation removes source drift and adds local speech; Japanese readings fail when a second model annotates text it did not write."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 1

The [native-first proposal](../../proposals/native-phrasebook-generation.md) asked for a small test before any production work. The owner approved the paid calls for the new test prompts on 2026-12-03. Nothing in production changed: the prompts, fixtures and runner live in the evaluation area.

**Outcome:** mixed. Native generation fixed the drift that started the proposal and produced clearly more local speech, at similar cost and slightly higher latency on DeepSeek. Japanese readings are the open problem: a separate gloss model that annotates text it did not write fails or makes silent errors, unless it is the slower Gemini 3.8 Flash. No blind judge review was run, so the quality findings come from one reviewer reading the output.

## Method

- **Runner:** `api/evals/scripts/eval-native-phrasebook.js` with `api/evals/scripts/native-phrasebook-report.js`. Arm A calls the production `performPhrasebook` with its default backends. The native arms reuse production request parsing, generation-reply repair, `validateTranslationResponse`, `assemblePhrasebook` and `validatePhrasebookResponse`, so every accepted result is a valid v4 response.
- **Prompts:** `5262b73:api/evals/native-phrasebook/native-prompt.txt` (native generation, with the English haircut example), `gloss-prompt.txt` with `gloss-reading-ja.txt` and `gloss-reading-zh.txt` (English gloss and annotation), and `combined-addendum.txt` with `combined-reading-ja.txt` and `combined-reading-zh.txt` (one call that writes text and gloss).
- **Requests:** `api/evals/native-phrasebook/requests.json`: the Costa Rica surf request that drifted on 2026-12-02 (answers from the owner), the haircut request from the production prompt example, Japanese vegan ordering, Mandarin feeling sick, Czech directions (from `api/evals/fixtures/baseline/`), and a new Ukrainian dinner with a partner's family in Lviv (topics from one `/context` call). All 6 use `ability: basics`; 22 topics in total.
- **Runs:** 8 arms × 6 requests × 3 repetitions = 144 phrasebooks, 4 at a time, on 2026-12-03. After the first run, the Japanese gloss reading format changed (below), and Japanese was run again for the 5 arms with a separate gloss call. Each run allows one more call per topic and stage when a reply is unusable, as production does.
- **Checks:** deterministic, on every card: text equal to gloss, gloss not English (by script for `zh`, `ja`, `uk`; by Spanish or Czech letters for `es`, `cs`), target text in the wrong script, Russian-only letters in `uk`, and gloss notes in parentheses. The gloss model can also report a `problem` for a line.

| Arm | Generation | Second call |
|---|---|---|
| A | Current: DeepSeek writes English | Gemini 3.5 Flash Lite translates |
| B-ds | DeepSeek native, current field order | Flash Lite glosses |
| C-ds | DeepSeek native, conversation first | Flash Lite glosses |
| C-ds-g38 | DeepSeek native, conversation first | Gemini 3.8 Flash glosses |
| C-fl | Flash Lite native, conversation first | Flash Lite glosses |
| C-g38 | Gemini 3.8 Flash native, conversation first | Flash Lite glosses |
| E-fl | Flash Lite writes text and gloss in one call | none |
| E-g38 | Gemini 3.8 Flash writes text and gloss in one call | none |

Gemini 3.8 Flash ran with low thinking (it rejects minimal); the others ran as production does.

## Results

| Arm | Phrasebooks OK | Median time | p90 time | Median call, stage 1 | Median call, stage 2 | Mean cost | Mean cards | Drifted topics | Gloss notes |
|---|---|---|---|---|---|---|---|---|---|
| A | 14 of 18 | 11.6 s | 13.1 s | 3.6 s | 3.9 s | $0.0158 | 148 | 2 of 52 | 0 |
| B-ds | 17 of 18 | 12.2 s | 22.0 s | 4.8 s | 4.1 s | $0.0199 | 148 | 0 | 36 |
| C-ds | 18 of 18 | 14.0 s | 26.7 s | 5.0 s | 4.2 s | $0.0180 | 140 | 0 | 45 |
| C-ds-g38 | 17 of 18 | 23.9 s | 27.1 s | 4.5 s | 12.8 s | $0.0321 | 141 | 0 | 66 |
| C-fl | 18 of 18 | 13.7 s | 22.9 s | 3.3 s | 3.3 s | $0.0227 | 96 | 0 | 32 |
| C-g38 | 17 of 18 | 24.8 s | 56.6 s | 10.0 s | 4.5 s | $0.0377 | 126 | 0 | 61 |
| E-fl | 15 of 18 | 5.6 s | 18.1 s | 5.2 s | – | $0.0211 | 90 | 0 | 10 |
| E-g38 | 18 of 18 | 28.5 s | 88.3 s | 17.0 s | – | $0.0451 | 115 | 0 | 47 |

"Drifted topics" counts topics where at least 30% of cards have the same text on both sides. Failures: all 4 in arm A were the production 15-second timeout on a Flash Lite translation call while 4 phrasebooks ran at once; in the native arms they were Japanese or Chinese reading mismatches after the retry (5) and provider HTTP errors (1).

### Drift

- Arm A drifted in 2 of 52 topics, both whole topics: "Ask about ocean conditions" in Costa Rica (34 of 36 cards Spanish on both sides, the same topic as the 2026-12-02 capture) and "Compliment the food" in Lviv (41 of 41 cards Ukrainian on both sides). The drift is reproducible and not only Spanish.
- No native arm drifted. The remaining "text equal to gloss" cards are loanwords such as `longboard` and `leash`, and the remaining "gloss not English" hits are Czech place names such as Anděl and Můstek in English glosses. Neither is an error. No Ukrainian card had Russian-only letters.

### Local speech

Costa Rican expressions in the 3 Costa Rica phrasebooks of each arm, counted in the target text:

| Arm | pura vida | mae | tuanis | chiva | voseo (vos, conocés, querés, …) |
|---|---|---|---|---|---|
| A | 0 | 0 | 0 | 0 | 3 |
| B-ds | 10 | 13 | 3 | 3 | 14 |
| C-ds | 13 | 7 | 2 | 3 | 0 |
| C-ds-g38 | 7 | 6 | 5 | 2 | 4 |
| C-fl | 16 | 5 | 0 | 0 | 1 |
| C-g38 | 19 | 3 | 6 | 0 | 0 |
| E-fl | 14 | 2 | 0 | 0 | 3 |
| E-g38 | 10 | 0 | 3 | 1 | 0 |

Reading the first repetition side by side: native partner lines sound like the place ("¿De dónde nos visita?", "Qué dicha", usted from a Costa Rican local, a "soda" for a cheap diner; "у вас золоті руки", пампушки and вареники in Lviv), while arm A has translated-sounding lines ("¿Tienes afición por el surf?") and typos in Japanese ("みりく", "生まクリーム"). Gemini 3.8 Flash uses "pura vida" most, up to about 6 times in one phrasebook, which is close to too much. Gloss notes explain the expressions ("Dude, what a good wave you caught! (Costa Rican slang; mae = dude)"); Gemini 3.8 Flash generation produced some notes longer than the six words the prompt allows.

### Content size and the generation model

- DeepSeek native (B-ds, C-ds) keeps the size of today's chapters (140 to 148 cards) at a cost within about 15% of arm A and a median time 0.6 to 2.4 s longer.
- Flash Lite native (C-fl, E-fl) is thin: 90 to 96 cards, about a third fewer. Its Ukrainian had spelling errors that the gloss model reported (хлопец, часм, and a Latin š in "оближеš"), and its first Japanese attempts wrote whole topics in rōmaji until the prompt named the script for each language.
- Gemini 3.8 Flash native (C-g38, E-g38) reads well but takes 2 to 2.5 times as long (median 25 to 29 s, p90 57 to 88 s) and costs 2 to 3 times as much.
- Conversation first (C-ds) against the current field order (B-ds) showed no clear difference in these measures; B-ds had slightly more cards and was slightly faster. A blind review is needed to compare them.

### Japanese and Chinese readings

The gloss call has to add readings to text that another model wrote. This is the weakest part of the design:

- **Copying the text with readings inline** (the proposal's first design, in the trial runs before the full run): Flash Lite changed the text while copying it, for example 肉 to 出汁 (meat to dashi, a change of meaning), kana to kanji, and 。 to a period. The exact-copy check caught every case, and every Japanese phrasebook with a separate gloss call failed after the retry.
- **One reading per kanji word, as `written=reading` pairs** (full run 1): models listed kanji spellings of words the text writes in kana (有 for ある, 出来 for できる) and left out other kanji; 1 of 15 Japanese phrasebooks passed.
- **The same pairs, with the kanji runs of each line given in the input and code skipping kanji words that are not in the text** (the final Japanese runs): 13 of 15 passed. But Flash Lite still wrote okurigana twice in about 2% of readings, for example 煮干[にぼし]し and 使[つかっ]って. These pass every structural check and reach the card.
- **Gemini 3.8 Flash as the gloss model** made no such errors and failed 1 of 3 Japanese phrasebooks, but it added about 9 s per topic.
- **The model that wrote the text adds the readings** (arm A today, and the one-call arms): no doubled okurigana, and E-g38 completed all 3 Japanese phrasebooks.
- **Mandarin** worked with one pinyin string per hanzi run: 1 of 15 two-call phrasebooks and 1 of 6 one-call phrasebooks failed after the retry.
- Agreement of whole-line readings with the kuromoji analyzer was 86 to 93% in every arm, including A. Kuromoji itself misreads counters and common words (一人, 何, 鶏), so it is a cross-check, not a reference.

### Provider limits found

- Vertex rejects a response schema with `400 INVALID_ARGUMENT` when it is too complex: the one-call schema with exchanges and Words together, and gloss schemas with exact item counts on arrays of objects for Japanese topics. The runner leaves out those inner bounds and checks counts in code.
- With the SDK's retry wrapper, a Vertex error reaches the code as "Retryable HTTP Error" with no status, so a 429 cannot be told apart from a 5xx. Arm A's Flash Lite translation calls also hit the 15-second production timeout under 4 parallel phrasebooks.

### Gloss model as a reviewer

The gloss model reported 10 real errors in native text without being asked to review style, for example "zahnotu" and "dva zastávky" (DeepSeek Czech), "Quédeje" and "Ahorras" (Flash Lite Spanish), and the Ukrainian typos above. How many errors it missed was not measured.

## Against the proposal's criteria

1. No drift and no non-English gloss: **met** in every native arm.
2. Judge preference for natural speech: **not run**. One reviewer read the first repetition and preferred native output in every language.
3. Gloss meaning errors: **not measured**.
4. No Russian letters in `uk`: **met**. Reading mismatches rare enough for one retry: **not met** for Japanese with a Flash Lite gloss; met with Gemini 3.8 Flash or when the writer adds the readings.
5. Latency within about 20% and cost within about 1.5 times arm A: **C-ds about 21% slower in median, 14% dearer**. The Gemini 3.8 Flash arms are far outside.

## Limits

- One reviewer, not blind, not a native speaker of the 5 languages. No native-speaker baseline exists ([evaluation guidance](../index.md)).
- 3 repetitions of 6 requests. Latency was measured with 4 phrasebooks running at once, which also caused arm A's timeouts.
- The Japanese gloss format changed between runs; the table uses the final format for the 5 two-call arms.
- Raw outputs are in the ignored `api/evals/artifacts/` folder and are not kept.
