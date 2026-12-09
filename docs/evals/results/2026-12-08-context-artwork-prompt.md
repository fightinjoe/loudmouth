---
kind: record
status: current
summary: "/context prompt 2026-12-08, watercolor imagePrompt replaced by stamp artwork (colour and 8 stamps): 16 of 16 replies valid before and after on Gemini 3.5 Flash Lite, tokens and latency unchanged within noise; colours cluster on blue and orange and some subjects carry writing; the new image pipeline cut 9 of 10 live sheets."
verified: 2026-12-08
---

# /context artwork prompt: imagePrompt to stamp artwork

On 2026-12-08 the owner approved replacing the IMAGE PROMPT section of [`prompt.txt`](../../../api/src/context/prompt.txt) with an ARTWORK section: one base colour from six, and 8 stamp subjects with sizes and 1–2 accent parts, the first used as the phrasebook's icon ([phrasebook artwork](../../todo/backlog/phrasebook-artwork.md)). This record is the before-and-after evaluation that a prompt change requires, plus a live check of the new [`/phrasebook-image`](../../api/phrasebook-image.md) pipeline on the replies. Nothing was deployed.

**Outcome:** passed. Every reply was valid under both prompts once provider overload was retried; questions, checklist, tokens and latency did not change beyond noise.

## Method

A throwaway script sent the eight inputs of the [2026-11-26 checklist evaluation](2026-11-26-context-checklist-range.md) (the three requests in `evals/fixtures/baseline-context.json` and the seed, language and ability of the five contexts in `evals/fixtures/contexts.json`) twice per prompt: 16 calls per prompt. The before prompt was the committed `prompt.txt`, the after prompt the edited one. Vertex, the production route, refused the local credentials, so calls went to the same model, `gemini-3.5-flash-lite`, through the Gemini Developer API with the production generation config (JSON mode, no reasoning setting, 2,000-token cap). A first pass lost 18 of 32 calls to provider 503 overload; the counted pass retried 503s (8 calls needed 1–2 retries) and timed only the successful attempt. After-replies were checked with the server's normalisation and `validateContextArtwork`.

## Results

| Measure | Before (imagePrompt) | After (artwork) |
|---|---|---|
| Valid replies | 16 of 16 | 16 of 16 |
| Median / max latency | 2.6 s / 35.1 s | 2.8 s / 29.4 s |
| Mean input / output tokens | 1,624 / 496 | 1,565 / 514 |
| Mean questions / checklist items | 2.13 / 5.56 | 2.31 / 5.75 |

- **Colours:** blue 8, orange 6, red 2; never green, yellow or purple. In the overloaded first pass one reply of eight returned `"brown"`, which the server now replaces with green and a warning.
- **Stamps:** always 3 large, 3 medium and 2 small, and always 2 accents; one reply named 3 and the server kept the first two.
- **Subjects:** fitting and concrete (surfboard, sea turtle, teapot, potter's wheel, train ticket). Some carry writing or symbols: signposts, train tickets, receipts, a medical alert card, a warning sign, a luggage tag, a glaze bottle's label. Emblems are mostly apt; the peanut-allergy replies led with a warning sign and a medical alert card.

## Live image pipeline

The production `performPhrasebookImage` ran on 10 after-replies through OpenRouter (`google/gemini-3.1-flash-lite-image`, provider `google-vertex`) at $0.0337 each. 9 returned valid artwork in 3.1–5.1 s; the first call returned 502 after 4 s, and its failing step was not recorded. Sheets kept the two-ink linocut look; the compass stamp printed the letters N, E, S and W despite the no-text rule.

## Follow-ups

- Colour spread and writing-bearing subjects are prompt questions for the owner; the next prompt edit needs approval and its own before-and-after run.
- The cut-failure rate needs a larger live sample before release.
