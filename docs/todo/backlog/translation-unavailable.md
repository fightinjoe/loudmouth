---
kind: record
status: current
summary: Keep a line without a usable translation as a saved card marked Translation unavailable, and a topic that cannot be translated as a failed topic, instead of failing the phrasebook.
verified: 2026-12-04
---

# Translation unavailable for a broken conversation line

Part of the [backlog](../backlog.md).

- **What:** When an exchange turn's first response or an example line has no usable translation (blank, unreadable readings), the API keeps the line with a new flag instead of rejecting the attempt, and the web app shows the English with Translation unavailable in place of the target text. Since translations are matched by key (2026-12-04), a translation the model leaves out affects only its own line, which this form covers. A card without a translation is saved to the library so it can be filled in later (owner decision 2026-12-04); no repair mechanism exists yet, but one may come. A topic whose translation is unusable (an unreadable reply after the retry) is kept as a failed topic and the learner is told, instead of failing the whole phrasebook (owner decision 2026-12-04); the request fails only when every topic fails. Needs a response and card-schema change for a card without target text and for a failed topic, their storage, Review and star behavior, tests in api/src and web/app, and the iOS work in [iOS: translation unavailable](ios-translation-unavailable.md).
- **Why:** Owner decision 2026-12-03 while making translation checks soft: a broken conversation line should be flagged and shown as Translation unavailable. Today `validateTranslationResponse` in `api/src/phrasebook/parse.js` drops bad Words, Things to say lines and alternative responses with `content-dropped` flags, but a broken conversation line still rejects the attempt and, after one retry, fails the request with 502 ([POST /phrasebook](../../api/phrasebook.md#model-tasks-and-raw-authoring-output)). Dropping such a line would leave a reply to a missing question. Every Phrase card needs nonblank target text (`docs/card-schema.md`), so the line needs a new form.
- **Open questions:** How a card without target text and a failed topic are represented in the response and the card schema; whether such a card appears in Review and can be starred before it is filled in.
- **Done when:** A conversation line or a mismatched topic no longer fails the request; the response carries the new flag, the web app shows Translation unavailable, tests cover the API and web paths, and docs/api/phrasebook.md and docs/card-schema.md describe the form.
