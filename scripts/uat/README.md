# Ad-hoc local UAT

This runner makes real calls to the locally exposed MCP endpoint using two OAuth client-credentials identities. It creates real development apps, databases, builds, and correlation IDs, then leaves them in place for inspection.

Copy `.env.example` to `.env` and supply a dedicated UAT owner client plus a separate outsider client. Both issued tokens must have a stable `sub` claim and the `workspace:access` scope. MCP maps the subject to its user record, so a client-credentials identity becomes the UAT test user.

Start the development stack, then run:

```bash
uv run --project scripts python scripts/uat/run.py
```

Use `--skip-build` when you do not want to invoke the real build and publish path, or `--skip-shared` when Neon provisioning is unavailable locally.

The runner covers MCP-owned app creation, file editing, personal and collaborative database operations, catalog search, build/publish, and outsider denial. It does not create an integration connection: that flow deliberately lives in the authenticated Webapp/Composio OAuth boundary and MCP does not expose a tool that bypasses it.

Every run prints its app IDs and `correlation_id`. Search the local dev log panel with the correlation ID to trace the calls across MCP, Workspace, and Bridge.
