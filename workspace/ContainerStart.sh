#!/usr/bin/env sh
set -eu

python -m workspace.database.migrate
exec uvicorn workspace.api.main:app --host 0.0.0.0 --port 8004
