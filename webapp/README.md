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

Configure `NEXT_PUBLIC_DATABASE_BRIDGE_URL` with the public Database Bridge
origin. The browser sends its Clerk token to Bridge; Bridge validates the token,
checks app access, and resolves the private database location itself.
Neither the iframe nor the SDK receives a database URL, Composio API key, user
UUID, app ID, or access token.

## App sharing

App owners can create a single-use link or an email invitation from the Share
item in the app dock. Invitations expire after seven days. A recipient must
sign in before accepting; an email invitation is bound to that email address.
Acceptance creates `app_user_instance`, which gives personal apps a distinct
SQLite database for the recipient and gives collaborative apps access to the
app's shared PostgreSQL database.

Configure `RESEND_API_KEY` and `RESEND_FROM_EMAIL` to send email invitations.
Link invitations work without Resend. Apply Workspace `migration_10.sql`
before enabling the feature.
