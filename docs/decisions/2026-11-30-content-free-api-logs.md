---
kind: record
status: current
summary: "Why API operational logs carry no learner text, provider output or error text, with no debug switch, and why insight into seeds is a separate, purpose-built channel."
verified: 2026-11-30
---

# Content-free API logs

Decided by the owner on 2026-11-30. What the logs carry now is owned by [structured diagnostics](../api/operations.md#structured-diagnostics).

## Context

- **The gap.** `/context` and `/phrasebook` success events logged the learner's seed. Failure events logged the full provider reply (`raw`), and error messages and stacks that can quote the reply or the request: Node's `JSON.parse` messages quote the input, `parseModelJson` added the first 500 characters of the reply, `/phrasebook` input errors quoted answer labels, `/phrase-breakdown` input errors quoted request keys, and provider SDK errors pass through. The [API protection decision](2026-11-04-api-protection.md#monitoring-privacy-and-operating-costs) already said to avoid logging user-entered text.
- **Who read the text.** No metric, alert, cost report or evaluation read `seed` or `raw`. `scripts/generation-report.mjs` matched patterns in the error text to sort invalid replies into kinds.
- **The owner's reasons to keep seeds.** Seeds show real use cases that local testing does not, and real failures are better test data than invented ones. Anonymous use and the planned server cache were also put forward.
- **The reasons against keeping them in logs.** Logs are the wrong store for that purpose: anyone with project viewer access can read them, other sinks can copy them, single entries cannot practically be deleted, and agents that read logs pass them to third-party models. A persistent anonymous identifier and request traces can link a seed to a client, and free text can name health, family or immigration details. A log line also makes a poor fixture: it lacked the request and cut the reply.

## Options considered

1. **Remove content from logs completely.** Log sizes and fixed error fields instead.
2. **Keep content behind an opt-in debug switch,** off by default, ignored on Cloud Run and refused by the deployment configuration. Because it could never be on where learners are, it would add debugging power only locally, where evaluations and the development launcher's response capture already keep content outside the logs.

## Decision

- **Operational logs carry no content, with no switch** (option 1). They carry `seedLength`, `rawBytes`, `errorKind`, `errorName`, `status` and `providerCode` ([structured diagnostics](../api/operations.md#structured-diagnostics)). No hash of the seed is logged: short seeds are easy to guess from their hash.
- **Insight into what learners ask for is a separate channel,** to be designed with the privacy policy and the server cache: a purpose-built store with its own access, retention and disclosure, not linked to request IDs, identities or IP addresses. The owner rated its need as medium, because the first launch is for trusted testers the owner talks to directly.
