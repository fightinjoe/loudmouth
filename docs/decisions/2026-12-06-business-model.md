---
kind: record
status: current
summary: "Why HatchPhrase goes native first with no login and sells week, month and year subscriptions after a truncated personalized preview, with an archive view after a lapse: context, alternatives, platform and pricing research."
verified: 2026-12-06
---

# Business model: native first, previews, archive view and subscriptions

Decided by the owner on 2026-12-06, as steps 2 and 5 of the [business model and positioning plan](../todo/busy-beetle/business-model.md#plan). The result is owned by [business model and positioning](../business.md#client-roles): client roles, the business model, prices, limits, the cost to serve and margins. The build is [planned](../todo/busy-beetle/business-model-build.md).

## Context

- **Web first, by convenience.** The web app came first because it made development and testing quick, and a URL is the easiest way to let someone try it. On iOS, installing a web app is hard, a Safari library can be evicted, and a library made in Safari does not carry over to a Home Screen app ([research](#research-brief-2026-11-20)). Payment is also hard without an identity.
- **The status quo is a login.** Most services fix install friction, sync and payment with an account that holds the learner's data on a server. The owner dislikes that, and the brief keeps visible accounts and cloud sync as [non-goals](../brief.md#non-goals-and-deferred-work).
- **The resolution:** a native app gets storage that is not evicted and the platform account as identity. StoreKit 2 and Play Billing restore purchases on the learner's devices without a login of HatchPhrase's own, so the no-account rule holds while the app takes payment.
- **The owner changed position on subscriptions.** On 2026-11-20 the owner wanted to avoid subscriptions and charge only for value received. By 2026-12-06, after the work put into prompt refinement and into how learners engage with content over time, the owner judged that the subscription sells the way of engaging with content and its continued improvement, and chose to align with the industry pattern.
- **Usage pattern:** in the owner's experience one good phrasebook can cover a whole trip; generation comes in a burst after install or payment, followed by reference use. Three full free phrasebooks would leave little reason to pay.

## Alternatives considered

| Option | Outcome |
|---|---|
| Visible accounts with a server-held library and sync | Rejected: auth, sync, conflicts, password resets and deletion for one developer, and a server holding learner content. Platform identity covers payment and durability instead. |
| Web as the paid surface (web checkout, install prompts) | Rejected for now: the native stores are expected to drive discovery, and an iPhone web library is fragile. |
| Cached preset seeds as the free experience (2026-11-20 plan) | Replaced: the free experience must convey personalization, the product's difference. |
| Three full free phrasebooks | Rejected: they would give away the immediate value the learner pays for. |
| Free preview limited by topic (one complete topic, the rest locked) | Suggested by the agent; not chosen. The preview is a demo of personalization, not preparation, so 3 cards per group with every title visible conveys it best. |
| Per-phrasebook credits or one-time unlocks | Rejected: store credits (consumables) are not restored on a new device, which pushes toward accounts. |
| Trip pass (non-renewing) | Not chosen for the first release: one auto-renewing structure with renewal reminders is simpler, and a pass can be added later. |
| Content locked again after a lapse | Rejected: taking back what the learner paid for feels like a loss. Content and stars stay, in an archive view. |
| Breakdown limit of 15 per phrasebook | Replaced by a pool of 100 per rolling week: a per-phrasebook limit punishes the deep study of one phrasebook that the educational use needs. |
| Prices of $10, $12.50 and $25 | Replaced by $4.99, $9.99 and $29.99: price for what the app does now; a weekly $10 is the market's top percentile. |

## Relation to earlier decisions

- **iOS parity (2026-11-17) is narrowed:** the iOS app keeps exactly the web's content and library features, but the business-model features are native-only until web and Android are decided ([client roles](../business.md#client-roles)).
- **Open:** after a refund, whether content made before the refunded period keeps its archive access ([build](../todo/busy-beetle/business-model-build.md)); the Android client ([plan](../todo/busy-beetle/business-model.md#step-2-web-app-ios-app-and-android)); casual and intensive tiers are a [future idea](../todo/backlog/subscription-tiers.md).

## Evidence

### Owner input (2026-11-20)

- **Devices:** a surprising number of the first ten users are on Android and would likely prefer an Android app to an iOS app; the owner is open to Android.
- **What the web app is for:** besides fast development, letting people understand and try the app before committing to pay. The owner doubts that even 5% of users would not be mobile-first, and expects the low adoption and high bar of PWA installs to mean the web would hardly be used.
- **Pricing belief (input to step 5):** language apps have a well-established pricing structure, but the owner believes people are tired of subscriptions, in-app purchases and hidden fees, and is willing to leave short-term money on the table to charge customers only for the value they get.

### Research brief (2026-11-20)

Read from platform documentation, legal commentary and vendor guides on 2026-11-20; none of it has been tried with this app.

- **"Web" is the phone browser, not the desktop.** The web app is already mobile-first and desktop audio is unsupported ([brief](../brief.md#platform-and-architecture)). A link opens it in the phone's browser with nothing to install, which is the try-before-paying surface; installing is a separate, later step.
- **iOS web apps:** since iOS 26, every site added to the Home Screen opens as a web app by default, with no manifest or service worker required, but adding still goes through the Share sheet with no install prompt ([WebKit, Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/#every-site-can-be-a-web-app-on-ios-and-ipados)). A Home Screen web app is exempt from the 7-day storage cap but keeps storage separate from Safari: only cookies are copied when it is added, so IndexedDB, where the library lives, does not carry over ([WebKit tracking prevention](https://webkit.org/tracking-prevention/), [WebKit bug 181849](https://bugs.webkit.org/show_bug.cgi?id=181849), [summary](https://openpwa.net/reference/storage/home-screen-storage-isolation/)). A learner who tries HatchPhrase in Safari and then adds it to the Home Screen starts with an empty library.
- **Android web apps:** Chrome offers its own install prompt, so the bar is lower than on iOS (not yet checked with this app). The same web app can be listed on Google Play as a Trusted Web Activity, a thin Android shell around the site, with no second codebase ([Chrome for Developers](https://developer.chrome.com/docs/android/trusted-web-activity/play-billing)). Whether a Trusted Web Activity shares the library with the learner's Chrome tab is to be checked on a device.
- **Google Play listing:** a personal developer account created after 2023-11-13 must run a closed test with at least 12 testers opted in for 14 consecutive days before production access ([Play Console Help](https://support.google.com/googleplay/android-developer/answer/14151465)); the owner's first ten plus two would meet it. Digital goods sold inside a Play app use Play Billing, or, in the US, UK and EEA, alternative billing or a link to the developer's own checkout. From 2026-06-30 in those regions Google charges a service fee on all three, starting at 10% on the first $1M of annual earnings and on all auto-renewing subscriptions, plus a 5% billing fee only when Play Billing is used ([Android Developers Blog](https://android-developers.googleblog.com/2026/06/play-expanded-billing.html)).
- **App Store:** a native app that unlocks digital content must offer in-app purchase (guideline 3.1.1). In the US it may also link to web checkout, currently without commission; the Supreme Court took the case in June 2026 and a decision is expected in 2027, and a reasonable commission may return ([FKKS, 2026-08-03](https://technologylaw.fkks.com/post/102mp7y/update-your-app-external-purchase-developments-for-apple-google)). Apps that wrap a website are the most common target of rejection under guideline 4.2, minimum functionality (vendor guides; not checked against Apple's text).
- **Web checkout** has no store fee; Stripe charges 2.9% + $0.30, so small one-off purchases lose a larger share to the fixed fee ([options under comparison](../business.md#margins)).
- **Current iOS commitment:** on 2026-11-20 [Client › iOS](../todo/busy-beetle.md#ios) had 11 open rows: 8 for the native port and 3 for App Attest and protection build inputs (a display-name rename row was added on 2026-11-27). The 2026-11-04 [protection decision](../decisions/2026-11-04-api-protection.md#decision) ties the launch to a coordinated web and native release; the owner kept that policy on 2026-11-27, when production admission was paused again until both clients pass together ([launch plan](../todo/antsy-aphid/launch-plan.md)).

### Owner input, second round (2026-11-20)

- **Devices:** of the five people the owner knows would use HatchPhrase, three are on Android; the extended network may add one more Android user.
- **Revenue:** iOS users tend to have higher net worth, and the owner understands that most app revenue comes from the App Store. Checked: the App Store took $117.6B of 2025 consumer spending against $49.2B for Google Play, about 70%, while Android is about 69% of mobile use worldwide; iOS is about 58% of mobile use in the US and Japan ([Business of Apps via Quash](https://quashbugs.com/blog/ios-vs-android-market-share-statistics), StatCounter June 2026).
- **Cross-platform frameworks:** React Native could give parity across iOS, Android and web. Against it: the owner avoids unnecessary third-party dependencies and their unused features, and the web app's pane and gesture management did not suit React. For the mid to long term the owner prefers native development, because experiences close to the native OS feel better, more thoughtful and more trustworthy.
- **iOS:** the owner will not remove the native iOS app yet. First step: reinstall Xcode and compare the iOS experience with the web, which is the existing [drift inventory](../todo/busy-beetle/ios-port.md) row. Previously the two diverged widely and the iOS app needed a lot of manual oversight; if that is still so, the iOS approach needs rethinking. Installing a web app on iOS takes several unfamiliar steps in Safari, and the uninstalled web experience is not ideal, so a web-only iOS answer worries the owner.
- **Android:** open to either a Play listing or a Chrome install. The owner had read that Play changed to make sharing vibe-coded apps easier. Checked: since 2026-10-13, apps built in Google AI Studio can be launched privately on the creator's own device through Play, US and 18+ only, with sharing to trusted friends announced for later ([TechCrunch](https://techcrunch.com/2026/10/13/google-play-now-supports-private-vibe-coded-apps-built-just-for-you/)). It does not cover distributing HatchPhrase; the 12-tester closed test still applies.
- **Trial:** undecided between an easy web experience with a banner warning that data is temporary and a required app install. Accounts are avoided and all data stays local, which is simpler technically and smoother for the learner.

### Analysis, second round (2026-11-20)

- **React Native** would replace the web app rather than sit beside it: the web app is plain TypeScript with three runtime dependencies (`web/app/package.json`: the shared card schema, Dexie and Firebase) and its own pane and gesture code. It runs against both stated preferences (few dependencies, native feel) and the drift problem it would solve exists only while two clients are maintained.
- **Long-term native on three platforms** means three codebases for one person. The parity tools already in the repository are the shared card schema and versioned conformance fixtures ([beta delivery plan](../proposals/beta-delivery-plan.md#native-ios-a-contract-and-storage-migration-before-polish)); the web app as reference implementation with native clients following it is the sequencing that matches them.
- **Android needs no new codebase for the beta:** a Trusted Web Activity or a Chrome install serves the three or four Android users, and a native Android app can follow on evidence. The App Store's revenue share argues for native iOS eventually, not for blocking the Android beta on it.
- **The free trial is the creation flow:** every client that ships needs it, because the [business model](../business.md#business-model) gives free users personalized previews, not browsing alone.

### Pricing research (2026-12-06)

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
- **The chosen prices ($4.99, $9.99, $29.99):** the week matches Lokee's $5.99 7-day pass and the Travel weekly median. The month is the median for both Education and Travel. The year is the market's most common yearly price, about three months of the monthly plan, ([margins](../business.md#margins)). Example prices of $10, $12.50 and $25, also discussed, put the week at the market's top percentile.

