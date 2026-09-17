#!/usr/bin/env bash
set -euo pipefail

export AWS_PROFILE=portmento
export AWS_REGION=ap-southeast-2

PROJECT_ROOT="$(dirname "$0")/.."
source "$PROJECT_ROOT/workspace/.venv/bin/activate"
cd "$PROJECT_ROOT"

exec uvicorn workspace.api.main:app \
  --host 0.0.0.0 \
  --port "${PORT:-8004}" \
  --reload \
  --log-level "${LOG_LEVEL:-debug}"
