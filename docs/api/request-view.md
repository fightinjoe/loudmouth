---
kind: guide
status: current
summary: "What `npm run dev` prints for each API request and what it keeps in api/tmp: summaries, the event log, captures and failure folders."
sources: [api/dev/request-log.js, api/src/dev.js, api/src/log.js, api/src/test/dev-request-log.test.js]
verified: 2026-12-09
---

# API request view

How to read what the local API did. It applies only to the development launcher, `npm run dev` in `api/src` ([local development](operations.md#local-development)); production logs are owned by [structured diagnostics](operations.md#structured-diagnostics).

## Terminal

The launcher installs the request view from `api/dev/request-log.js` as the log sink (`setDevelopmentSink` in `api/src/log.js`), so the terminal shows one block per POST instead of JSON lines. A dim `→ /route` line marks the start; when the response closes, the block gives:

- the time, `✓` or `✗`, route, status, duration, summed `usage` cost and text backend;
- the request's top-level fields, strings cut to 40 characters and arrays and objects as their sizes;
- for a success, the response's top-level fields and the counts from its `*_ok` event; for a failure, the response's error and code;
- warning events counted by name (`phrasebook_flag` by code);
- one line per event with detail, such as a rejected attempt: route, topic and attempt with the error's class, message and causes, plus the top stack frame for a 500;
- `details:` and the folder of a failure.

`npm run dev -- --raw` prints the JSON events instead of the blocks. Events outside a request, such as `unhandled_error`, print on their own line.

## Files

Everything is kept in `api/tmp/` (git-ignored, created on demand, independent of the working directory):

- `api.log`: every event as a JSON line with a `time` field, the same content-free events production logs. `scripts/generation-report.mjs` and `scripts/cost-report.mjs` read it with `--file`.
- A clean success: one `<UTC time>-<route>.json` with `timestamp`, `requestId`, `method`, `path`, `status`, `durationMs`, `request` (the body) and `body` (the response).
- A failure, a client disconnect, or a success after a rejected attempt: a folder `<UTC time>-<route>-<first 8 characters of the request ID>/`. It holds `summary.txt` (the terminal block, then every error with its full stack and causes), `request.json`, `response.json` (status and body), `events.jsonl` (the request's events) and one `reply-<n>-<route>-topic-<i>-attempt-<a>` file per captured provider reply (pretty JSON, or the text as received).

A web failure message ends with `Reference: ` and the first eight characters of the request ID, which also end the failure's folder name. Same-millisecond requests get incrementing names. Other methods, including CORS preflight `OPTIONS`, are not recorded. A filesystem failure is reported on the terminal without failing the API call.

At startup the launcher deletes captures and folders older than seven days and `api.log` events older than seven days. Other `api/tmp/` contents, such as `releases/` and `acceptance/`, are never pruned.

## Content

The view shows seeds and generated content, within the [content-free logs decision](../decisions.md) of 2026-12-09: failure events pass the provider reply and the error as `detail`, which only this in-process sink receives. Captures never leave the machine, and the production entry point (`npm start`) installs no sink, so detail is dropped there.
