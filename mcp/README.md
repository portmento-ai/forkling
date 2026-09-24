# MCP gateway

This service uses OpenID Connect bearer tokens, checks app access in PostgreSQL, then forwards workspace operations to the workspace HTTP API.

Configure `mcp/.env`:

```env
MCP_WORKSPACE_URL=http://127.0.0.1:8000
WORKSPACE_API_TOKEN=your-workspace-service-token
MCP_SQLITE_MANAGER_URL=http://127.0.0.1:8010
BRIDGE_API_TOKEN=your-bridge-service-token
MCP_OAUTH_ISSUER_URL=https://issuer.example.com
MCP_OAUTH_JWKS_URL=https://issuer.example.com/.well-known/jwks.json
MCP_OAUTH_RESOURCE_URL=https://mcp.example.com/mcp
```

Install and run from the repository root:

```bash
workspace/.venv/bin/python -m pip install -r mcp/requirements.txt
workspace/.venv/bin/python mcp/server.py
```

Connect every client to the public MCP endpoint:

```text
https://mcp.example.com/mcp
```

All existing-app tools require an `app_id` argument. The server verifies the bearer token and the user's app access before forwarding the request. Set `MCP_PORT` to change the port.

`create_user_app` is available on the same endpoint. It accepts `name`, then returns a generated `app_id` for the authenticated user.

Call `create_database` before database tools or generated-app `createDb()`
calls. For personal apps, it creates that user's SQLite database. Collaborative
apps receive their shared Neon Postgres database at app creation; this tool
generates the typed `src/database.ts` Kysely helper for either mode.

Use `create_migration(app_id, name, sql)` for every schema change. It creates
the next `forkling/migrations/NNN_name.sql` file, applies it to the development
database, and regenerates the typed helper. `execute_sql` is for data writes;
it rejects schema-changing SQL so migration files remain the source of truth.

The SDK publishes RFC 9728 Protected Resource Metadata at:

```text
https://mcp.example.com/.well-known/oauth-protected-resource/mcp
```

OAuth clients use it to discover the configured authorization server automatically. The client must still have registered credentials, unless the authorization server supports dynamic registration or a Client ID Metadata Document. Legacy MCP clients are served statelessly, so they do not retain an `Mcp-Session-Id` across requests. Modern 2026 clients are sessionless by protocol.

Configure your identity provider to issue RS256 JWT access tokens. Set `MCP_OAUTH_AUDIENCE` only when the provider issues an `aud` claim you want to verify.
