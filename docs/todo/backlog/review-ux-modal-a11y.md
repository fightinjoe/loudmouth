---
kind: record
status: current
summary: Improve starred-card Review UX (readingDisplay, keyboard/button nav, non-destructive reveal) and add Escape/dialog/focus-trap accessibility to action bottom sheets.
verified: 2026-12-10
---

# Review UX and modal sheet accessibility

Part of the [backlog](../backlog.md).

- **What:** In web/app/src/components/review-panel.ts, honor deck.readingDisplay (native ruby vs romanization), add keyboard arrow and button prev/next controls alongside swipe, and update review/toggle-reveal to toggle data-revealed via setRevealAppearance without swapping innerHTML. In web/app/src/components/bottom-sheet.ts and web/app/src/components/json-panel.ts, add role='dialog', aria-modal='true', Escape dismissal, focus trapping and focus restoration matching details-pane.ts.
- **Why:** Owner request on 2026-12-10 during adversarial review to capture Review UX and modal sheet accessibility gaps for a dedicated pass.
- **Done when:** Review honors readingDisplay, supports keyboard/button navigation and non-destructive reveal, action sheets trap focus and close on Escape, and web/app unit and Storybook a11y tests pass.
