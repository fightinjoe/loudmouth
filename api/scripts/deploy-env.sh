#!/usr/bin/env bash
# Runs one operator command with exactly one environment's deployment settings from
# api/.env.<environment>. The file replaces the caller's environment rather than adding
# to it, so a development shell's GCP_PROJECT_ID, backend selectors or emulator hosts
# cannot leak into a deployment. Only shell basics and gcloud's CLOUDSDK_* settings pass.
set -euo pipefail

usage() { echo 'Usage: scripts/deploy-env.sh staging|production COMMAND [ARGS...]' >&2; exit 64; }
ENV_NAME="${1:-}"
case "$ENV_NAME" in staging|production) ;; *) usage ;; esac
shift
(( $# )) || usage
FILE="$(cd "$(dirname "$0")/.." && pwd)/.env.$ENV_NAME"
[[ -f "$FILE" ]] || { echo "Missing $FILE: copy api/.env.deploy.example and fill it in" >&2; exit 1; }

PASS=()
for KEY in HOME PATH USER LOGNAME SHELL TERM TMPDIR LANG LC_ALL SSH_AUTH_SOCK $(compgen -e | grep -E '^CLOUDSDK_PYTHON' || true); do
  if [[ -n "${!KEY:-}" ]]; then PASS+=("$KEY=${!KEY}"); fi
done
# shellcheck disable=SC2016 # Expanded by the inner shell.
exec env -i "${PASS[@]}" bash -c '
  set -euo pipefail
  set -a; . "$1"; set +a
  [[ "${PROTECTION_ENV:-}" == "$0" ]] || { echo "$1 must set PROTECTION_ENV=$0" >&2; exit 1; }
  # Bill API quota to this project for both Node client libraries (ADC) and gcloud CLI,
  # so gcloud does not fall back to Google'\''s shared OAuth client quota pool.
  if [[ -n "${GCP_PROJECT_ID:-}" ]]; then
    export GOOGLE_CLOUD_QUOTA_PROJECT="$GCP_PROJECT_ID"
    export CLOUDSDK_BILLING_QUOTA_PROJECT="$GCP_PROJECT_ID"
  fi
  # A file that sets CLOUDSDK_CONFIG uses that gcloud login for gcloud and, through this
  # path, for every Node client library (some versions ignore CLOUDSDK_CONFIG).
  if [[ -n "${CLOUDSDK_CONFIG:-}" ]]; then
    export GOOGLE_APPLICATION_CREDENTIALS="$CLOUDSDK_CONFIG/application_default_credentials.json"
  else
    unset CLOUDSDK_CONFIG
  fi
  shift
  exec "$@"' "$ENV_NAME" "$FILE" "$@"
