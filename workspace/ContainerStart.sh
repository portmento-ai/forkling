#!/usr/bin/env sh
exec uvicorn workspace.api.main:app --host 0.0.0.0 --port 8004
