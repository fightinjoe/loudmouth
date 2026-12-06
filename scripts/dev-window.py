#!/usr/bin/env python3
"""Open a tmux window for a checkout: a shell on the left, the web and API dev servers on the right.

Usage: python3 scripts/dev-window.py [--checkout DIR] [--cwd DIR] [--name NAME] [--session NAME]
                                     [--select] [--timeout SECONDS]

Layout of the new window:
  left half          shell in --cwd (default: the current directory)
  right top quarter  web/app of the checkout, running the web dev server
  right bottom       api/src of the checkout, running the API dev server

The window goes in the caller's tmux session (else `loudmouth`). Unless --name is given, a worktree
folder `loudmouth-XYZ-short-name` names it `Short Name (XYZ)`, with known acronyms in capitals (so
`loudmouth-611-ui-polish` gives `UI Polish (611)`); any other folder gives `<folder>-dev`. A window
with that name already open is left as it is. The servers start
through `scripts/dev-server.py --pane`, which reads the checkout's ports, reuses a server of this
checkout that is already listening (its pane then stays a shell), never stops another process, and
waits until each server is ready. The API starts first, so the web app finds it.

Exit codes: 0 ready, 1 a server failed or is not ready (the window stays open), 2 no tmux session,
64 usage.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import subprocess
import sys


class Failure(RuntimeError):
    def __init__(self, message: str, code: int = 1) -> None:
        super().__init__(message)
        self.code = code


def run(*args: str, check: bool = True) -> str:
    result = subprocess.run(args, capture_output=True, text=True)
    if check and result.returncode:
        raise Failure(f"{' '.join(args)} failed: {result.stderr.strip() or result.returncode}")
    return result.stdout.strip()


ACRONYMS = {"ai", "api", "css", "e2e", "id", "ios", "json", "llm", "pwa", "qa", "ui", "url", "ux"}


def window_name(folder: str) -> str:
    """`loudmouth-611-ui-polish` -> `UI Polish (611)`; other folders -> `<folder>-dev`."""
    match = re.fullmatch(r"loudmouth-(\d{3})-([a-z0-9]+(?:-[a-z0-9]+)*)", folder)
    if not match:
        return f"{folder}-dev"
    words = [w.upper() if w in ACRONYMS else w.capitalize() for w in match.group(2).split("-")]
    return f"{' '.join(words)} ({match.group(1)})"


def tmux_session(requested: str | None) -> str:
    if run("tmux", "list-sessions", check=False) == "":
        raise Failure("no tmux server is running; start tmux first", 2)
    if requested:
        if subprocess.run(["tmux", "has-session", "-t", f"={requested}"], capture_output=True).returncode:
            raise Failure(f"tmux session {requested!r} does not exist", 2)
        return requested
    caller = os.environ.get("TMUX_PANE")
    if caller:
        return run("tmux", "display-message", "-p", "-t", caller, "#{session_name}")
    if subprocess.run(["tmux", "has-session", "-t", "=loudmouth"], capture_output=True).returncode == 0:
        return "loudmouth"
    raise Failure("not inside tmux and there is no 'loudmouth' session; pass --session", 2)


def existing_window(session: str, name: str) -> str | None:
    for line in run("tmux", "list-windows", "-t", f"={session}", "-F", "#{window_id}\t#{window_name}").splitlines():
        window_id, window_name = line.split("\t", 1)
        if window_name == name:
            return window_id
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--checkout", default=".", help="any directory inside the checkout (default: current directory)")
    parser.add_argument("--cwd", default=".", help="folder for the left shell pane (default: current directory)")
    parser.add_argument("--name", help="window name (default: 'Short Name (XYZ)' for a worktree, else <folder>-dev)")
    parser.add_argument("--session", help="tmux session (default: the caller's, else loudmouth)")
    parser.add_argument("--select", action="store_true", help="switch the session to the new window")
    parser.add_argument("--timeout", type=float, default=90, help="seconds to wait for each server (default 90)")
    args = parser.parse_args()

    root = Path(run("git", "-C", args.checkout, "rev-parse", "--show-toplevel")).resolve()
    cwd = Path(args.cwd).resolve()
    if not cwd.is_dir():
        raise Failure(f"--cwd {cwd} is not a directory", 64)
    web_dir, api_dir = root / "web/app", root / "api/src"
    for directory in (web_dir, api_dir):
        if not directory.is_dir():
            raise Failure(f"{directory} does not exist; is {root} a HatchPhrase checkout?")

    session = tmux_session(args.session)
    name = args.name or window_name(root.name)
    if window := existing_window(session, name):
        print(f"Window {session}:{name} ({window}) is already open; nothing changed.")
        print(f"To rebuild it, close it first: tmux kill-window -t {window}")
        return 0

    window, left = run(
        "tmux", "new-window", "-d", "-t", f"={session}:", "-n", name, "-c", str(cwd),
        "-P", "-F", "#{window_id}\t#{pane_id}",
    ).split("\t")
    web = run("tmux", "split-window", "-h", "-d", "-l", "50%", "-t", left, "-c", str(web_dir), "-P", "-F", "#{pane_id}")
    api = run("tmux", "split-window", "-v", "-d", "-l", "50%", "-t", web, "-c", str(api_dir), "-P", "-F", "#{pane_id}")
    run("tmux", "select-pane", "-t", left)
    print(f"Opened window {session}:{name} ({window}): shell {left} in {cwd}, web {web}, API {api}.")

    script = Path(__file__).resolve().parent / "dev-server.py"
    failed = []
    for kind, pane in (("api", api), ("web", web)):
        print(f"\n== {kind}", flush=True)
        result = subprocess.run(
            [sys.executable, str(script), kind, "--checkout", str(root), "--pane", pane, "--timeout", f"{args.timeout:g}"]
        )
        if result.returncode:
            failed.append(kind)

    if args.select:
        run("tmux", "select-window", "-t", window)
    print()
    if failed:
        print(f"dev-window: {' and '.join(failed)} not ready; the window stays open. Fix the cause shown above and run the "
              f"server again in its pane, or close the window (tmux kill-window -t {window}) and rerun.", file=sys.stderr)
        return 1
    print(f"Ready: window {session}:{name}. Ctrl-C in a server pane stops that server; "
          f"tmux kill-window -t {window} closes the window and both servers.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Failure as failure:
        print(f"dev-window: {failure}", file=sys.stderr)
        raise SystemExit(failure.code)
