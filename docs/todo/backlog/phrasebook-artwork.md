---
kind: record
status: current
summary: Tiled rubber-stamp background artwork for each phrasebook and a per-phrasebook base and accent colour.
verified: 2026-12-08
---

# Phrasebook stamp background and colours

Part of the [backlog](../backlog.md).

- **What:** each phrasebook gets a background of 8 rubber stamps that repeat in a lattice, coloured with a base and an accent colour that persist with the phrasebook and that the learner can change. Owner decisions, 2026-12-07 and 2026-12-08:
  - **Generation:** `/context` plans the artwork: one base colour from six and 8 stamp subjects with sizes and 1–2 accent parts, the first used as the icon. `/phrasebook-image` draws them as one sheet in two rows of four, in two inks (black base, red accent), with `google/gemini-3.1-flash-lite-image`, which beat `black-forest-labs/flux.2-klein-4b` on style and line-weight consistency.
  - **Server:** cuts the sheet into stamps, separates the two inks, rotates each stamp slightly and returns one sprite of base and accent masks plus a layout (per-stamp sprite position, rotation and base-colour shift, the emblem and the lattice).
  - **Clients:** the phrasebook header tiles the stamps so the tallest is 100 CSS px or points on a phone (60 px is too small); the lattice repeats exactly, with odd rows shifted half a cell to hide the seams. The library thumbnail shows the emblem stamp alone. Pending, failed and missing artwork keep the frog paper; phrasebooks saved before the change keep their watercolor cover.
  - **Per stamp, never per instance:** fixed rotation, fixed accent, and a base colour shifted by up to 5% hue and 5% lightness.
  - **Colours:** six bases (red, orange, yellow, green, blue, purple) at the lightness and chroma of the approved green; each accent sits 16% of the hue circle below its base at the lightness and chroma of the approved yellow accent (`ARTWORK_PALETTE` in `api/src/schema/index.ts`). Tints of a base, if added, are computed by the server.
  - **Accent amount:** set by the accent wording; whole-subject accents (a red macaw, a red hibiscus) read well with near accents.
- **Why:** owner request, 2026-11-12. The 16:9 watercolor cover read as AI-generated, and every phrasebook's interface uses the default green (`--phrasebook-accent` in `web/app/src/styles/textbook.css`).
- **Status (2026-12-08):** built in the API, web and iOS apps on the feature branch, not deployed; the `/context` prompt change passed its [before-and-after evaluation](../../evals/results/2026-12-08-context-artwork-prompt.md). Release needs `IMAGE_RESERVE_MICROS` raised to 42,500 in each environment ([environment setup](../../api/environment-setup.md)). Tooling: `api/evals/scripts/eval-stamp-sheet.js` and `stamp-preview.js` ([evaluation](../../evals/index.md); [first results](../../evals/results/2026-12-08-stamp-sheet-models.md)).
- **Open questions:** the learner's colour picker; whether the artwork colour also sets `--phrasebook-accent`; colours cluster on blue and orange; subjects that carry writing (signs, tickets, cards); the live cut-failure rate (1 of 10 so far); a check on iOS Safari and a device; organic placement inside the repeating unit.
- **Done when:** each phrasebook has its own tiled stamp background and stored colours that the learner can change, released to production; existing phrasebooks keep working.
