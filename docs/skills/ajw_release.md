---
kind: skill
status: current
summary: Release a commit to staging and then production by running api/scripts/release.js in a tmux pane, waiting on its completion signal, then doing the browser acceptance and recording the release.
sources: [api/scripts/release.js, api/scripts/verify-deployment.js, api/scripts/staging-acceptance.js, scripts/tmux-server.sh]
verified: 2026-12-11
---

# Release

Use when the owner asks to release, deploy or ship the API or web to staging or production. The procedure, its gates and rollback are owned by [releasing](../api/deployment.md#releasing); this page is how an agent drives it.

Supporting scripts: `api/scripts/release.js` (runs the release, asks the operator to confirm, records state, signals when it exits), `api/scripts/staging-acceptance.js` (the scripted staging acceptance) and `scripts/tmux-server.sh` (opens the pane).

## Before starting

- **Authorization.** The owner's request starts the release. The owner authorizes each deployment by typing the environment's name in the release pane. Never type it for them, and never send keys to the release pane.
- **Checkout.** Release from a clean checkout of a commit on `origin/main`, normally the main checkout after the work is merged, never a feature worktree with unmerged changes. The script refuses anything else. Its state is kept per checkout, in `api/tmp/releases/`, so run staging and production from the same checkout.
- **Settings.** `api/.env.staging` and `api/.env.production` must exist in that checkout ([operator settings](../api/deployment.md#operator-settings)). If one is missing, the environment is not set up: stop and point the owner to [environment setup](../api/environment-setup.md).

## Run one environment

From the checkout's root, with `ENV` as `staging` or `production`:

```bash
channel="release-$(git rev-parse --short HEAD)-$ENV-$(date +%s)"
scripts/tmux-server.sh api node scripts/release.js "$ENV" --signal "$channel"
```

During the Antsy Aphid alpha, pass `--auto-accept` before `--signal` (owner, 2026-12-10; [automatic acceptance](../api/deployment.md#releasing)): `node scripts/release.js "$ENV" --auto-accept --signal "$channel"`. Staging then runs its own smoke test and records acceptance; production records it once verified. Skip the browser acceptance and the scripted staging run below unless the API changed since the last full run or the owner asks for them.

`tmux-server.sh` prints the pane id. Tell the owner which pane it is and that it will ask them to type the environment's name. Then wait for the script to finish: run `tmux wait-for "$channel"` as a background job with no timeout and end the turn. Do not poll the pane: a deployment takes several minutes and waiting for the web build up to 15 more. The script signals the channel however it exits, including on failure or Ctrl-C, and tmux remembers a signal sent before anyone waits.

When the wait returns, read `node api/scripts/release.js status`. `lastRun` holds the environment, the step it reached, `ok` and a message; `environments.<env>` holds the project, the replaced and new revision and gateway config, the web URL and timestamps. For detail, read the pane with `tmux capture-pane -p -t <pane> -S -80`.

Exit 2 from `tmux-server.sh` means there is no tmux pane to use: ask the owner to run `node scripts/release.js <env>` from `api/` in their own terminal, and continue when they report that it finished.

## After it finishes

- **Failed** (`lastRun.ok` is false): report the step, the message and the pane's last lines. If the pane printed rollback commands or says admission is paused, pass them on. Do not roll back, resume or retry without the owner's decision.
- **Staging succeeded:** run the [scripted staging acceptance](../api/admission-control.md#staging-acceptance-run) first. Show the owner `scripts/deploy-env.sh staging node scripts/staging-acceptance.js plan` (from `api/`), then set a new `channel` as for the release and start the run in a pane: `scripts/tmux-server.sh api bash -c "scripts/deploy-env.sh staging node scripts/staging-acceptance.js run; tmux wait-for -S $channel"`. The owner types `staging` in the pane; never pass `--yes` unless the owner tells you to. Wait for the channel as above, then read `node scripts/staging-acceptance.js report` and report its failed checks. The owner starts the 6 to 8 hour `window` the same way when the launch gate needs it, and runs `confirm-alert` when the forced alert arrives. Do not reconcile, resume or retry after a failure without the owner's decision.
- **Succeeded:** do the acceptance on `environments.<env>.webUrl` with the `/browse` skill: create a phrasebook, which calls `/context`, `/phrasebook`, `/phrasebook-title` and `/phrasebook-image`, and open a phrase breakdown (`/phrase-breakdown`). These are real paid requests in that environment, covered by the release request. If the automated browser is refused by App Check, ask the owner to do the acceptance on their own browser or device and report back; never register a debug token in production. When every route works, record it from `api/`: `node scripts/release.js accept <env> --notes "<what was checked>"`. A failed staging acceptance stops the release; report it.
- **Auto-accepted** (`--auto-accept`, `environments.<env>.autoAccepted`): report it. A staging smoke failure ends with `lastRun.ok` false and staging live but unaccepted: read `node scripts/staging-acceptance.js report` (from `api/`) and report its failed checks.
- **Staging accepted:** report to the owner and ask whether to release production now. When they agree, run the production environment the same way.
- **Production accepted:** add the release to the [results ledger](../evals/results.md) with a record written from `release.js status` (commit, revisions, gateway configs, timestamps, acceptance notes for both environments). Update [Production](../api/deployment.md#production) and any todo rows the release completes, then run `node scripts/check-docs.mjs`.
