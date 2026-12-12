---
kind: rules
status: current
summary: "US privacy requirements for HatchPhrase: federal law, state laws (health data, comprehensive privacy, wiretap, app store age laws), Apple and Google rules, which identifiers reach which parties, what applies now and the questions for counsel. Researched 2026-12-08; not legal advice."
sources: [api/src/llms/openrouter.js, api/src/llms/genai.js, api/src/phrasebook-image/index.js, api/src/protection/ledger.js, web/app/src/js/api-identity.ts]
verified: 2026-12-11
---

# US privacy requirements

This page owns the US legal and app store requirements that apply to HatchPhrase's handling of personal data, and the analysis of how they apply. It covers the US only: EU and other regulations are out of scope. It is research by an agent, not legal advice; the [questions for counsel](#questions-for-counsel) need a lawyer. The facts behind the published policy, `web/app/public/privacy.html`, are owned by the [privacy record](todo/antsy-aphid/privacy.md#facts-behind-the-policy).

Each finding is marked by how it was checked on 2026-12-08:

- **Primary:** read in the statute, rule or platform document.
- **Secondary:** read in a law firm or news article, dated in the [sources](#sources).
- **Unchecked:** general knowledge, not compared with a source on 2026-12-08. Check before relying on it.

## Identifiers and who receives them

Checked against the code on 2026-12-08. The AI providers receive prompt text only; no request to them carries a user identifier, a token or the user's IP address.

| Party | Receives | Kept |
|---|---|---|
| Google (Firebase Hosting, Firebase Auth, reCAPTCHA Enterprise), from the browser | Page requests (IP address), anonymous sign-in, reCAPTCHA device and behavior signals and `_GRECAPTCHA` cookie, the user's IP address | Firebase Hosting keeps IP addresses a few months; Firebase Auth keeps IP addresses a few weeks and each anonymous user record until HatchPhrase deletes it (a daily deletion after 30 days unused is built, not yet provisioned, [anonymous user cleanup](api/environment-setup.md#anonymous-user-cleanup)); reCAPTCHA processes data under the Cloud Data Processing Addendum ([provider data terms](provider-data-terms.md)) |
| HatchPhrase API (API Gateway, Cloud Run) | The learner's text, the Firebase ID token, the App Check token, the user's IP address | The admission ledger keeps `sha256(projectId, uid)` and cost state for about 35 days after each window; logs keep no text. Cloud Run request logs keep the IP address for 30 days ([privacy record](todo/antsy-aphid/privacy.md#facts-behind-the-policy), fact 10) |
| OpenRouter (DeepSeek hosts, cover artwork on Vertex AI) and Vertex AI | Prompt text only, sent from Cloud Run with the server's key (`callDeepSeek`, `performPhrasebookImage`, `callGenAIModel`) | DeepSeek hosts keep nothing (`zdr: true`); Vertex AI, directly and for covers, may keep prompts it flags for up to 90 days; no training ([provider data terms](provider-data-terms.md)) |
| The learner's device | The library, including the seed, answers and every generated phrasebook, and the breakdown cache | Until the learner deletes it or the browser evicts it |

So the learner's text and an identifier meet only inside HatchPhrase's own API, for the length of one request. Under the health data laws below, data tied to a persistent identifier or an IP address is personal information, so that processing can count as processing linked data even though the providers never learn who sent it.

## What applies now

| Requirement | Applies to HatchPhrase | Why |
|---|---|---|
| An accurate public privacy policy | Now | FTC Act, CalOPPA, Apple and Google, the Google service terms |
| A Washington consumer health data privacy policy, linked from the homepage | Now, if learners enter health data | Washington My Health My Data Act, no size minimum |
| Connecticut sensitive-data duties | Now, if text tied to an identifier counts as a resident's health data | Connecticut covers any business that processes one resident's sensitive data, since 2026-07-01 |
| Notice and permission before text goes to AI services | Required on iOS; strongly advised on the web | Apple 5.1.2(i), California wiretap suits |
| Provider terms that forbid training and limit retention | Now | Keeps the policy true; the main defense in wiretap suits |
| A 13+ minimum age, no child-directed content | Now | COPPA |
| Age signals from the app stores | Native apps only, from 2026 to 2027 | Texas, California, Alabama, Utah and Louisiana app store laws |
| Comprehensive state privacy laws (CCPA and others) | Not yet, except Connecticut above | Below the size thresholds |

## Federal

- **FTC Act, Section 5** (unchecked). There is no comprehensive federal privacy law. The FTC acts against privacy statements that are false or misleading and against unfair practices, including what vendors do with the data. It has warned AI companies that a material change to how they use data they already hold needs consent first. This is the main federal risk: every statement in the policy must be true in practice.
- **COPPA** (primary). It applies to a service directed at children under 13, or with actual knowledge that a user is under 13. Persistent identifiers, such as the anonymous Firebase user ID, are personal information under COPPA, with an exception for internal operations such as security. Learners can also type a name or a school into free text. The amended rule took effect on 2025-06-23 and most of it had to be met by 2026-04-22. An FTC policy statement of 2026-02-25 says the FTC will not bring COPPA actions over data collected only to determine age, if it is deleted promptly and used for nothing else (secondary).
- **Unlikely to apply** (unchecked): HIPAA (HatchPhrase is not a covered entity), the FTC Health Breach Notification Rule (not a personal health record), CAN-SPAM (no email).

## State laws

### Posted privacy policy

- **CalOPPA** (California) and Delaware's similar law require a commercial website or app that collects personally identifiable information from residents to post a conspicuous policy (unchecked). It states the categories collected, the categories of third parties, how users review or change their data, how changes are announced, an effective date and the response to Do Not Track signals. Its definition of personal information is mostly contact details, so an anonymous app is a borderline case; Apple and Google require a policy anyway.

### Health data

Learners type health information as part of the product: allergies, medication and medical needs for a trip are [contexts that need care](business.md#contexts-that-need-care).

- **Washington, My Health My Data Act** (RCW 19.373, primary):
  - Covers any entity that does business in Washington or targets Washington consumers. Small businesses are covered too; the size test only defines "small business".
  - "Consumer health data" is personal information linked or reasonably linkable to a consumer that identifies their physical or mental health status, including conditions, diagnoses and medication. "Personal information" includes data tied to a persistent unique identifier such as a device identifier or an IP address. "Collect" includes to receive, infer, derive or otherwise process.
  - Collecting or sharing needs consent, except to the extent necessary to provide a product or service the consumer requested (RCW 19.373.030). A disclosure to a processor under contract, for the purpose the data was collected for, is not "sharing" (RCW 19.373.010).
  - A separate consumer health data privacy policy is required in every case, with a prominent link on the homepage (RCW 19.373.020). It lists the categories of health data, their purposes and sources, the categories of third parties and how to exercise the rights.
  - "Deidentified data" needs reasonable measures against re-identification, a public commitment not to re-identify, and contracts that bind every recipient.
  - Consumers can sue directly (unchecked).
- **Connecticut** (CGS 42-515 to 42-526, primary; amendments, secondary):
  - Its consumer health data duties apply to every business that serves Connecticut, with no threshold (CGS 42-526): confidentiality duties for staff and contractors, processor contracts, no geofencing near health facilities, and no sale of health data without consent.
  - From 2026-07-01 the whole Connecticut privacy act applies to a business that processes the sensitive data of even one Connecticut resident, or that processes the data of 35,000 residents. Health conditions and diagnoses are sensitive data. Processing sensitive data then needs consent and must be reasonably necessary for the purpose, and the act's notice and consumer rights apply. Pseudonymous data has limited exemptions (CGS 42-523).
- **Nevada** (SB 370) has consumer health data rules similar to Washington's (unchecked). **Vermont**'s privacy act, from 2028-01-01, has a lower threshold for its consumer health data provisions (secondary).

### Comprehensive privacy laws

24 states have comprehensive privacy laws (secondary). Most apply only above a size threshold, and most give rights to access, correct and delete data and to opt out of targeted advertising, sale and profiling.

| Law | Applies when | Status |
|---|---|---|
| California CCPA | Gross revenue above $26,625,000, or buying, selling or sharing the data of 100,000 consumers, or half of revenue from selling data | In force; the revenue figure is adjusted in odd years (primary) |
| Connecticut | 35,000 residents, any sale, or one resident's sensitive data | From 2026-07-01 (secondary) |
| Louisiana | Revenue above $25 million, 75,000 residents, or half of revenue from data sales | From 2027-01-01 (secondary) |
| Oklahoma | 100,000 residents, or 25,000 with half of revenue from sales | From 2027-01-01 (secondary) |
| Alabama | More than 25,000 residents; exempts businesses under 500 employees that do not sell data | From 2027-05-01 (secondary) |
| Vermont | 35,000 residents, sensitive data of 3,000, or sale of the data of 3,000; the notice must say whether personal data trains large language models | From 2028-01-01 (secondary) |
| Texas, Nebraska | Every business except SBA-defined small businesses, which still need consent to sell sensitive data | In force (unchecked) |

Other states mostly start at 100,000 residents a year (unchecked).

### Wiretap laws

- **California Invasion of Privacy Act** (secondary). Section 631 (wiretapping) and section 632 (recording confidential communications) let individuals sue for $5,000 per violation, and suits now target chat and AI tools that pass what people type to vendors. SB 690, signed 2026-09-30, removes private suits only for the pen register section (638.51), from 2027-01-01; sections 631 and 632 are unchanged.
- **The rulings so far** turn on two questions: whether the vendor uses the conversation for its own purposes, and what notice the person had before typing. On 2026-10-22 a court dismissed claims against Google's contact-center AI for users who had agreed to a privacy statement that named "service providers". In August 2026 a federal court let a wiretap claim against Otter.ai proceed because it trained models on the conversations. Chatbot wiretap matters grew from 2 in 2021 to 30 in 2025.
- **For HatchPhrase:** a clear notice before the learner types that the text goes to AI services, and provider terms that forbid training and limit retention.

### Data breach notification

All 50 states have breach notification laws (unchecked). They cover data such as a name with a government ID number, or a login with its password. HatchPhrase holds none today; accounts with email addresses would change that.

### App store age laws

These laws make the app stores verify age and get parental consent, and require apps to read and act on the age signals. They cover native apps, not the web PWA (secondary).

| State | Effective | Status on 2026-11-30 |
|---|---|---|
| Texas (SB 2420) | Enforceable since 2026-06-04 | The Fifth Circuit stayed the district court's injunction; the Supreme Court declined to vacate the stay on 2026-07-06; the appeal is pending |
| California (AB 1043) | 2027-01-01 | Duties on operating systems and app stores; a developer must request the age signal, and the signal counts as actual knowledge of the age range under California law |
| Alabama (HB 161) | 2027-01-01 | Challenged by CCIA on 2026-10-28 |
| Utah (rewritten by HB 498) | 2027-05-06 | CCIA withdrew its challenge on 2026-04-21 |
| Louisiana (Act 185) | 2027-07-01 | Replaces the 2025 act |

Apple requires new age rating answers for every app by 2027-01-12 (secondary). Apple's Declared Age Range API and Google's Play Age Signals API carry the signals.

### State AI laws

None is known to fit an app that calls third-party models to make phrasebooks (unchecked): Colorado's AI Act covers high-risk decisions, California AB 2013 covers training-data disclosure by model developers, and California SB 243 covers companion chatbots. Utah requires telling users they are dealing with generative AI when they ask.

## App stores and Google services

- **Apple App Review Guideline 5.1.1** (primary): (i) a privacy policy linked in App Store Connect and in the app, stating what is collected, how and for what, that every third party that receives user data gives the same protection, and the retention and deletion policies and how a user withdraws consent or requests deletion; (ii) consent for collecting user or usage data, "even if such data is considered to be anonymous", with an easy way to withdraw it; (v) in-app account deletion, only for apps that create accounts.
- **Apple 5.1.2(i)** (primary): "You must clearly disclose where personal data will be shared with third parties, including with third-party AI, and obtain explicit permission before doing so." This applies to every generation request in the iOS app.
- **Apple App Privacy details** (primary): "collect" means sending data off the device and keeping it readable longer than needed to serve the request in real time. A token or an IP address sent on a request and not kept need not be declared. Data kept by third-party partners counts, so provider retention decides what HatchPhrase declares. Data kept only on the device is not collected.
- **Apple privacy manifests** (unchecked): the app and its SDKs need `PrivacyInfo.xcprivacy` files.
- **Google Play** (unchecked): a privacy policy for every app, the Data safety form including SDK data, an in-app way to report offensive AI-generated content, and account deletion with a web link for apps with accounts.
- **Google service terms** (primary for reCAPTCHA; unchecked for Firebase/Google API): since 2026-04-02 Google removed its Privacy Policy and Terms references from the reCAPTCHA badge and recommends customers remove them from their sites; hiding the badge still requires saying "This site is protected by reCAPTCHA" ([provider data terms](provider-data-terms.md#recaptcha-enterprise)). Firebase and Google API terms require an accurate privacy policy.

## Storing generated content on a server

HatchPhrase keeps generated phrasebooks only on the learner's device. Storing them on a server, for example for an [archive view](business.md#archive-view), would change the analysis:

- A generated phrasebook, its title and its cover restate what the learner typed, so stored output is the learner's data too. Washington counts deriving and inferring as collecting.
- Storing output without an identifier is not enough for "deidentified data": free text can identify a person by itself (names, hotels, dates), and the Washington definition also needs a public commitment and contracts.
- Apple App Privacy details would then declare it as collected user content.
- Stored content brings breach exposure, deletion requests under the state laws and a retention schedule.
- A new use, such as training a model or product insight, needs consent before it starts.

## Questions for counsel

1. Does processing a learner's typed health information in a request tied to a pseudonymous ID and an IP address count as collecting "consumer health data" (Washington) or processing "sensitive data" (Connecticut), given that no content is stored and providers receive no identifier?
2. Does the Washington exception for data "necessary to provide a product or service" the consumer requested cover generation, so that the separate health data policy is the only Washington duty?
3. What form of notice and permission before generation meets Apple 5.1.2(i) and the California wiretap risk on both the web and iOS?

## Sources

Read 2026-12-08.

- Apple, [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/), 5.1.2(i).
- Apple, [App privacy details](https://developer.apple.com/app-store/app-privacy-details/).
- FTC, [Children's Online Privacy Protection Rule](https://www.govinfo.gov/content/pkg/FR-2025-04-22/html/2025-05904.htm), Federal Register, 2025-04-22.
- Washington, [RCW 19.373.010](https://app.leg.wa.gov/RCW/default.aspx?cite=19.373.010), [RCW 19.373.020](https://app.leg.wa.gov/RCW/default.aspx?cite=19.373.020), [RCW 19.373.030](https://app.leg.wa.gov/RCW/default.aspx?cite=19.373.030).
- Connecticut, [General Statutes chapter 743jj](https://www.cga.ct.gov/current/pub/chap_743jj.htm).
- California Privacy Protection Agency, [updated monetary thresholds](https://cppa.ca.gov/regulations/cpi_adjustment.html).
- JD Supra, [Connecticut broadens data privacy act requirements effective July 1, 2026](https://www.jdsupra.com/legalnews/connecticut-broadens-data-privacy-act-6627963/), about June 2026.
- JD Supra, [The privacy patchwork grows: Alabama, Louisiana, Oklahoma and Vermont](https://www.jdsupra.com/legalnews/the-privacy-patchwork-grows-alabama-4585440/), about November 2026.
- JD Supra, [California SB 690 limits private pen-register claims](https://www.jdsupra.com/legalnews/california-sb-690-limits-private-pen-6853075/), about November 2026.
- JD Supra, [The chat window is the new pixel](https://www.jdsupra.com/legalnews/the-chat-window-is-the-new-pixel-why-8312340/), about November 2026.
- Security Boulevard, [App store age laws: what changes on January 1, 2027](https://securityboulevard.com/2026/12/app-store-age-laws-what-changes-on-january-1-2027/), 2026-12-03, court status as of 2026-11-30.
