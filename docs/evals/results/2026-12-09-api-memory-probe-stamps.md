---
kind: record
status: current
summary: "Memory probe rerun after FLUX covers were replaced by stamp sheets: at 512 MiB and 1 vCPU, 4 maximum-size sheets at once with 1,000 oversized requests held open peak at 373 to 384 MiB, and at most 390 MiB in the memory-probe tool's single-container sequence; some image requests in that mix ended in unexplained connection resets."
verified: 2026-12-09
---

# API memory with stamp-sheet artwork

Rerun on 2026-12-09 of the [2026-12-08 memory probe](2026-12-08-api-memory-probe.md), after `f8e39b2` replaced the FLUX cover with stamp artwork. `/phrasebook-image` now receives one generated sheet from `google/gemini-3.1-flash-lite-image` through OpenRouter, decodes it within `MAX_PIXELS` and `MAX_FILE_BYTES` (`api/src/phrasebook-image/index.js`), cuts it into eight stamps in JavaScript arrays and returns a small sprite PNG and a layout (`api/src/phrasebook-image/stamps.js`, [the endpoint](../../api/phrasebook-image.md)). The image body limit is now 8 KiB (`BODY_LIMITS` in `api/src/protection/body.js`).

## Method

Two runs on the same code. The first used throwaway scripts, one container per load; the second used `api/scripts/memory-probe.js` ([memory probe](../../api/memory-probe.md)), which runs every load in order in one container per stub, so memory left by earlier loads counts toward later peaks.

The first run used the same method as the 2026-12-08 probe (Node 24.23.0 container, 512 MiB without swap, 1 CPU, identity accepted, other routes refused with 429, peak RSS sampled every 10 ms, in MiB), with the image provider replaced by two stubs of the chat-completions reply:

- **Valid sheet.** Two rows of four black prints with one red accent, the layout of `api/src/test/phrasebook-image.test.js`, rendered at 2664 × 1498 pixels (about 4 million, the pixel bound; a 72 KB PNG). The full pipeline runs: decode, ink separation, cut, sprite. Every request returned 200.
- **Noisy sheet.** 2664 × 1498 pixels with 720 rows of random colour, a 5.8 MB PNG, near the file bound. It decodes and separates in full, then fails the cut (`failureStep` `cut`, 502). This brackets the cost of a large file.

## Results

| Load | Valid sheet | Noisy sheet |
|---|---|---|
| Idle, stub loaded | 107 MiB | 117 MiB |
| 1 / 4 / 8 images at once | 158 / 225 / 274 MiB | 172 / 302 / 373 MiB |
| 4 at once, five runs in a row | 265 to 289 MiB | 351 to 361 MiB |
| 4 with 1,000 oversized `/phrase-breakdown` bodies held open | 373 MiB | 384 MiB |

Second run, `node scripts/memory-probe.js` at the same limits (full tables in its output; peaks only):

| Load | Valid sheet | Noisy sheet |
|---|---|---|
| 1,000 oversized / at-limit / held bodies | 160 / 173 / 196 MiB | 178 / 188 / 209 MiB |
| 1 / 4 / 8 images at once | 220 / 276 / 316 MiB | 235 / 349 / 370 MiB |
| 4 at once, five runs in a row | 316 to 330 MiB | 384 to 390 MiB |
| 4 with 1,000 bodies held open | 376 MiB, 4 × 200 | 373 and 378 MiB in two runs; 2 and 3 of the 4 image requests ended in `ECONNRESET` |

Docker reported no out-of-memory stop in any run, and the server kept serving. The connection resets appeared only with the noisy sheet and 1,000 held connections, in 3 of 4 runs of that mix (the first run's mix had 1). They did not reproduce in three more rounds sent by hand to a container that had first received the same sequence: every image request answered 502 within 1 to 2 seconds. The cause is not known; Docker's port forwarding on the Mac under more than 1,000 connections is a candidate, not a finding.

## Findings

- **Stamp sheets need less memory than FLUX covers did.** Four at once with 1,000 held bodies peaked at 373 to 384 MiB, and no load passed 390 MiB, against 490 to 524 MiB for maximum-size FLUX covers. The reply is a small sprite instead of a 7.7 MB data URL.
- **At the default 512 MiB the margin is about 24%**; at the 1 GiB that `api/deploy.sh` sets since 2026-12-08 (owner) it is about 62%. Images are still bounded by the ledger's `globalConcurrency` (`DEFAULT_CONTROL` in `api/src/protection/ledger.js`).
- The limits of the first probe apply: a Linux VM on a Mac is not Cloud Run, and staging acceptance must read the revision's memory in Cloud Run metrics. Its `hostile` phase would also show whether connection resets happen there.
