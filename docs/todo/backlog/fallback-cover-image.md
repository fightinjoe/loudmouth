---
kind: record
status: current
summary: Designed default background image shown when a phrasebook's generated cover fails.
verified: 2026-11-27
---

# Fallback phrasebook cover image

Part of the [backlog](../backlog.md).

- **What:** create a designed default background image and show it when a phrasebook's generated cover fails (illustration state `failed`): on the phrasebook landing (`renderIllustration` in `web/app/src/panes/content-pane-render.ts`) and on the library tile thumbnail (`.nav-book-thumbnail` in `web/app/src/styles/textbook-navigation.css`). Related but separate: the per-phrasebook [tile generator and color picker](phrasebook-artwork.md).
- **Why:** owner request, 2026-11-27: a failed cover should for now show no error, and mid-term the app should use a default image. Today a failed [`/phrasebook-image`](../../api/phrasebook-image.md) call is silent, and missing, pending and failed covers all show the shared repeating frog paper (`web/app/public/textbook/frogs.png`), which is a texture rather than a cover.
- **Open questions:** whether pending and missing covers also use the fallback image or keep the frog paper; whether it is one image or a set (for example per language).
- **Done when:** a failed cover shows the fallback image on the phrasebook landing and the library tile, and the [phrasebook view](../../design.md#phrasebook-view) section of the design page describes it.
