---
kind: guide
status: current
summary: "The local memory probe: what api/scripts/memory-probe.js runs in a container limited like a Cloud Run instance, when to run it, and where its results go."
sources: [api/scripts/memory-probe.js, api/scripts/memory-probe-server.js, api/scripts/memory-probe-stubs.js, api/config/memory-probe.Dockerfile, api/src/test/memory-probe.test.js]
verified: 2026-12-09
---

# Memory probe

`node scripts/memory-probe.js`, from `api/`, measures the server's memory in a Docker container limited like a Cloud Run instance (default `--memory 512m --cpus 1`). It sends nothing to a deployed environment and makes no provider call, so it costs nothing. Run it when the image route, the body limits, the ledger's global concurrency or `--memory` in `api/deploy.sh` change. It needs Docker; the base image is public, so it builds with a temporary Docker configuration without credential helpers.

The container runs the real `api/src/server.js` and router (`api/scripts/memory-probe-server.js`) with stand-ins: identity always passes, the ledger refuses every route with 429 except `/phrasebook-image`, which it admits, and the image provider returns a stub sheet at the route's pixel bound (`api/scripts/memory-probe-stubs.js`). The `valid` stub cuts into eight stamps, so the whole image pipeline runs; the `noisy` stub is about 5.8 MB, decodes in full and fails the cut. `api/src/test/memory-probe.test.js` keeps the stub request valid and the valid sheet cutting. For each stub the probe starts a fresh container and, in order, sends oversized, at-limit and held-open bodies to the route with the largest body limit (80, 250 and 1,000 at once), then 1, 4 and 8 images at once, five rounds of 4, and 4 images with 1,000 held bodies. It prints a Markdown table of the outcomes and the peak RSS and heap in MiB, and whether Docker stopped the container for memory. `--stubs valid`, `--quick` (fewer, smaller rounds), `--memory` and `--cpus` narrow a run; a full run takes about 3 minutes. Results go to the [results ledger](../evals/results.md) as a row with a record; the latest is the [stamp-sheet probe](../evals/results/2026-12-09-api-memory-probe-stamps.md).

A Linux VM on a Mac is not Cloud Run: the [staging acceptance run](admission-control.md#staging-acceptance-run) reads the revision's memory in Cloud Run metrics.
