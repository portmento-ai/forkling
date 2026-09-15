#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(dirname "$0")/.."
source "$PROJECT_ROOT/workspace/.venv/bin/activate"
cd "$PROJECT_ROOT"

exec uvicorn workspace.api.main:app \
  --host 0.0.0.0 \
  --port "${PORT:-8004}" \
  --reload \
  --log-level "${LOG_LEVEL:-debug}"
