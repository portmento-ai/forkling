# Forkling web app

The app URL is `/apps/<app_id>`. It renders the active generated app from
`NEXT_PUBLIC_PUBLISHED_APPS_BASE_URL/<app_id>/` inside a sandboxed iframe.

The parent receives this message from the iframe:

```js
window.parent.postMessage({
  type: "bridge:integrations.require",
  requestId: crypto.randomUUID(),
  provider: "notion",
}, "*");
```

It replies to the iframe with `bridge:integrations.result`. Its `result.status`
is `ready`, `permission_required`, or `connection_required`.

Configure from `.env.example`. `WORKSPACE_API_TOKEN` remains server-only.
The bridge derives the Workspace user UUID from the signed-in Clerk subject,
using the same issuer and UUIDv5 scheme as MCP. Set `CLERK_OIDC_ISSUER_URL` to
the exact `MCP_OAUTH_ISSUER_URL` value.
