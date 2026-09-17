#!/usr/bin/env bash
set -euo pipefail

BRIDGE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$BRIDGE_DIR/.." && pwd)"

if [[ -f "$BRIDGE_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$BRIDGE_DIR/.env"
  set +a
fi

: "${SQLITE_MANAGER_API_TOKEN:?Set SQLITE_MANAGER_API_TOKEN in bridge/.env or your shell.}"
export SQLITE_MANAGER_ROOT="${SQLITE_MANAGER_ROOT:-$BRIDGE_DIR/.sqlite-data}"

PYTHON="${BRIDGE_PYTHON:-$REPO_DIR/workspace/.venv/bin/python}"
if [[ ! -x "$PYTHON" ]]; then
  PYTHON="${BRIDGE_PYTHON:-python3}"
fi

cd "$REPO_DIR"
args=(bridge.main:app --host "${BRIDGE_HOST:-127.0.0.1}" --port "${BRIDGE_PORT:-8010}")
if [[ "${BRIDGE_RELOAD:-true}" == "true" ]]; then
  args+=(--reload)
fi
exec "$PYTHON" -m uvicorn "${args[@]}"
