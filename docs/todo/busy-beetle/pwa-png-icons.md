---
kind: record
status: current
summary: Create raster PNG app icons (192x192, 512x512, apple-touch-icon) replacing the temporary 🐣 SVG placeholder.
verified: 2026-12-10
---

# Create PNG app icons for PWA and Apple

Part of [Launch: Busy Beetle](../busy-beetle.md).

- **What:** Design and add raster 192x192 and 512x512 PNG app icons (plus apple-touch-icon) under web/app/public/, register them in web/app/vite.config.js manifest.icons and web/app/index.html, and replace the temporary 🐣 SVG placeholder in web/app/public/icon.svg.
- **Why:** Owner decision on 2026-12-10: Chromium PWA installability requires 192x192 and 512x512 PNG icons and iOS ignores SVG manifest icons; 🐣 SVG is a temporary stand-in until brand icons are ready.
- **Done when:** 192x192, 512x512 and apple-touch-icon PNGs are served, referenced in web/app/vite.config.js and web/app/index.html, and PWA installability passes in Chromium and iOS Safari.
