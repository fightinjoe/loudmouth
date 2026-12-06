---
kind: skill
status: current
summary: Open a tmux window for a checkout with a shell on the left and the web and API dev servers on the right, and verify both.
sources: [scripts/dev-window.py, scripts/dev-server.py]
verified: 2026-12-01
---

# Open a dev window

Use when the user asks for a dev window or a dev layout: one tmux window with a shell and both dev servers of the current checkout or worktree. It applies the server rules in [`AGENTS.md`](../../AGENTS.md#local-servers).

Supporting scripts: `scripts/dev-window.py` (builds the window) and `scripts/dev-server.py` (starts, reuses and verifies each server in its pane).

## Run

```text
python3 scripts/dev-window.py [--checkout <dir>] [--cwd <dir>] [--name <name>] [--session <name>] [--select]
```

Run it from the session's working folder. The defaults use that folder for both the checkout and the shell pane. The script:

1. Finds the checkout root with `git rev-parse --show-toplevel`.
2. Picks the tmux session: `--session`, else the caller's, else `loudmouth`. Exit 2 means there is no tmux session to use.
3. Names the window `--name`, else from the checkout folder. A worktree folder `loudmouth-XYZ-short-name` gives `Short Name (XYZ)`: each word is capitalized, and known acronyms such as `ui` and `api` are in capitals (the `ACRONYMS` set in the script). For example, `loudmouth-611-ui-polish` gives `UI Polish (611)`. Any other folder, such as the main checkout, gives `<folder>-dev`. A window with that name already open is left unchanged.
4. Opens the window in the background with this layout:

   | Pane | Size | Folder | Runs |
   |---|---|---|---|
   | Left | 1/2 | `--cwd` (default: the current folder) | shell |
   | Right top | 1/4 | `web/app` | web dev server |
   | Right bottom | 1/4 | `api/src` | API dev server |

5. Starts the API, then the web app, with `scripts/dev-server.py <kind> --pane <pane>`. As in [`/ajw_start_api_server`](ajw_start_api_server.md) and [`/ajw_start_web_server`](ajw_start_web_server.md), the ports come from the checkout's own settings. A server of this checkout that is already listening is reused, and its pane stays a shell. A port held by another process is an error and is never stopped.

`--select` also switches the session to the new window. Without it, the attached terminal keeps its current window.

Exit 0 means both servers are ready. Exit 1 means one is not: the window stays open, and the output gives the cause and the pane's last lines. Fix the cause as the start skills describe, then run the server again in its pane, or close the window and rerun.

## Then

Report the window name, the URLs that `dev-server.py` printed and any note. Ctrl-C in a server pane stops that server. `tmux kill-window -t <window>` closes the window and both servers. `/finalize_worktree` stops worktree servers.
