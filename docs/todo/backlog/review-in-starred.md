---
kind: record
status: current
summary: Move the Review starred cards button from the phrasebook landing into Starred; done, it now heads the Starred tab.
verified: 2026-12-04
---

# Review starred cards only from Starred

Part of the [backlog](../backlog.md).

- **What:** remove the **Review starred cards** tray from the phrasebook landing and offer it only inside Starred.
- **Why:** owner report from using the app, 2026-11-13: the button should only be on the Starred pane.
- **Resolution (2026-12-04):** the landing tray is gone. **Review starred cards** sits at the top of the Starred tab (`renderPage` in `web/app/src/panes/content-pane-render.ts`) and reviews every starred card in saved entry order. The Starred tab exists while the phrasebook has stars; an emptied Starred tab kept open shows the button disabled. See [Review](../../design.md#review).
