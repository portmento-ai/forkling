# Forkling webapp

## Purpose

This Next.js app is Forkling's trusted host for user-created applications. It authenticates the user, checks app access, embeds the deployed app in a sandboxed cross-origin iframe, and provides controlled database and integration capabilities through a parent-owned bridge.

Generated apps may be opened directly, but database and integration features require this webapp because the iframe never receives backend credentials or trusted identity data.

## Main flow

1. `/apps/[appId]` authenticates the user with Clerk and loads the app from the platform database.
2. The page embeds the app's `liveUrl` in a sandboxed iframe.
3. The iframe and parent establish a `MessageChannel` using the readiness handshake documented in `/docs/iframe-load-behavior.md`.
4. The iframe sends capability requests over the transferred port.
5. Database calls go directly to Bridge with the user's Clerk token; Bridge validates app access. Integration calls still use authenticated Next.js route handlers.

The handshake is:

```text
iframe: forkling:bridge:ready
parent: forkling:bridge:connect + MessagePort
iframe: forkling:bridge:connected
```

Do not send bridge traffic before `connected`. Treat iframe reloads and navigation as new sessions and discard stale ports.

## Security boundary

- Treat every iframe message and RPC payload as untrusted input.
- Verify the message source is the current iframe window and use the observed, expected iframe origin.
- Keep app IDs, user IDs, database URLs, API tokens, service tokens, and provider credentials in the parent or server.
- Never expose secrets through iframe URLs, messages, HTML, or `NEXT_PUBLIC_*` variables.
- Authenticate and authorize at the service handling every request; Bridge validates Clerk tokens and app access for database calls. Do not trust identity or ownership claims supplied by the iframe.
- Preserve the iframe sandbox and the explicit capability boundary when changing embed behavior.
- Keep modules under `src/lib/server` server-only.

## Important paths

- `src/app/apps/[appId]/page.tsx` — authenticated app entry point.
- `src/components/PrototypeAppSandbox.tsx` — active iframe host and bridge implementation.
- `src/app/bridge/apps/[appId]/` — authenticated integration endpoints and transitional database proxy routes.
- `src/lib/database-bridge.ts` — browser-to-Bridge database client.
- `src/lib/server/appDatabase.ts` — user and app access resolution.
- `src/lib/server/sqliteDatabase.ts` and `neonDatabase.ts` — database backends.
- `src/lib/server/integrations.ts` — integration and Composio operations.
- `src/proxy.ts` — Clerk middleware setup.
- `components.json` — shadcn configuration for this app.
- `/docs/iframe-load-behavior.md` — handshake, retry, reload, and debugging behavior.

`PrototypeAppSandbox.tsx` is the current implementation. Check call sites before changing similarly named sandbox components.

## Configuration

Local configuration belongs in `webapp/.env`; keep the committed variable names and documentation in `webapp/.env.example`. Common settings cover Clerk, `DATABASE_URL`, the SQLite manager, Composio, and the published-app origin. Do not commit populated environment files.

The repository-level `docker-compose.yml` supplies local backing services. The developer log panel is a separate root project and should remain outside `webapp`.

## Working here

- Run commands from `webapp` unless a repository-level task says otherwise.
- Use the `@/*` alias for modules under `src`.
- Keep browser components and server-only code separated across the existing boundaries.
- Update `/docs/iframe-load-behavior.md` when handshake or iframe lifecycle behavior changes.
- Use the existing route handlers and access-resolution helpers instead of adding alternate trust paths.

Useful commands:

```bash
npm run dev
npm run lint
npm run build
```


<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
