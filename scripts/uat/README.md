# Ad-hoc local UAT

This runner makes real calls to the locally exposed MCP endpoint using two interactively authenticated UAT identities. It creates real development apps, databases, builds, and correlation IDs, then leaves them in place for inspection.

Copy `.env.example` to `.env` and configure a Clerk OAuth application with **Device Authorization Grant** enabled. Set `UAT_OAUTH_CLIENT_TYPE=public` for a public OAuth application and leave the secret unset. For a confidential app, set `UAT_OAUTH_CLIENT_TYPE=confidential` and provide its current client secret. `auto` tries the confidential form first, then retries as public only when Clerk rejects that secret. Request only the Clerk OAuth scopes your test client needs; `offline_access` enables refresh tokens. The runner opens Clerk's verification page for your normal account first; that account owns the created test apps. It then asks you to sign out and authorize a separate account with no access to those apps for the denial checks. Both tokens must have a stable `sub` claim. MCP maps the subject to its user record.

The first successful login creates `scripts/uat/.tokens.json` with mode `0600`. Subsequent runs reuse an unexpired access token or refresh it automatically. Delete that file to force interactive login again, or set `UAT_TOKEN_CACHE_FILE` to use a different local path.

Start the development stack, then run:

```bash
uv run --project scripts python scripts/uat/run.py
```

Use `--skip-build` when you do not want to invoke the real build and publish path, or `--skip-shared` when Neon provisioning is unavailable locally.

The runner covers MCP-owned app creation, file editing, personal and collaborative database operations, catalog search, build/publish, and access-denial checks. It does not create an integration connection: that flow deliberately lives in the authenticated Webapp/Composio OAuth boundary and MCP does not expose a tool that bypasses it.

Every run prints its app IDs and `correlation_id`. It also writes a live report to `scripts/uat/reports/latest.json`. Open **UAT checks** in the local dev panel to see each base-path check pass or fail as it runs, then open its correlated logs when a check needs debugging.
