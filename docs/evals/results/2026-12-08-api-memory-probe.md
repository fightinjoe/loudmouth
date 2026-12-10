---
kind: record
status: current
summary: "Local memory probe of the API server at Cloud Run's default 512 MiB and 1 vCPU: refused and oversized bodies stay under 200 MiB at 1,000 at once, but 4 maximum-size cover images at once plateau at about 430 MiB and reach 490 to 524 MiB with hostile load, so 512 MiB leaves no margin."
verified: 2026-12-08
---

# API memory under hostile bodies and maximum-size images

The FLUX cover route measured here was replaced by stamp sheets on 2026-12-09; the [rerun on that route](2026-12-09-api-memory-probe-stamps.md) sizes the current code. Measured on 2026-12-08 for the Robustness row "Set Cloud Run `--memory` and `--concurrency` explicitly in `api/deploy.sh`" ([API protection](../../todo/antsy-aphid/api-protection.md#acceptance-of-the-2026-11-30-changes)). `api/deploy.sh` set neither, so Cloud Run's defaults applied (512 MiB, 80 requests per instance). Terms are explained in [limits and costs](../../api/limits-and-costs.md#glossary).

## Method

- **Server.** The real `api/src/server.js` and router (`createTranslate` in `api/src/index.js`) at the branch code of the day, in a `node:24-bookworm-slim` container (Node 24.23.0) with its own `npm ci --omit=dev`, limited to 512 MiB (no swap) and 1 CPU. Docker ran in a Linux VM on the Intel Mac, not in Cloud Run's sandbox.
- **Stand-ins.** Identity always passed. The ledger refused every route with 429, except `/phrasebook-image`, which it admitted. The image provider was a stub returning the largest PNG the route accepts: 2664 × 1498 pixels (about 4 million, 16:9), 5.8 MB, 7.7 MB as base64 (`MAX_FILE_BYTES`, `MAX_BASE64_LENGTH` and `MAX_PIXELS` in `api/src/phrasebook-image/index.js`). The image path ran in full: bounded read, base64 decode, `sharp` metadata and pixel statistics, and the data-URL reply.
- **Load.** From the host, against `/phrase-breakdown` (the largest body limit, 64 KiB, `BODY_LIMITS` in `api/src/protection/body.js`): oversized bodies streamed to twice the limit; bodies exactly at the limit, read and parsed and then refused; and bodies at the limit sent without their last byte and held open for 4 seconds. Each at 80, 250 and 1,000 at once. Images at 1, 4 and 8 at once, 4 repeated five times, and 4 together with 1,000 held bodies.
- **Measure.** The process sampled `process.memoryUsage()` every 10 to 20 ms; the tables give the peak RSS in MiB. Image file sizes are in MB. The throwaway scripts lived in the git-ignored `api/tmp/` and are not kept.

## Results

| Load | Peak RSS | Outcome |
|---|---|---|
| Idle, all modules loaded | 103 MiB | — |
| Oversized bodies, 80 / 250 / 1,000 | 112 / 128 / 160 MiB | All 413 |
| Bodies at the limit, 80 / 250 / 1,000 | 160 / 156 / 184 MiB | All refused after parsing |
| Held bodies, 80 / 250 / 1,000 | 184 / 184 / 197 MiB | All held open |
| Images, 1 / 4 / 8 at once | 176 / 347 / 499 MiB | All 200 |
| 4 images at once, five runs in a row | 357, 379, 436, 437, 429 MiB | All 200 |
| 4 images with 1,000 held bodies | 490 MiB | All 200; Docker reported no out-of-memory stop |

RSS does not fall back after the image runs (254 to 422 MiB between runs) while the JavaScript heap does (36 to 95 MiB), so this is native memory kept by the allocator around `sharp`, not a leak. The probe's idle level was about 30 MiB higher with the image stub loaded, because it holds the 7.7 MB reply and the memory used to build it.

Two usual settings for `sharp` on glibc, tried at 512 MiB with the same five runs and then 4 images with 1,000 held bodies:

| Setting | Peaks of the five runs | With 1,000 held bodies |
|---|---|---|
| `MALLOC_ARENA_MAX=2` | 324 to 438 MiB | 504 MiB |
| `sharp.cache(false)` | 358 to 447 MiB | 524 MiB |
| Both | 261 to 395 MiB | 395 MiB |

## Findings

- **Hostile bodies are cheap.** The per-route byte limits hold: 1,000 oversized, parsed or held bodies at once add under 100 MiB. Request bodies do not decide memory.
- **Images decide memory.** Each maximum-size image needs about 50 MiB at its peak, and the process keeps much of it. The ledger's global concurrency limit (`globalConcurrency` in `DEFAULT_CONTROL`, `api/src/protection/ledger.js`) caps images at 4 at once across all instances, so one instance holds at most 4. At 512 MiB, 4 images with hostile load reached 490 to 524 MiB of RSS: no margin, although the one run checked for it was not stopped for memory.
- **Cloud Run concurrency does not protect memory.** Fewer requests per instance would not lower the image peak, which the ledger already bounds; it would only spread a flood of refused requests over more instances.
- **Limits of this probe.** A Linux VM on a Mac is not Cloud Run; staging acceptance must read the revision's memory in Cloud Run metrics during its `hostile` phase ([staging acceptance run](../../api/admission-control.md#staging-acceptance-run)). The stub image is the largest the route accepts, not a typical cover. A different image model changes the image sizes, and a higher `globalConcurrency` raises the number of images one instance can hold.
