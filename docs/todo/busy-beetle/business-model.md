---
kind: record
status: current
summary: "Settle the business model and market positioning in ordered discussion steps: target user and competitive position, web and iOS, reach and beta recruitment, growth, then pricing against the measured cost to serve."
sources: [scripts/cost-report.mjs, api/src/pricing.js]
verified: 2026-12-06
---

# Business model and market positioning

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** decide who HatchPhrase is for and how it stands against competitors, what the web app and the iOS app are each for, how it reaches users and early beta testers, how fast it grows, and how it makes money: free with limits, one-time purchase, subscription or per-phrasebook credits, checked against the [product principles](../../brief.md#product-principles) (no pressure, no bookkeeping) and the measured [cost to serve](#cost-to-serve). The work runs as the ordered [discussion steps](#plan) below, each researched by an agent and settled with the owner. Settled answers go to [business model and positioning](../../business.md), created at the end of step 1 and extended by each later step.
- **Why:** owner request, 2026-11-12: every phrasebook makes several paid model calls plus an image call, and the free-usage limits in [API protection](../antsy-aphid/api-protection.md) depend on what the model allows anonymous users to do. On 2026-11-19 the owner widened the scope to positioning, the role of each client, reach and growth, asked for these to be prioritized into step-by-step discussions and research done together, and asked for the settled answers to get their own wiki page. The [launch plan](../antsy-aphid/launch-plan.md) owns which clients ship at launch and to which first users; it takes those answers from steps 2 to 4 of this plan.
- **Done when:** every step below is settled; the new page states the target user, positioning, client roles, reach, growth policy and business model as current facts; the [brief](../../brief.md#user-and-problem) agrees with it; the positioning and the chosen business model are logged in [decisions](../../decisions.md); and this record is retired.

## Plan

Each step is one discussion session. Before it, an agent prepares a short research brief covering the step's **Research** list and the inputs from earlier steps. In the session we work through the **Questions**. The step ends when its **Output** is written: settled answers move to the new page and a decision row where noted, and the step's questions leave this record.

Order follows dependency. Step 1 constrains everything else. Step 2 changes the most launch work (the iOS rows of [Client › iOS](../busy-beetle.md#ios)) and the payment fee mix used in [options under comparison](#options-under-comparison). Steps 2 and 3 both depend only on step 1 and can run in either order. Step 4 needs step 3's channels, and step 5 needs all four.

| Step | Topic | Depends on | Ledger row |
|---|---|---|---|
| 1 | Target user and competitive position | — | Define the target user and the market position |
| 2 | Web app, iOS app and Android | 1 | Decide the relationship between the web app and the iOS app |
| 3 | Reach and beta recruitment | 1 | Choose channels to reach target users |
| 4 | Growth strategy | 3 | Set the growth strategy |
| 5 | Business model and pricing | 1–4 | Compare business models, and the four pricing and cost rows |
| 6 | Publish and retire | 5 | Write the wiki page; log the chosen business model |

### Step 1: Target user and competitive position

Settled 2026-11-19: the target user, position, competitors and contexts that need care are on [business model and positioning](../../business.md), with the reasoning in the [decision record](../../decisions/2026-11-19-target-user.md). The brief's [user and problem](../../brief.md#user-and-problem) follows it.

- **Remaining:** a hands-on comparison with Travelwolf, the closest competitor, on the same situations, focused on design and user experience. Its site offers a guest start without a credit card. Findings go to the page's position section.

### Step 2: Web app, iOS app and Android

Both clients are in development because web is faster to build; the iOS app cannot generate until the [port](ios-port.md) lands. Web storage can be evicted ([library durability](../antsy-aphid/library-durability.md)), and the fee table assumes 70% of purchases through iOS in-app purchase.

- **Questions:** Which client is primary for the step 1 user, and does the other exist at launch, later or never? Options include web only, web first then iOS, iOS first with web as a trial or companion, and a native wrapper around the web app. What does App Store presence add (discovery, trust, ratings, in-app purchase) and what does it cost (review, fees, a second codebase for one person)? Is there a market for a PWA among these users, or do they expect a store app? Does Android matter?
- **Research:** what an installed and an uninstalled web app can do on current iOS Safari (install prompts, storage eviction, Web Speech audio, push, microphone); App Review rules for web-based apps and current rules for linking to outside payment, by region; how comparable language apps split web and native.
- **Output:** the page's client roles section; an answer the [launch plan](../antsy-aphid/launch-plan.md) uses for which clients ship; the platform fee mix updated in [options under comparison](#options-under-comparison); any iOS rows that no longer gate the launch moved to the backlog with the owner's approval.

#### Owner input (2026-11-20)

- **Devices:** a surprising number of the first ten users are on Android and would likely prefer an Android app to an iOS app; the owner is open to Android.
- **What the web app is for:** besides fast development, letting people understand and try the app before committing to pay. The owner doubts that even 5% of users would not be mobile-first, and expects the low adoption and high bar of PWA installs to mean the web would hardly be used.
- **Pricing belief (input to step 5):** language apps have a well-established pricing structure, but the owner believes people are tired of subscriptions, in-app purchases and hidden fees, and is willing to leave short-term money on the table to charge customers only for the value they get.

#### Research brief (2026-11-20)

Read from platform documentation, legal commentary and vendor guides on 2026-11-20; none of it has been tried with this app.

- **"Web" is the phone browser, not the desktop.** The web app is already mobile-first and desktop audio is unsupported ([brief](../../brief.md#platform-and-architecture)). A link opens it in the phone's browser with nothing to install, which is the try-before-paying surface; installing is a separate, later step.
- **iOS web apps:** since iOS 26, every site added to the Home Screen opens as a web app by default, with no manifest or service worker required, but adding still goes through the Share sheet with no install prompt ([WebKit, Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/#every-site-can-be-a-web-app-on-ios-and-ipados)). A Home Screen web app is exempt from the 7-day storage cap but keeps storage separate from Safari: only cookies are copied when it is added, so IndexedDB, where the library lives, does not carry over ([WebKit tracking prevention](https://webkit.org/tracking-prevention/), [WebKit bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849), [summary](https://openpwa.net/reference/storage/home-screen-storage-isolation/)). A learner who tries HatchPhrase in Safari and then adds it to the Home Screen starts with an empty library.
- **Android web apps:** Chrome offers its own install prompt, so the bar is lower than on iOS (not yet checked with this app). The same web app can be listed on Google Play as a Trusted Web Activity, a thin Android shell around the site, with no second codebase ([Chrome for Developers](https://developer.chrome.com/docs/android/trusted-web-activity/play-billing)). Whether a Trusted Web Activity shares the library with the learner's Chrome tab is to be checked on a device.
- **Google Play listing:** a personal developer account created after 2023-11-13 must run a closed test with at least 12 testers opted in for 14 consecutive days before production access ([Play Console Help](https://support.google.com/googleplay/android-developer/answer/14151465)); the owner's first ten plus two would meet it. Digital goods sold inside a Play app use Play Billing, or, in the US, UK and EEA, alternative billing or a link to the developer's own checkout. From 2026-06-30 in those regions Google charges a service fee on all three, starting at 10% on the first $1M of annual earnings and on all auto-renewing subscriptions, plus a 5% billing fee only when Play Billing is used ([Android Developers Blog](https://android-developers.googleblog.com/2026/06/play-expanded-billing.html)).
- **App Store:** a native app that unlocks digital content must offer in-app purchase (guideline 3.1.1). In the US it may also link to web checkout, currently without commission; the Supreme Court took the case in June 2026 and a decision is expected in 2027, and a reasonable commission may return ([FKKS, 2026-08-03](https://technologylaw.fkks.com/post/102mp7y/update-your-app-external-purchase-developments-for-apple-google)). Apps that wrap a website are the most common target of rejection under guideline 4.2, minimum functionality (vendor guides; not checked against Apple's text).
- **Web checkout** has no store fee; Stripe charges 2.9% + $0.30, so small one-off purchases lose a larger share to the fixed fee ([options under comparison](#options-under-comparison)).
- **Current iOS commitment:** on 2026-11-20 [Client › iOS](../busy-beetle.md#ios) had 11 open rows: 8 for the native port and 3 for App Attest and protection build inputs (a display-name rename row was added on 2026-11-27). The 2026-11-04 [protection decision](../../decisions/2026-11-04-api-protection.md#decision) ties the launch to a coordinated web and native release; the owner kept that policy on 2026-11-27, when production admission was paused again until both clients pass together ([launch plan](../antsy-aphid/launch-plan.md)).

#### Owner input, second round (2026-11-20)

- **Devices:** of the five people the owner knows would use HatchPhrase, three are on Android; the extended network may add one more Android user.
- **Revenue:** iOS users tend to have higher net worth, and the owner understands that most app revenue comes from the App Store. Checked: the App Store took $117.6B of 2025 consumer spending against $49.2B for Google Play, about 70%, while Android is about 69% of mobile use worldwide; iOS is about 58% of mobile use in the US and Japan ([Business of Apps via Quash](https://quashbugs.com/blog/ios-vs-android-market-share-statistics), StatCounter June 2026).
- **Cross-platform frameworks:** React Native could give parity across iOS, Android and web. Against it: the owner avoids unnecessary third-party dependencies and their unused features, and the web app's pane and gesture management did not suit React. For the mid to long term the owner prefers native development, because experiences close to the native OS feel better, more thoughtful and more trustworthy.
- **iOS:** the owner will not remove the native iOS app yet. First step: reinstall Xcode and compare the iOS experience with the web, which is the existing [drift inventory](ios-port.md) row. Previously the two diverged widely and the iOS app needed a lot of manual oversight; if that is still so, the iOS approach needs rethinking. Installing a web app on iOS takes several unfamiliar steps in Safari, and the uninstalled web experience is not ideal, so a web-only iOS answer worries the owner.
- **Android:** open to either a Play listing or a Chrome install. The owner had read that Play changed to make sharing vibe-coded apps easier. Checked: since 2026-10-13, apps built in Google AI Studio can be launched privately on the creator's own device through Play, US and 18+ only, with sharing to trusted friends announced for later ([TechCrunch](https://techcrunch.com/2026/10/13/google-play-now-supports-private-vibe-coded-apps-built-just-for-you/)). It does not cover distributing HatchPhrase; the 12-tester closed test still applies.
- **Trial:** undecided between an easy web experience with a banner warning that data is temporary and a required app install. Accounts are avoided and all data stays local, which is simpler technically and smoother for the learner.

#### Analysis, second round (2026-11-20)

- **React Native** would replace the web app rather than sit beside it: the web app is plain TypeScript with three runtime dependencies (`web/app/package.json`: the shared card schema, Dexie and Firebase) and its own pane and gesture code. It runs against both stated preferences (few dependencies, native feel) and the drift problem it would solve exists only while two clients are maintained.
- **Long-term native on three platforms** means three codebases for one person. The parity tools already in the repository are the shared card schema and versioned conformance fixtures ([beta delivery plan](../../proposals/beta-delivery-plan.md#native-ios-a-contract-and-storage-migration-before-polish)); the web app as reference implementation with native clients following it is the sequencing that matches them.
- **Android needs no new codebase for the beta:** a Trusted Web Activity or a Chrome install serves the three or four Android users, and a native Android app can follow on evidence. The App Store's revenue share argues for native iOS eventually, not for blocking the Android beta on it.
- **The free trial is the creation flow:** every client that ships needs it, because the [draft model](#draft-decision-2026-12-06) gives free users personalized previews, not browsing alone. The 2026-11-20 plan of cached preset seeds as the free experience was dropped on 2026-12-06.

#### Owner direction (2026-12-06)

- **Native apps first.** HatchPhrase will be discovered through the app stores, so the native experience gets the product focus. The web app gets no web-only product work (install flow, web payments, web trial) until its value is clear. It stays the reference implementation and the fastest test bench.
- **No login.** The platform account carries identity: StoreKit 2 restores a purchase on the learner's devices through their Apple ID, and Play Billing does the same through the Google account. The library stays on the device. A native app's storage is not evicted the way Safari's is, and the device backup covers it.
- **Still open:** Android as a Trusted Web Activity (the web app in a Play listing) or a later native app. Three of the first five users are on Android.

### Step 3: Reach and beta recruitment

The unapproved [beta delivery plan](../../proposals/beta-delivery-plan.md#user-testing-start-early-separate-research-from-beta) proposes 3–5 supervised research participants per round, then 10–20 invited beta users in batches.

- **Owner input (2026-11-19):** the owner knows five people who would use HatchPhrase and expects to find about five more in the extended network, which covers a first ten without public channels. The owner first imagined Reddit; r/languagelearning allows self-promotion only in a monthly Share Your Resources thread, on the 4th, and by permission otherwise ([rules for promotion](https://www.reddit.com/r/languagelearning/wiki/rules_for_promotion)), and r/LearnJapanese only in a weekly Self-Promo Wednesdays thread. Both reach learners rather than people preparing for an encounter.
- **Questions:** Where does the step 1 user already gather? Which channels can one person sustain week after week? Who are the first research participants and beta testers, and which of the ten fit them? How do testers give feedback (in-app link, short interview, message group), and what do they get in return?
- **Research:** a channel list per segment (online communities, language exchanges, expat and travel groups, language teachers and tutors as partners, App Store and web search terms) with the effort and cost of each; how comparable indie apps recruited their first users.
- **Output:** the page's reach section; the first-user answer for the [launch plan](../antsy-aphid/launch-plan.md).

### Step 4: Growth strategy

The owner runs and supports the product alone and wants a manageable growth rate while bugs are fixed. Admission control already caps daily and monthly model spend and per-caller allowance ([API protection](../../api-design.md#api-protection)); an invitation link alone does not restrict access ([beta delivery plan](../../proposals/beta-delivery-plan.md#invited-beta-week-6-or-later)).

- **Questions:** What gates access: server-enforced invite codes, a waitlist, a TestFlight group, one language or market first, the spend ceilings themselves? What signals say it is safe to widen: failure rate, support load, cost per user, return use? How many hours a week go to support and triage? What pauses growth?
- **Research:** enrollment mechanisms that fit anonymous Firebase identity without visible accounts; how small teams staged access and what signals they used.
- **Output:** the page's growth section; new milestone rows for any enrollment mechanism it requires.

### Step 5: Business model and pricing

Uses the step 1 audience's willingness to pay, the step 2 fee mix and the step 4 gating. The beta delivery plan keeps payments out of the invited beta.

- **Questions:** Does Antsy Aphid charge at all, or launch free to a gated group with pricing later? Which model wins against the principles and the margins below? Does the cost model's split of 80% trip-prep users and 20% ongoing learners hold for the step 1 user, whose encounters may recur (visits, classes)? The owner's questions of 2026-11-13: what the annual plan and the trip pass cost, and whether a trip pass is a fixed 30 days or a set number of phrasebooks; how many demo phrasebooks ship (one per language, or several situations per language); whether paid plans need their own fair-use cap or the anonymous limits from [API protection](../antsy-aphid/api-protection.md) suffice; whether to generate more production phrasebooks (Chinese, Czech, Ukrainian, more Japanese; about $0.03–0.06 each) to firm up per-language cost, since the measured sample has none in Chinese, Czech or Ukrainian.
- **Owner inputs (2026-11-20):** cache `/context` and `/phrasebook` responses, filled as requests arrive rather than pre-generated. The brief's "no server-held phrasebook" rule is about the learner's library, a phrasebook stored and associated with a learner; caching anonymous API responses to cut cost is a separate matter. The 2026-11-20 free experience built on cached seeds, and the wish to avoid subscriptions, were replaced on 2026-12-06 by the [draft decision](#draft-decision-2026-12-06).
- **Cache facts (verified in code, 2026-11-20):** the web client requests `/phrasebook` speculatively with every checklist label, ticked or not (`ensurePhrasebookRequest` in `web/app/src/components/creation-panel.ts`), and keeps only the ticked topics when it saves (`selectedIndexes` passed to `persistPhrasebook`). The API generates one topic per checklist entry with the other entries as `otherTopics` (`generationTasks` in `api/src/phrasebook/index.js`). Ticking topics therefore never changes a request: given a cached `/context` reply, the `/phrasebook` key is seed, language, ability and answers. Questions have 2–5 fixed options each ([POST /context](../../api/context.md)), so one preset seed has at most 3 abilities × 5⁵ answer combinations per language; filling on request pays only for combinations learners choose. The web flow ends every question with a free-text Other ([guided creation](../../design.md#guided-creation)), Related: the backlog's [preset packs](../backlog/preset-packs.md) and the [essentials phrasebooks](#draft-decision-2026-12-06).
- **Open: caching learner-written seeds (paid tier).** The owner's idea: embed learner-entered content and count a cache hit within a similarity threshold. To settle: what counts as close enough when small differences change the content (a peanut versus a tree-nut allergy, see [contexts that need care](../../business.md#contexts-that-need-care)); whether answers, including free-text Other, join the comparison; whether a hit should also require the same `/context` reply, since the answers are keyed to its questions; and that storing learner text and embeddings server-side must be covered by the [privacy policy](../antsy-aphid/privacy.md).
- **Research:** pricing and free tiers of the competitors on [business model and positioning](../../business.md#competitors) (Lokee already sells trip passes: $5.99 for 7 days, $14.99 for 30 days); a re-run of `node scripts/cost-report.mjs` on current production usage.
- **Output:** the page's business model section, with the cost to serve moved there from this record; a decision row for the chosen model.

#### Draft decision (2026-12-06)

Drafted from the owner's discussion on 2026-12-06; not yet adopted. The owner changed position on subscriptions after the work put into prompt refinement and into how learners engage with content over time.

- **Principle:** the generated phrasebook is the immediate value; the experience of using it is the ongoing value. A learner who stops paying keeps the immediate value and loses the ongoing value. Every feature is placed by one test: is it output or experience?
- **What a subscription sells:** the way of engaging with the content (cards, stars, breakdowns, review, audio, topics and groupings) and its continued improvement, plus generation. That matches Apple's rule that auto-renewing subscriptions give ongoing value (guideline 3.1.2(a)).
- **Wording:** the app prepares a phrasebook for the learner's situation; the learner does not "create" it. The paywall states the split plainly, for example "Your phrasebooks stay yours. Audio, stars, review and breakdowns come with a subscription."

**States**

| State | Content | Experience |
|---|---|---|
| Preview, during the trial | Truncated: every topic and group title, the first 3 cards of each group | Full: cards, stars, breakdowns, review, audio |
| Preview, trial over, never paid | Truncated | Archive view |
| Subscribed | Full | Full |
| Lapsed | Full for phrasebooks made or unlocked while subscribed | Archive view |
| Essentials phrasebook | Full | The learner's current state |

- **Preview:** the full personalized creation flow, limited to 3 phrasebooks, because a learner may need two attempts to find a phrasing that works. A preview is a demo of the personalization, not preparation for the encounter, and the store listing, the locked cards and a counter ("2 of 3 previews left") all say "preview". Each group shows its first 3 cards; they need no special selection, because learners scan a phrasebook by its English groups first. In Likely exchanges and the example conversation, the first group shows its first 3 cards, and every other group is collapsed and cannot be opened.
- **Unlock:** every preview is generated in full and stored on the device, so paying unlocks it at once, with no new generation.
- **Trial:** one week from the first generation, as the app's own preview, not Apple's free-trial offer, which would give full content. Trials of 5 to 9 days are the most common length in Education apps ([pricing research](#pricing-research-2026-12-06)).
- **Archive view:** a plain nested list, topics then groups then words and phrases, with no cards. No audio, no breakdowns, no adding or removing stars. A starred item shows a ★. Pronunciation is a separate line, not ruby, so Japanese and Chinese stay readable. Exchanges and the example conversation follow the same nested list as Words. Words and Chunks starred from breakdowns go into a "Breakdown" topic at the end of the phrasebook. The layout adds friction to export but does not prevent it, since screenshots and an LLM can copy it, so no engineering goes into copy protection. Text selection and system speech (VoiceOver, Speak Screen) stay available for accessibility.
- **Content and stars are always kept.** Breakdown analysis is not kept after a lapse.
- **Audio is a paid feature.** It is on-device speech today; server-generated audio, for regional variants, is a future idea.
- **Essentials phrasebooks:** free, cached generic phrasebooks of essential travel phrases per language and ability, made once by the owner. One is offered after the learner's first phrasebook in that language, because the language and ability are then known and adding it takes one tap with no creation flow. Spanish variants are related ([backlog](../backlog/spanish-variants.md)).
- **Subscriptions:** one auto-renewing subscription group with week, month and year durations and the same features, at $4.99 a week, $9.99 a month and $29.99 a year for the first release (owner decision, 2026-12-06). The week serves travel: a trip-prep learner can buy one week, prepare, and keep the content in the archive view. The month adds audio and review through the trip. The year serves ongoing learners, the educational use the owner intends for the mid to long term. Start strict with one structure, and add others later (a pass, lifetime, regional prices, a higher tier for future features such as reading and listening stories) on evidence.
- **Prices follow what the app does now, not the roadmap.** A later rise applies to new subscribers only: App Store Connect can keep existing subscribers at their price, so early users keep theirs. The Education yearly median, $44.99, is where the yearly price can go as educational features land ([pricing research](#pricing-research-2026-12-06)).
- **Renewal transparency:** the paywall states the renewal period and price. The app schedules a local notification about a day before each renewal, using the renewal date that StoreKit 2 gives it, with a button to Apple's manage-subscription sheet; when notifications are off, an in-app banner shows near the renewal date. With these reminders the owner accepts a weekly auto-renewing subscription.
- **Fair-use cap:** 7 phrasebook generations in any rolling 7 days, stated on the paywall. A rolling window also bounds bursts: no more than 7 in one day. See [options under comparison](#options-under-comparison) for what it means for the yearly price.
- **Server limits:** the preview count lives on the device. A reinstall resets it, but a reinstall also deletes the library, and preview content stays hidden until payment, so there is little reason to farm previews. The per-caller daily allowance in [API protection](../../api-design.md#api-protection) stays the server's limit against abuse.
- **App Store categories:** Education as the primary category, Travel as the secondary. The owner positions HatchPhrase as an educational tool for the mid to long term, with travel as a valid shorter use.
- **No content export or import:** the web app's JSON export and import are removed ([todo](remove-json-export-import.md)); the native iOS app already has none.
- **Refunds:** an Apple refund revokes the transaction, and the client then treats the refunded period as never paid: content made in it goes back to preview, unlike a lapse.
- **Abuse policy:** prevent basic abuse; do not plan for sophisticated abuse at the first launch. The fair-use cap is enforced at least on the client, and the server detects abuse rather than enforcing subscription limits. The per-caller daily allowance in [API protection](../../api-design.md#api-protection) stays the server's hard limit; it is to be raised with Busy Beetle from 300 to 1000 weight units, about 3 to 12 six-topic phrasebooks a day, so the fair-use cap's 7 in one day fit with room for breakdowns ([todo](caller-daily-allowance.md)). It is one pool shared by all routes, each request weighted by its route.
- **Breakdowns:** about 40% of a phrasebook's all-in cost. Limited to 100 new breakdowns in any rolling 7 days, enforced on the client (owner decision, 2026-12-06): a pool rather than a per-phrasebook limit, so an ongoing learner can spend it on one phrasebook. Reopening a cached breakdown does not count; Regenerate does. At the cap a week of breakdowns costs about $0.42.
- **To measure:** how often learners make a second or third phrasebook on the same situation, and why, which shows creation quality, not only trial behavior; the plan mix, since a mostly weekly mix makes HatchPhrase a travel product in practice; and paywall conversion before and after a price change.

**Open questions in the draft**

- After a refund, whether content made before the refunded period keeps its archive access.

**Future idea: two tiers** (owner, 2026-12-06; not for the first release)

- Casual and intensive tiers, each with week, month and year, so that reaching the weekly generation cap (or a future breakdown limit) is a moment to offer the next tier. App Store subscription groups support levels: an upgrade to a higher level takes effect at once.
- A limit that leads to an offer must inform, not nag, to keep the [no pressure](../../brief.md#product-principles) principle.
- A tier split changes what existing subscribers have, so it needs a plan for them, such as moving them to the tier that matches what they have.

#### Pricing research (2026-12-06)

US App Store in-app purchase lists and vendor sites, read on 2026-12-06. The App Store shows at most 10 purchases per app, often without durations, so a duration is given only where the name states it. Nothing was bought or tried.

| Group | App | Prices seen |
|---|---|---|
| Travel phrases, curated | [Lokee](https://www.lokeeapp.com/) | Passes: $5.99 for 7 days, $14.99 for 30 days, $33.99 lifetime |
| | Travel Phrasebook: Offline Japanese, Chinese & Thai | $3.99 weekly, $4.99 monthly, $14.99 yearly, $9.99 lifetime |
| | SpeakEasy Japanese Phrasebook | $2.99 monthly, $8.99 annual, $19.99 lifetime |
| | Arrive Japan | $19.99 one-month trip pass, $29.99 premium, $49.99 lifetime |
| | Lingola Travel | $6.99 and $49.99 premium, durations not shown |
| | SayLocal | $4.99 monthly (launch), $24.99 annual (launch), $49.99 annual |
| | Falora | $6.99 monthly, $49.99 yearly |
| | Travelwolf | Free, no in-app purchases |
| Situation rehearsal | [Loquala](https://loquala.com/) | Free 10 minutes a week; $9.99 a month or $99.99 a year (60 minutes a month); $19.99 or $199.99 (200 minutes) |
| AI conversation tutors | Praktika | $9.99 a month, $59.99 to $139.99 a year |
| | Speak | $17.99 to $21.99 a month, $83.99 to $109.99 a year; Premium Plus $29.99 to $39.99 a month |
| | Talkpal | $19.99 a month, $49.99 for 3 months, $119.99 a year |
| | Langua | $19.99 to $29.99 a month, $149.99 to $199.99 a year |
| Course apps | Duolingo (Super) | $9.99 to $12.99, and $79.99 to $119.99, durations not shown |
| | Babbel | $17.99 a month, $45.99 for 3 months, $89.99 to $107.99 a year |
| | Memrise | $61.99 a year, $329.99 lifetime |
| | Mondly | $14.90 to $15.90 a month, $74.90 a year |
| | Pimsleur | $19.99 to $20.99 a month, $131.99 to $164.99 a year |

Market benchmarks from RevenueCat's [State of Subscription Apps 2026](https://www.revenuecat.com/state-of-subscription-apps/), across all categories unless stated:

- **Common prices:** weekly most often $5 (top percentile $10), monthly $10 (median $8), yearly $30 (median $34.80).
- **By category:** Education has the highest yearly median, $44.99, and a $9.99 monthly median; Travel is the lowest at every duration, with a $20 yearly median.
- **Plan mix:** Education and Travel sell mostly yearly plans (59–66%); Travel's weekly share is 18%. Weekly plans rarely bring more than 30% of a category's revenue, except in Gaming.
- **Trials:** half of Education trials last 5 to 9 days, with a median trial-to-paid rate of 37.4% for that length, against 25.5% for 4 days or less.

Analysis:

- **Where HatchPhrase sits:** above curated phrasebooks, which sell fixed content for $15–35 a year or lifetime, and below AI tutors, which sell open conversation for $60–200 a year. Its App Store category (Education or Travel) changes which benchmark buyers compare it with.
- **The week is the trip-prep purchase.** Generation comes in a burst and the archive view keeps the content, so a trip-prep learner can buy one week, prepare and let it lapse. The week price is therefore the main price for the 80% of trip-prep users. The month adds audio and review through the trip itself. The year is for ongoing learners.
- **The chosen prices ($4.99, $9.99, $29.99):** the week matches Lokee's $5.99 7-day pass and the Travel weekly median. The month is the median for both Education and Travel. The year is the market's most common yearly price, about three months of the monthly plan, and below the about $42 needed to break even for a learner at the fair-use cap ([options under comparison](#options-under-comparison)). Example prices of $10, $12.50 and $25, also discussed, put the week at the market's top percentile.

### Step 6: Publish and retire

- **Output:** the page read end to end against the brief and the decisions; `node scripts/check-docs.mjs --fix` run for the index; the remaining rows set to done and this record retired with the milestone.

## Cost to serve

`node scripts/cost-report.mjs [--since 30d]` recomputes everything in this section from production `usage` logs: cost per call by route, `/phrasebook` cost by language, and the per-user model. The defaults of its assumption flags are the owner's estimates below. Costs are provider-reported charges or `api/src/pricing.js` estimates, not invoices.

Owner usage assumptions (2026-11-13): 80% of users are trip-prep (one active month), 20% are ongoing learners (active every month); 5 phrasebooks per active month; 10 phrase breakdowns per phrasebook; 40% of phrasebooks in Japanese or Chinese; 20% of started creations abandoned. Abandoned creations are charged in full, the conservative case: `/phrasebook` starts speculatively before the learner chooses topics ([guided creation](../../design.md#guided-creation)).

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

- Breakdowns are about 40% of a phrasebook's all-in cost and grow with use after creation; the cover image is 25–40% of creation cost.
- Hosting is not in the logs and is not measured. Estimated from Cloud Run list prices, a creation's 20–30 s of request time costs under $0.001, below 1% of model cost.
- Nothing caps usage yet: a user creating 30 phrasebooks a month costs about $3. Limits belong to [API protection](../antsy-aphid/api-protection.md).
- Model prices can change; `api/src/pricing.js` notes promotional Gemini rates that end 2026-12-31 (not on the default path).

## Options under comparison

The structure of the [draft decision](#draft-decision-2026-12-06), at the first-release prices the owner chose on 2026-12-06. All purchases go through the stores at 15%: the App Store Small Business Program rate, and Google's service fee plus billing fee for subscriptions from 2026-06-30 ([research brief](#research-brief-2026-11-20)). Model cost uses $0.098 per phrasebook with 10 breakdowns from the [cost to serve](#cost-to-serve). "Typical" is the owner's 5 phrasebooks per active month; "at the cap" is 7 phrasebooks every 7 days.

| Plan | Price | Fee | Net | Model cost, typical | Model cost, at the cap | Margin at the cap |
|---|---|---|---|---|---|---|
| Week | $4.99 | $0.75 | $4.24 | $0.49 | $0.69 | $3.55 |
| Month | $9.99 | $1.50 | $8.49 | $0.49 | $2.94 (30 phrasebooks) | $5.55 |
| Year | $29.99 | $4.50 | $25.49 | $0.49 (trip user) to $5.88 (ongoing) | $35.67 (364 phrasebooks) | −$10.18 |

- Only the yearly plan can lose money, and only for a learner who uses the full cap all year. It breaks even at the cap at about $42 a year. Pricing follows the average subscriber; the cap bounds the worst case at about $10 a year at $29.99.
- The free preview costs about $0.17 for 3 phrasebooks, plus breakdowns of the visible cards. Essentials cost about $0.85 each once, breakdowns included: 5 languages × 3 abilities is about $13.
- Payment fees still exceed a month of typical model cost, so margin depends on price and conversion more than on serving cost.
