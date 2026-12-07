---
kind: record
status: current
summary: "Settle the business model and market positioning in ordered discussion steps; target user, client roles and the business model are settled; Android, reach, growth and response caching remain."
verified: 2026-12-06
---

# Business model and market positioning

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** decide who HatchPhrase is for and how it stands against competitors, what the web app and the iOS app are each for, how it reaches users and early beta testers, how fast it grows, and how it makes money: free with limits, one-time purchase, subscription or per-phrasebook credits, checked against the [product principles](../../brief.md#product-principles) (no pressure, no bookkeeping) and the measured [cost to serve](../../business.md#cost-to-serve). The work runs as the ordered [discussion steps](#plan) below, each researched by an agent and settled with the owner. Settled answers go to [business model and positioning](../../business.md), created at the end of step 1 and extended by each later step.
- **Why:** owner request, 2026-11-12: every phrasebook makes several paid model calls plus an image call, and the free-usage limits in [API protection](../antsy-aphid/api-protection.md) depend on what the model allows anonymous users to do. On 2026-11-19 the owner widened the scope to positioning, the role of each client, reach and growth, asked for these to be prioritized into step-by-step discussions and research done together, and asked for the settled answers to get their own wiki page. The [launch plan](../antsy-aphid/launch-plan.md) owns which clients ship at launch and to which first users; it takes those answers from steps 2 to 4 of this plan.
- **Done when:** every step below is settled; the new page states the target user, positioning, client roles, reach, growth policy and business model as current facts; the [brief](../../brief.md#user-and-problem) agrees with it; the positioning and the chosen business model are logged in [decisions](../../decisions.md); and this record is retired.

## Plan

Each step is one discussion session. Before it, an agent prepares a short research brief covering the step's **Research** list and the inputs from earlier steps. In the session we work through the **Questions**. The step ends when its **Output** is written: settled answers move to the new page and a decision row where noted, and the step's questions leave this record.

Order follows dependency. Step 1 constrains everything else. Step 2 changes the most launch work (the iOS rows of [Client › iOS](../busy-beetle.md#ios)) and the payment fee mix used in the [margins](../../business.md#margins). Steps 2 and 3 both depend only on step 1 and can run in either order. Step 4 needs step 3's channels, and step 5 needs all four.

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

Settled on 2026-12-06 except for Android: the client roles are on [business model and positioning](../../business.md#client-roles), and the owner inputs, platform research and analysis are in the [decision record](../../decisions/2026-12-06-business-model.md#evidence).

- **Remaining:** the Android client: a Trusted Web Activity (the web app in a Play listing, with no second codebase) or a later native app. Three of the first five users are on Android. Play's closed-test rule and billing fees are in the [research brief](../../decisions/2026-12-06-business-model.md#research-brief-2026-11-20).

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

Settled on 2026-12-06: the business model, prices, limits, cost to serve and margins are on [business model and positioning](../../business.md#business-model), with the reasoning, alternatives and pricing research in the [decision record](../../decisions/2026-12-06-business-model.md). The build is [planned](business-model-build.md).

- **Remaining:** whether to measure production cost for Chinese, Czech, Ukrainian and more Japanese (about $0.03 to $0.06 a phrasebook), since the measured sample has none in Chinese, Czech or Ukrainian.
- **Remaining: response caching** (owner input, 2026-11-20): cache `/context` and `/phrasebook` responses, filled as requests arrive rather than pre-generated. The brief's "no server-held phrasebook" rule is about the learner's library, a phrasebook stored and associated with a learner; caching anonymous API responses to cut cost is a separate matter.
- **Cache facts (verified in code, 2026-11-20):** the web client requests `/phrasebook` speculatively with every checklist label, ticked or not (`ensurePhrasebookRequest` in `web/app/src/components/creation-panel.ts`), and keeps only the ticked topics when it saves (`selectedIndexes` passed to `persistPhrasebook`). The API generates one topic per checklist entry with the other entries as `otherTopics` (`generationTasks` in `api/src/phrasebook/index.js`). Ticking topics therefore never changes a request: given a cached `/context` reply, the `/phrasebook` key is seed, language, ability and answers. Questions have 2–5 fixed options each ([POST /context](../../api/context.md)), so one preset seed has at most 3 abilities × 5⁵ answer combinations per language; filling on request pays only for combinations learners choose. The web flow ends every question with a free-text Other ([guided creation](../../design.md#guided-creation)), Related: the backlog's [preset packs](../backlog/preset-packs.md) and the [essentials phrasebooks](../../business.md#essentials-phrasebooks).
- **Open: caching learner-written seeds.** The owner's idea: embed learner-entered content and count a cache hit within a similarity threshold. To settle: what counts as close enough when small differences change the content (a peanut versus a tree-nut allergy, see [contexts that need care](../../business.md#contexts-that-need-care)); whether answers, including free-text Other, join the comparison; whether a hit should also require the same `/context` reply, since the answers are keyed to its questions; and that storing learner text and embeddings server-side must be covered by the [privacy policy](../antsy-aphid/privacy.md).

### Step 6: Publish and retire

- **Output:** the page read end to end against the brief and the decisions; `node scripts/check-docs.mjs --fix` run for the index; the remaining rows set to done and this record retired with the milestone.
