---
kind: record
status: current
summary: "Stamp-sheet generation 2026-12-07/08 for the Costa Rica seed: Gemini 3.1 Flash Lite Image beat Flux 2 Klein 4B on style and line-weight consistency; prompt v2 removed stray specks but not whole-subject accents; the largest stamp reads well at 100 CSS px on a phone."
verified: 2026-12-08
---

# Stamp-sheet models and prompt v2

On 2026-12-07 and 2026-12-08 the [phrasebook stamp background](../../todo/backlog/phrasebook-artwork.md) direction was tested on one seed, "surf vacation in Costa Rica", with hand-picked subjects in `api/evals/fixtures/stamp-sheets.json` standing in for `/context`. `api/evals/scripts/eval-stamp-sheet.js` made 3 OpenRouter calls for $0.0824 in total; `stamp-preview.js` cut the sheets and the owner judged the preview on a phone. Sheets and previews are in ignored local directories.

**Outcome:** informational. `google/gemini-3.1-flash-lite-image` is the model to continue with; Flux is dropped.

## Results

| Run | Model | Time | Cost | Observed |
|---|---|---|---|---|
| v1 | `google/gemini-3.1-flash-lite-image` | 4.1 s | $0.0337 | JPEG 1376×768 (4:2:0 chroma). Clean two rows of four, one consistent linocut style and line weight, accent only on the macaw and hibiscus. Off-white uneven paper (median 243); 15 stray specks, all removed by the cutter. |
| v1 | `black-forest-labs/flux.2-klein-4b` | 4.2 s | $0.0150 | PNG 1824×1024. Clean layout, but four stamps rendered as fine-hatched engravings next to bold linocuts, and a third colour (slate-blue wing). |
| v2 | `google/gemini-3.1-flash-lite-image` | 5.2 s | $0.0337 | Pure white paper, no stray specks, bolder shapes. Accent still covers the whole macaw (56%) and hibiscus (98%): the accent wording, not the "small part" rule, decides its area. |

## Findings

- **Size:** the largest stamp at 100 CSS px is right on a phone; 60 px is too small.
- **Accent:** whole-subject accents read well with a near accent hue (green with yellow or blue), so the accent wording stays as it is.
- **JPEG:** the Gemini route returns JPEG with half-resolution colour, so accent edges are softer than base edges. Whether OpenRouter can return PNG for this model is unchecked.
- **Not yet tested:** other seeds, repeat samples of one seed, organic placement inside the repeating unit.
