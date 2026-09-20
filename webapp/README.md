# Forkling web app

The app URL is `/apps/<app_id>`. It renders the active generated app from the
persisted `app.live_url` inside a sandboxed iframe.

The iframe announces when its SDK runtime is ready. The parent then transfers a
`MessagePort`, and waits for the iframe to acknowledge the connection before
accepting bridge requests. The SDK uses only that port; it never receives a
service token, app ID, or user ID. The parent keeps the app ID from
`/apps/<app_id>` and forwards an integration execution to its authenticated
Bridge route.

```js
port.postMessage({
  type: "forkling:bridge:request",
  id: crypto.randomUUID(),
  method: "integrations.execute",
  params: { provider: "slack", action: "send_message", input: { channel: "C123", text: "Hello" } },
});
```

Generated apps use `integrations.execute(provider, action, input)`. The parent
keeps that RPC pending when a connection or permission is needed, presents the
Forkling-owned overlay, and resumes the same request after the user completes
OAuth or approves access. The Next execution route maps `provider.action` to
an enabled registry implementation, then invokes its Composio tool with the
selected connected account.

Configure from `.env.example`. The server-only Bridge reads the Clerk subject,
finds `user.auth_sub` in PostgreSQL, and uses that database UUID with Composio.
Neither the iframe nor the SDK receives a database URL, Composio API key, user
UUID, app ID, or access token.
