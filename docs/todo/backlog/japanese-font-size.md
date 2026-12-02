---
kind: record
status: current
summary: "Shrink the web bundle: load the Noto Sans JP font rules only when Japanese content shows, and drop unused font fallbacks."
verified: 2026-12-02
---

# Load the Japanese font only when Japanese is used

Part of the [backlog](../backlog.md).

- **What:** Since 2026-12-02 the web app bundles its fonts (`web/app/src/styles/fonts.css`, imported first by `app.css`). Noto Sans JP brings 124 `@font-face` rules per weight, each with a long `unicode-range` list, for 3 weights; they are compiled into the main CSS on every page. The font files load only when Japanese text shows, but the rules alone are about 94 KB of the 144 KB compressed main CSS, and the Japanese `.woff2` and `.woff` files make up most of the 25 MB build. Options to compare: load the Noto Sans JP rules as a separate stylesheet only when a Japanese phrasebook, card or language choice shows; rely on system Japanese fonts (for example Hiragino on iOS) and drop Noto Sans JP; drop the `.woff` fallbacks, which every supported browser can do without. Keep the rule that no page load contacts a third-party font service.
- **Why:** Owner request, 2026-12-02, after the fonts moved from Google Fonts to the app's own origin so that the privacy notice holds (`web/app/public/privacy.html`). `--font-family`, `--font-family-manrope` and `--font-family-condensed` in `web/app/src/styles/variables.css` all list Noto Sans JP as the fallback, so its rules are needed wherever Japanese text can show.
- **Done when:** The main CSS has no Noto Sans JP rules for a person who never shows Japanese, Japanese text still renders in the chosen font, `web/app/e2e/privacy-and-fonts.spec.js` still passes, and [web development](../../web/development.md#build) states the font loading.
