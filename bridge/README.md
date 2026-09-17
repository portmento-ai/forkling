# Forkling SQLite manager

Private data-plane service for personal Forkling apps. It stores one SQLite
file per `{app_id, user_id}` beneath `SQLITE_MANAGER_ROOT` and accepts requests
only from the trusted Bridge with `SQLITE_MANAGER_API_TOKEN`.

```bash
SQLITE_MANAGER_API_TOKEN=local-dev-token \
SQLITE_MANAGER_ROOT=.sqlite-data \
workspace/.venv/bin/python -m uvicorn bridge.main:app --port 8010
```

The trusted Next.js service needs:

```env
SQLITE_MANAGER_URL=http://127.0.0.1:8010
SQLITE_MANAGER_API_TOKEN=local-dev-token
```

Generated iframes do not receive either value. They send compiled Kysely SQL
through their MessagePort; the trusted parent resolves the Clerk user and app,
then calls this service.

The MCP gateway also uses this service for `query_database`, `execute_sql`, and
`pull_database_schema`. It creates each personal database explicitly with
`create_database`; SQL calls never create a database as a side effect. Configure
it with the same token plus:

```env
MCP_SQLITE_MANAGER_URL=http://127.0.0.1:8010
SQLITE_MANAGER_API_TOKEN=local-dev-token
```

Read queries accept `SELECT` and `EXPLAIN` only. Writes use one transaction by
default, have a 90-second SQLite execution limit, and return up to 10,000 rows.
