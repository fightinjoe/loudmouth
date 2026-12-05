---
kind: record
status: current
summary: "Native-first phrasebook test 9: giving the gloss model the chapter as nested conversations in order (gloss prompt v4) cuts English-meaning errors from about 19 to 12 in 24 topics and is ranked best most often; placeholders in curly braces ({name}) survive into the English, but placeholders did not add quality on their own; two single-card hard failures show why checks must be soft."
verified: 2026-12-03
---

# Native-first phrasebook comparison, test 9

[Test 8](2026-12-03-native-phrasebook-test-8.md) found more English-meaning errors after the gloss examples were cut. The owner's hypothesis is that context helps translation, so on 2026-12-03 the owner asked to give the gloss step the conversations in order, to allow placeholders for facts only the learner knows, and to explain the Japanese readings in parentheses. Nothing in production changed.

**Outcome:** passed for the context fix, informational for placeholders. With the conversations in order, English-meaning errors fell by about a third and the version was ranked best most often.

## Method

- **Arms** (`api/evals/scripts/eval-native-phrasebook.js`):
  - I-ds-r: test 8's slimmer rules (prompt v5, gloss prompt v3 with a flat list of lines).
  - J-ds-r: as I, with gloss prompt v4 (`api/evals/native-phrasebook/gloss-prompt-v4.txt`): the input holds Things to say, each exchange with its turns in order (speaker, main line, alternatives) and the example conversation as one conversation, each line with its index; the prompt asks to read the whole chapter first and gloss each line at its point in the conversation.
  - K-ds-r: as J, with prompt v6 (`facts-section-v6.txt`): the writer may use a placeholder in curly braces with a short English label (`{name}`, `{country}`) for something only the learner knows that the answers do not give, and never a blank; the gloss copies placeholders unchanged.
- **Placeholder syntax:** square brackets are the inline reading syntax for Japanese and Chinese (`叫[jiào]`), and card assembly deletes other bracketed text (`stripStrayBrackets` in `api/src/reading.js`; [backlog item](../../todo/backlog/proper-noun-placeholders.md)). The test therefore uses curly braces internally; the app could show them as `[name]`.
- **New soft checks:** a line whose English meaning does not keep the same placeholders is flagged; a Japanese or Chinese line with kana or pinyin in round brackets counts as missing readings (one more generation call).
- **Requests:** Costa Rica surf, cilantro tacos, haircut and Japanese vegan (strict diet), 2 repetitions; I's runs for 3 requests are test 8's, its haircut runs are new.
- **Review:** 3 Claude Opus 5.5 subagents on the owner's subscription, blind, rubric 3.0, with an added request to check every English meaning against its line. English-meaning errors below are the correctness errors whose note is about the English.

## Results

| Request (topics reviewed) | I: flat list, best / correctness errors (English) | J: conversations in order | K: J plus placeholders |
|---|---|---|---|
| Costa Rica surf (10) | 5 / 17 (11) | 3 / 12 (4) | 2 / 16 (9) |
| Cilantro tacos (4) | 1 / 3 (2) | 2 / 2 (1) | 1 / 2 (2) |
| Haircut (6) | 0 / 5 (2) | 4 / 3 (1) | 2 / 7 (4) |
| Japanese vegan (4) | 2 / 6 (4) | 2 / 9 (6) | 0 / 4 (2) |
| All (24) | 8 / 31 (19), 6 material | 11 / 26 (12), 4 material | 5 / 29 (17), 4 material |

- **Context:** with the conversations in order, English-meaning errors fell from 19 to 12, most in Costa Rica (11 to 4), and the mean correctness score rose from 3.15 to 3.40 in Spanish. Japanese did not improve in 4 topics (one material error: "ethical" for "religious").
- **Remaining English errors in every arm:** "Listo" as "Ready", "luego" as "then", "la atención" as "attention", notes left inside the English ("(Ready.)"), wrong surf words in the Spanish ("cepillo" for wax, "mar afuera" for onshore wind).
- **Placeholders:** used in 5 of 8 K runs ("Soy de {country}." → "I'm from {country}."), none missing from the English and no blank lines. K was not better than J on correctness; the difference between them is run-to-run variation, not the placeholder rule.
- **Hard failures:** 2 of 18 new runs failed on one card: a Japanese Word still without readings after the retry (J), and a gloss reply with a malformed `senseKey` twice (K). Under the soft-check rule both would drop or repair one card.

### Japanese readings in parentheses

In one test 8 topic DeepSeek wrote every kanji's reading in round brackets and dropped the kanji ("(どうぶつせい)の(もの)は…"). This is not ruby: ruby keeps the kanji and adds the reading above it (written `動物性[どうぶつせい]` and rendered by the app). The parenthesized line passed the script check (it has kana) and the missing-reading check (no kanji left). The new check catches it; it did not occur in test 9.

## Limits

- The haircut request names no country; one reviewer's brief named Costa Rica next to it, so it marked euros and Spain's words as wrong in every arm. That affects all arms alike.
- 24 topics, 1 reviewer model per item; the English-meaning count depends on the reviewer's notes.

## Cost

About $0.39 on OpenRouter (18 phrasebooks and a smoke run). Reviews ran on the owner's Claude subscription.
