# Workspace service

`UserApp` maps to `app`. External IDs are UUIDs; relational keys are internal bigint IDs.

| Table | Purpose |
| --- | --- |
| `user` | Email, name, stable UUID, and optional OIDC `auth_sub` |
| `app` | Name, owner FK, nullable current-version FK |
| `app_user_instance` | Unique app/user membership; created automatically for the owner |
| `app_invitation` | One-time editor invitation; stores only a SHA-256 token hash and an optional recipient email |
| `capability_grant` | One row per app instance and provider: what the app requested, its `status` (`requested`/`granted`/`revoked`), and the approved connection |
| `integration_connection` | User-owned provider connection; stores an external ID, never credentials |
| `app_version` | Successful version linked to its app and build, with revision and creation date |
| `builds` | Build attempts, including failures, logs, source digest, and status |

Owner instances start with **no capability grants**. Instance membership does not grant source-edit permissions: workspace endpoints remain owner-only. Grant and connection management APIs/runtime enforcement are not implemented. Build-time npm networking remains independently enabled in disposable VMs.

Migration 1 creates the schema from scratch. User email and name are required.

Database settings always load from `workspace/.env`: `db_user`, `db_password`, `db_host`, and `db_name` (`vibesdb` locally). `db_port` defaults to `5432`. Set `db_sslmode=require` for Neon; leave it unset for local Compose. Environment variables override `.env` values. The service can be launched from either the project root or the `workspace/` directory.

## Collaborative Neon databases

Set `BRIDGE_URL` and `BRIDGE_API_TOKEN` on the Workspace service to enable collaborative apps. The Database Bridge owns Neon provisioning and query execution; Workspace stores only the app's Neon project reference and connection URI. Configure `NEON_API_KEY`, `NEON_REGION_ID`, and optionally `NEON_ORG_ID` on the Database Bridge itself.

With the API stopped and `WORKSPACE_ROOT` and `WORKSPACE_API_TOKEN` also configured:

```bash
workspace/.venv/bin/python -m workspace.database.migrate
workspace/.venv/bin/uvicorn workspace.api.main:app --reload --port 8000
```

In ECS, `source/` stays on EFS. Set `WORKSPACE_PUBLISH_DESTINATION` to select
where successful builds go: `s3` (the existing S3/Nginx path), `cloudflare`, or
`local` for development. PostgreSQL records every selected version.

Use http://localhost:8000/docs with the bearer service token and a UUID `X-User-ID`. The API key is the only authorization check; the user ID is retained as metadata and is not used to authorize app access. Do not expose the service token to app users.

First call `PUT /users/me`:

```json
{"email":"you@example.com","name":"Your name"}
```

Then call `PUT /apps/{app_id}` (`CreateUserApp`) with a new UUID:

```json
{"name":"My first app"}
```

`GET /apps/{app_id}` (`GetUserApp`) returns the owner UUID, current version UUID, and current revision. All file and build endpoints use `/apps/{app_id}/...`. `GET /builds/{build_id}` remains unchanged. Successful builds create an app version; activation and rollback update the version pointer. Failed builds create no version.

```bash
workspace/.venv/bin/python -m pytest -q
```

Run the MCP entry point with `MCP_JWT_SECRET` configured:

```bash
workspace/.venv/bin/python -m workspace.mcp.server
```

The MCP endpoint is `http://127.0.0.1:8001/mcp` by default. Set `MCP_PORT` to change it. The workspace API can continue running separately on port 8000.

MCP resolves the JWT subject through `user.auth_sub` and uses the persisted
`user.uuid` as the canonical internal identity. App access is checked against
`app.owner` or `app_user_instance` before any file or build operation.

To install from the service requirements file instead of the repository package:

```bash
workspace/.venv/bin/pip install -r workspace/requirements.txt
```

PostgreSQL integration tests require `WORKSPACE_TEST_DATABASE_URL` pointing to a **disposable** database; they truncate its workspace tables. Without it, these tests are skipped. Real microVM execution requires the Smol runtime and has not been verified in this workspace.

## Smol Cloud builds

Select Smol Cloud with these `workspace/.env` or service environment values:

```dotenv
WORKSPACE_BUILD_TARGET=smol
SMOL_TARGET=cloud
SMOL_CLOUD_TOKEN=smk_your_token
# Optional: SMOL_CLOUD_URL=https://api.smolmachines.com
```

`SMOL_TARGET` defaults to `local`. Cloud credentials are passed only to the
short-lived SDK worker and are never written to build staging files.

For S3, set `WORKSPACE_PUBLISHED_BUILDS_BUCKET`; its prefix defaults to `apps`.

For Cloudflare Workers direct upload, set:

```dotenv
WORKSPACE_PUBLISH_DESTINATION=cloudflare
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_WORKERS_SUBDOMAIN=your-account-subdomain
```

Each app receives a Worker named `forkling-app-<app UUID>`. A successful build
creates an immutable Worker version; activation promotes that version. The
worker serves the static artifact, sends `Access-Control-Allow-Origin: *`, and
does not cache HTML so a new `index.html` cannot reference a stale bundle.

Apply all files in `database/migrations/` through your normal schema process;
the service does not run them automatically. `migration_10.sql` is required for
app sharing.
