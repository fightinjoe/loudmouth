---
kind: brief
status: current
summary: "HatchPhrase's target user, market position, competitors and contexts that need care; client roles, reach, growth and the business model join as they are settled."
verified: 2026-11-27
---

# Business model and positioning

Who HatchPhrase is for and how it stands against other products. What the product does is in the [brief](brief.md). Client roles, reach, growth and the business model are still being settled, in order, in the [business model and positioning plan](todo/busy-beetle/business-model.md#plan); each joins this page when it is decided. The reasoning behind the target user is in its [decision record](decisions/2026-11-19-target-user.md).

## Target user

People preparing for a specific upcoming encounter in a second language who want to speak for themselves rather than through a translator. The encounter defines what they need, not a destination or a curriculum. Examples from the owner's circle:

- traveling with in-laws in China, and finding vegetarian food in Japan;
- dinner with a partner's parents;
- a salsa dancing class;
- chatting casually with taxi drivers in Mexico City.

The audience is broader than partner-and-family language apps, since any encounter qualifies, and narrower than travel phrasebooks, since it serves people who want to talk with someone rather than get by. Travel is a common occasion, not the definition. Supported languages are listed in the [brief](brief.md#user-and-problem).

## Position

- **Against translators:** the learner prepares before the encounter and speaks for themselves, including understanding what the other person may say back.
- **Against general chatbots:** anyone can ask a chatbot for phrases. HatchPhrase adds structure (Things to say, Likely exchanges with alternatives, Words in families, an example conversation), pronunciation audio, review and a library the learner keeps.
- **Against AI travel packs:** packs are built per destination and drilled with exercises and points; HatchPhrase works per situation, teaches both sides of the conversation and has no scores or streaks ([product principles](brief.md#product-principles)).
- **Against partner-and-family apps:** no effort is asked of a partner, and the encounter can be with anyone.
- **Design and user experience** are a deliberate differentiator. In the owner's judgment (2026-11-19), the closest competitor's site reads as designed and built by AI; HatchPhrase competes on crafted design and interaction ([design](design.md)).

## Competitors

Read from vendor sites and search results on 2026-11-19; prices and claims are the vendors', not verified by use.

| Category | Examples | Core job | Price seen |
|---|---|---|---|
| Translators | Google Translate, Apple Translate, DeepL, Papago | Translate in the moment | Free |
| General chatbots | ChatGPT, Gemini, Claude | Anything on request, including a phrase list | Free or an existing subscription |
| AI conversation tutors | Speak, Praktika, Talkpal, Langua, Univerbal | Practice open conversation, often with a curriculum and corrections | $9.99/month (Praktika) to $19.99/month (Talkpal, Langua, Univerbal) ([comparison](https://www.japanesefromjapan.com/resources/best-ai-apps-to-practise-speaking-japanese)) |
| AI travel packs | [Travelwolf](https://www.travelwolf.co/) | Packs by destination, timeline and travel style; 13+ exercise types and XP; web, iOS and Android; claims 10K+ learners | Free to start; paid tier not found |
| Situation rehearsal | [Loquala](https://loquala.com/), [Hyperpolyglot](https://hyperpolyglot.app/) | Loquala: search any situation, practise the lines, save words, then try the conversation with an AI partner (Spanish, English, French, Portuguese). Hyperpolyglot: "Say what matters to you", phrases in 55 languages. Seen in search results on 2026-11-21 only | Not checked |
| Phrase-first practice | [Phraseling](https://phraseling.com/) | In beta (site read 2026-11-21): 20 starter phrases per language, then a personal phrasebook around work, relationships and interests; shadowing with natural-voice audio, recall and spaced repetition; optional AI to draft cards; guest use with data on the device; nine languages including Mandarin and Japanese | Not checked |
| Curated travel phrases | [Lokee](https://www.lokeeapp.com/), Phrase Path, Pocket Phrasebook, Journo | Fixed phrases by category, offline, tap to hear | Lokee: $5.99 for 7 days, $14.99 for 30 days, $33.99 lifetime (iOS) |
| Partner and family language apps | [Coupling](https://learncoupling.com/), MindDory, Verbamor, LinguaPair, Fluent Duo, Glottie, Leyo; Whisperr as a live translator for in-laws | Coupling: the partner fills topic packs with their own translations and audio, with spaced repetition and a shared garden game | Not checked |
| Native-verified safety cards | [Equal Eats](https://equaleats.com/products/digital-sesame-allergy-translation-card) | Professionally translated allergy and diet cards in 58 languages | $9.99 PDF, about $27 plastic card; claims 50,000 customers |
| Media immersion | Language Reactor, Migaku | Learn from subtitled video | Not checked |

Travelwolf is the closest competitor. Only Coupling's page among the partner-and-family apps was read. A hands-on comparison with Travelwolf is open in the [plan](todo/busy-beetle/business-model.md#step-1-target-user-and-competitive-position).

## Contexts that need care

Some encounters need handling of their own: safety-critical ones such as allergies and medical needs, vulgar language, and sensitive topics. Phrasebooks are model-generated, not native-verified, and there is no accepted linguistic baseline ([creation quality strategy](brief.md#creation-quality-strategy)); people who need safety-critical text tend to want native-verified content and already pay for it. Today neither `/context` nor the clients distinguish these situations. A minimal safety-critical treatment is [launch work](todo/antsy-aphid/sensitive-contexts.md); full classification of seeds is in the [backlog](todo/backlog/context-classification.md).

## Not targeted

- **Travelers who want translation in the moment.** Free translators serve them.
- **Learners who curate and edit their own decks**, such as the Anki community. Their sharing, authoring and review practices may still inform the product ([future work](todo/backlog/anki-community.md)).
