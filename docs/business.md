---
kind: brief
status: current
summary: "HatchPhrase's target user, market position, competitors, contexts that need care, client roles, business model, pricing and cost to serve; reach and growth join as they are settled."
sources: [scripts/cost-report.mjs, api/src/pricing.js]
verified: 2026-12-08
---

# Business model and positioning

Who HatchPhrase is for, how it stands against other products, which clients it ships and how it makes money. What the product does is in the [brief](brief.md). Reach and growth are still being settled in the [business model and positioning plan](todo/busy-beetle/business-model.md#plan); each joins this page when it is decided. The reasoning behind the target user and the business model is in their decision records ([target user](decisions/2026-11-19-target-user.md), [business model](decisions/2026-12-06-business-model.md)).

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
| AI travel packs | [Travelwolf](https://www.travelwolf.co/) | Packs by destination, timeline and travel style; 13+ exercise types and XP; web, iOS and Android; claims 10K+ learners | Free; the App Store lists no in-app purchases (2026-12-06) |
| Situation rehearsal | [Loquala](https://loquala.com/), [Hyperpolyglot](https://hyperpolyglot.app/) | Loquala: search any situation, practise the lines, save words, then try the conversation with an AI partner (Spanish, English, French, Portuguese). Hyperpolyglot: "Say what matters to you", phrases in 55 languages. Seen in search results on 2026-11-21 only | Loquala: free 10 minutes a week, then $9.99 a month or $99.99 a year (2026-12-06); Hyperpolyglot not checked |
| Phrase-first practice | [Phraseling](https://phraseling.com/) | In beta (site read 2026-11-21): 20 starter phrases per language, then a personal phrasebook around work, relationships and interests; shadowing with natural-voice audio, recall and spaced repetition; optional AI to draft cards; guest use with data on the device; nine languages including Mandarin and Japanese | Not checked |
| Curated travel phrases | [Lokee](https://www.lokeeapp.com/), Phrase Path, Pocket Phrasebook, Journo | Fixed phrases by category, offline, tap to hear | Lokee: $5.99 for 7 days, $14.99 for 30 days, $33.99 lifetime (iOS) |
| Partner and family language apps | [Coupling](https://learncoupling.com/), MindDory, Verbamor, LinguaPair, Fluent Duo, Glottie, Leyo; Whisperr as a live translator for in-laws | Coupling: the partner fills topic packs with their own translations and audio, with spaced repetition and a shared garden game | Not checked |
| Native-verified safety cards | [Equal Eats](https://equaleats.com/products/digital-sesame-allergy-translation-card) | Professionally translated allergy and diet cards in 58 languages | $9.99 PDF, about $27 plastic card; claims 50,000 customers |
| Media immersion | Language Reactor, Migaku | Learn from subtitled video | Not checked |

App Store prices of comparable apps, read on 2026-12-06, are in the [pricing research](decisions/2026-12-06-business-model.md#pricing-research-2026-12-06). Travelwolf is the closest competitor. Only Coupling's page among the partner-and-family apps was read. A hands-on comparison with Travelwolf is open in the [plan](todo/busy-beetle/business-model.md#step-1-target-user-and-competitive-position).

## Contexts that need care

Some encounters need handling of their own: safety-critical ones such as allergies and medical needs, vulgar language, and sensitive topics. Phrasebooks are model-generated, not native-verified, and there is no accepted linguistic baseline ([creation quality strategy](brief.md#creation-quality-strategy)); people who need safety-critical text tend to want native-verified content and already pay for it. Today neither `/context` nor the clients distinguish these situations. A minimal safety-critical treatment is [launch work](todo/antsy-aphid/sensitive-contexts.md); full classification of seeds is in the [backlog](todo/backlog/context-classification.md).

## Not targeted

- **Travelers who want translation in the moment.** Free translators serve them.
- **Learners who curate and edit their own decks**, such as the Anki community. Their sharing, authoring and review practices may still inform the product ([future work](todo/backlog/anki-community.md)).

## Client roles

Settled on 2026-12-06 ([decision record](decisions/2026-12-06-business-model.md)).

- **Native apps first.** HatchPhrase is expected to be discovered through the app stores, so the native apps get the product focus and take payment. The iOS app comes first; it is not yet released ([iOS port](todo/busy-beetle/ios-port.md)).
- **Web:** the reference implementation and the fastest test bench. It gets no web-only product work, such as an install flow, web payments or a web trial, until its value is clear.
- **Parity:** the iOS app keeps the web's content and library features. The [business model](#business-model) features (previews, trial, archive view, subscriptions and limits) are native-only until web and Android are decided.
- **No login.** The platform account carries identity: StoreKit 2 restores purchases on the learner's devices through their Apple ID, and Play Billing does the same through a Google account. The library stays on the device, where native storage is not evicted the way Safari's is and the device backup covers it. Visible accounts and cloud sync stay [non-goals](brief.md#non-goals-and-deferred-work).
- **Android:** open: a Trusted Web Activity (the web app in a Play listing) or a later native app ([plan](todo/busy-beetle/business-model.md#step-2-web-app-ios-app-and-android)).

## Business model

Decided on 2026-12-06 and not yet built ([build work](todo/busy-beetle/business-model-build.md)). The reasoning, the alternatives and the pricing research are in the [decision record](decisions/2026-12-06-business-model.md).

### Principle

- **The generated phrasebook is the immediate value; the experience of using it is the ongoing value.** A learner who stops paying keeps the immediate value and loses the ongoing value. Each feature is placed by one test: is it output or experience?
- **A subscription sells the experience** (cards, stars, breakdowns, review, audio, topics and groupings) and its continued improvement, plus generation. This matches Apple's rule that auto-renewing subscriptions give ongoing value (guideline 3.1.2(a)).
- **Wording:** the app prepares a phrasebook for the learner's situation; the learner does not "create" it. The paywall states the split plainly, for example "Your phrasebooks stay yours. Audio, stars, review and breakdowns come with a subscription."

### Learner states

| State | Content | Experience |
|---|---|---|
| Preview, during the trial | Truncated | Full: cards, stars, breakdowns, review, audio |
| Preview, trial over, never paid | Truncated | Archive view |
| Subscribed | Full | Full |
| Lapsed | Full for phrasebooks made or unlocked while subscribed | Archive view |
| Essentials phrasebook | Full | The learner's current state |

### Preview and trial

- **Preview:** the full personalized creation flow, limited to 3 phrasebooks, because a learner may need two attempts to find a phrasing that works. A preview demonstrates the personalization; it is not meant to prepare the learner for the encounter. The store listing, the locked cards and a counter ("2 of 3 previews left") all say "preview".
- **Truncation:** every topic and group title shows. Each group shows its first 3 cards, with no special selection, because learners scan a phrasebook by its English groups first. In Likely exchanges and the example conversation, the first group shows its first 3 cards and every other group is collapsed and cannot be opened.
- **Unlock:** every preview is generated in full and stored on the device, so paying unlocks it at once, with no new generation.
- **Trial:** one week from the first generation. It is the app's own preview, not Apple's free-trial offer, which would give full content.

### Archive view

- A plain nested list: topics, then groups, then words and phrases, with no cards. Exchanges and the example conversation use the same list as Words.
- No audio, no breakdowns, and no adding or removing stars. A starred item shows a ★. Words and Chunks starred from breakdowns go into a "Breakdown" topic at the end of the phrasebook.
- Pronunciation is a separate line, not ruby, so Japanese and Chinese stay readable.
- The layout adds friction to copying but does not prevent it; no engineering goes into copy protection. Text selection and system speech (VoiceOver, Speak Screen) stay available for accessibility.
- **Always kept:** phrasebook content and stars. Breakdown analysis is not kept after a lapse.

### Essentials phrasebooks

Free, cached, generic phrasebooks of essential travel phrases, one per language and ability, made once by the owner. One is offered after the learner's first phrasebook in that language, when the language and ability are known, and adding it takes one tap with no creation flow. Its content is never truncated; its experience follows the learner's state. Spanish variants are a separate question ([backlog](todo/backlog/spanish-variants.md)).

### Subscriptions and prices

- **Structure:** one auto-renewing App Store subscription group with week, month and year durations and the same features. Other structures (a pass, lifetime, regional prices, a higher tier) come later, on evidence.
- **First-release prices:** $4.99 a week, $9.99 a month, $29.99 a year. The week serves travel: a trip-prep learner can buy one week, prepare, and keep the content in the archive view. The month adds audio and review through the trip. The year serves ongoing learners, the educational use intended for the mid to long term.
- **Prices follow what the app does now, not the roadmap.** A later rise applies only to new subscribers: App Store Connect can keep existing subscribers at their price. The Education yearly median, $44.99, is where the yearly price can go as educational features land.
- **Renewal transparency:** the paywall states each renewal period and price. The app schedules a local notification about a day before each renewal, from the renewal date StoreKit 2 gives it, with a button to Apple's manage-subscription sheet. When notifications are off, an in-app banner shows near the renewal date.
- **App Store categories:** Education first, Travel second. HatchPhrase is positioned as an educational tool, with travel as a valid shorter use.
- **Payment fees:** 15% through the stores: the App Store Small Business Program rate, and Google's service fee plus billing fee for subscriptions.

### Limits and abuse

- **Policy:** prevent basic abuse; sophisticated abuse is not planned for at the first launch. The client enforces the fair-use limits; the server detects abuse and keeps a hard limit, but does not check subscriptions.
- **Fair-use limits,** stated on the paywall: 7 phrasebooks and 100 new breakdowns in any rolling 7 days. The breakdown limit is one pool, not a limit per phrasebook, so an ongoing learner can spend it on one phrasebook. Reopening a cached breakdown does not count; Regenerate does.
- **Server limit:** the per-caller daily allowance in [API protection](api-design.md#api-protection) is one pool of weight units shared by every route, each request weighted by its route. It is to rise from 300 to 1000 with Busy Beetle, from about 3 to about 12 six-topic phrasebooks a day ([todo](todo/busy-beetle/caller-daily-allowance.md)). The shared spend ceilings are to be sized for paying users ([todo](todo/busy-beetle/global-spend-ceilings.md)).
- **Previews:** the count lives on the device. A reinstall resets it, but it also deletes the library, and preview content stays hidden until payment, so there is little reason to farm previews.
- **Refunds:** an Apple refund revokes the transaction, and the app treats the refunded period as never paid: content made in it goes back to preview, unlike a lapse.
- **No content export or import:** the web app's JSON export and import are to be removed ([todo](todo/busy-beetle/remove-json-export-import.md)); the iOS app has none.

### To measure

- How often learners make a second or third phrasebook on the same situation, and why: it shows creation quality, not only trial behavior.
- The plan mix: a mostly weekly mix makes HatchPhrase a travel product in practice.
- Paywall conversion, including before and after a price change.

### Cost to serve

`node scripts/cost-report.mjs [--since 30d]` recomputes everything in this section from production `usage` logs: cost per call by route, `/phrasebook` cost by language, and the per-user model. The defaults of its assumption flags are the owner's estimates below. Costs are provider-reported charges or `api/src/pricing.js` estimates, not invoices.

Owner usage assumptions (2026-11-13): 80% of users are trip-prep (one active month), 20% are ongoing learners (active every month); 5 phrasebooks per active month; 10 phrase breakdowns per phrasebook; 40% of phrasebooks in Japanese or Chinese; 20% of started creations abandoned. Abandoned creations are charged in full, the conservative case: `/phrasebook` starts speculatively before the learner chooses topics ([guided creation](design.md#guided-creation)).

Measured 2026-11-13 from 3 production phrasebooks (2 Spanish, 1 Japanese, 6 topics each), 2 `/context`, 2 titles, 1 image and 1 breakdown; a small sample.

| Unit | Cost |
|---|---|
| `/context` | $0.0018 |
| `/phrasebook-title` | $0.0001 |
| `/phrasebook-image` (flat per image) | $0.015 |
| `/phrasebook`, Spanish, 6 topics | $0.019 ($0.0032 per topic) |
| `/phrasebook`, Japanese, 6 topics | $0.042 ($0.0070 per topic) |
| `/phrase-breakdown` | $0.0042 |
| One creation, language mix | $0.045 |
| Per saved phrasebook, abandoned creations included | $0.057 |
| **One phrasebook with 10 breakdowns** | **$0.098** |
| **Active user-month (5 phrasebooks)** | **$0.49** |
| Per acquired user, first year | $1.57 |

- Breakdowns are about 40% of a phrasebook's all-in cost and grow with use after creation; the Flux cover image was 25–40% of creation cost.
- The image row, and every total derived from it, measures the Flux watercolor cover. Its replacement, a Gemini stamp sheet ([phrasebook artwork](todo/backlog/phrasebook-artwork.md)), cost $0.0337 per sheet in the 2026-12-08 [stamp-sheet runs](evals/results/2026-12-08-stamp-sheet-models.md): about $0.019 more per creation, so the image becomes roughly 40–55% of creation cost and the totals above understate cost until they are re-measured.
- Hosting is not in the logs and is not measured. Estimated from Cloud Run list prices, a creation's 20–30 s of request time costs under $0.001, below 1% of model cost.
- A user creating 30 phrasebooks a month costs about $3. The [limits](#limits-and-abuse) bound what one subscriber can cost; until they are built, only [API protection](api-design.md#api-protection) limits usage.
- Model prices can change; `api/src/pricing.js` notes promotional Gemini rates that end 2026-12-31 (not on the default path).

### Margins

At the first-release prices, after the 15% store fee. "Typical" is the owner's 5 phrasebooks per active month with 10 breakdowns each ($0.098 per phrasebook). "At the cap" is the fair-use maximum: 7 phrasebooks at $0.057 and 100 breakdowns at $0.0042 every 7 days.

| Plan | Price | Fee | Net | Model cost, typical | Model cost, at the cap | Margin at the cap |
|---|---|---|---|---|---|---|
| Week | $4.99 | $0.75 | $4.24 | $0.49 | $0.82 | $3.42 |
| Month | $9.99 | $1.50 | $8.49 | $0.49 | $3.51 (30 phrasebooks, about 430 breakdowns) | $4.98 |
| Year | $29.99 | $4.50 | $25.49 | $0.49 (trip user) to $5.88 (ongoing) | $42.59 (364 phrasebooks, 5,200 breakdowns) | −$17.10 |

- Only the yearly plan can lose money, and only for a learner at both caps all year. It would break even at the caps at about $50 a year. Prices follow the average subscriber; the caps bound the worst case at about $17 a year.
- The free preview costs about $0.17 for 3 phrasebooks, plus breakdowns of the visible cards. Essentials cost about $0.85 each once, breakdowns included: 5 languages × 3 abilities is about $13.
- Payment fees exceed a month of typical model cost, so margin depends on price and conversion more than on serving cost.
