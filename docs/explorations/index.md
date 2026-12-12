---
kind: ledger
status: current
summary: Status of every HTML study in explorations/ — open, adopted into the app, or superseded.
sources: [explorations]
verified: 2026-12-11
statuses: [open, adopted, superseded]
---

# Explorations

One row per study in `explorations/`; the study itself is the record. Removed studies stay in git history. Status lives here, not inside the study. How studies are made: [methodology](methodology.md). Date is the last commit of the study's HTML.

| Date | Status | Description | Details |
|---|---|---|---|
| 2026-12-11 | adopted | Phrasebook initial scroll & header snap: immediate-resistance detent-pop model (Treatment C + standalone zero-inertia [mobile prototype](../../explorations/phrasebook-scroll/DETENT_MOBILE.html)) that separates the collapsing header sheet from the dedicated card scroller, resists light tugs, pops mid-gesture past 56 px, and cancels all residual touch/trackpad inertia. Adopted in `web/app` (`phrasebook-detent.ts`, `content-pane.ts`, `textbook-content.css`); iOS is unchanged. | [study](../../explorations/phrasebook-scroll/PHRASEBOOK_SCROLL.html) |
| 2026-12-11 | adopted | Stamp tile proportions: interactive workbench comparing 1× Diagonal Tessellated Cluster packing (exact SDF contour-to-contour equalization, zero duplicates, tilted diagonal repeat, and 2×2 Voronoi jigsaw cutout blueprint) against Iteration 3 Greedy Silhouette Pack and the shipped 78px Staggered Lattice in the 412px phrasebook header (iteration 4). Adopted at 88 px tallest stamp, 12 px target whitespace, 16° diagonal repeat, natural size contrast, lively ±20° tilts. | [study](../../explorations/stamp-tile-proportions/STAMP_TILE_PROPORTIONS.html) |
| 2026-12-10 | adopted | Stamp color scheme & OKLCH picker: white-paper editorial print-ink OKLCH studio inspired by Penguin phrasebook covers — Expanded (9) default with per-stamp lightness spread (±0.14) and hue swing (±8%), deeper print-chroma accents (≤12% variance), warm-hue lift, and 800-level UI/text chrome (iteration 3). Adopted in `web/app` and shared schema `STAMP_PALETTE`/`ARTWORK_PALETTE`; `/context` still emits the 6 wire color names pending prompt approval, and iOS is unchanged. | [study](../../explorations/stamp-color-picker/STAMP_COLOR_PICKER.html) |
| 2026-10-20 | open | Mascot: three pixel-art character candidates (iteration 4). | [study](../../explorations/mascot/MASCOT_EXPLORATION.html) |
| 2026-09-26 | superseded | Starred access: a Starred tab among a phrasebook's conversation tabs. Replaced by the Starred card and chapter in the phrasebook view. | [study](../../explorations/starred-access/STARRED_ACCESS.html) |
