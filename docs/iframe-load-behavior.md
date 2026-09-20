# Iframe load and bridge lifecycle

This note describes how Forkling loads a published app and establishes the browser bridge. The active parent implementation is [`PrototypeAppSandbox.tsx`](../webapp/src/app/apps/[appId]/PrototypeAppSandbox.tsx). The iframe implementation is in [`client.ts`](../packages/sdk/src/bridge/client.ts).

## Why `load` is not readiness

The iframe `load` event only means the current document and its blocking resources finished loading. It does not prove that:

- the published app imported `@forkling/sdk`;
- the SDK bootstrap listener is installed;
- a transferred `MessagePort` was received;
- the app can issue bridge requests;
- the app completed its first database query or rendered successfully.

JavaScript may announce readiness before the iframe's `load` event. Redirects may also cause the iframe to pass through intermediate documents before the final app runtime starts. Sending a port from `onLoad`, after a fixed delay, or immediately after creating the iframe therefore creates a race.

Forkling treats the SDK's explicit readiness message as the authority. The `load` event is used only to detect navigation ordering and clear a stale session when no readiness message was seen for the new document.

## Handshake

The bridge has these parent states:

```text
loading
  → iframe_ready
  → port_sent
  → connected

port_sent
  → iframe_ready   acknowledgement timeout; retry
  → failed         three attempts exhausted
```

The successful sequence is:

```text
iframe                                  parent
  |                                       |
  | forkling:bridge:ready(runtimeId)       |
  |-------------------------------------->|
  |                                       | create MessageChannel
  | forkling:bridge:connect(               |
  |   connectionId, databaseDialect, port) |
  |<--------------------------------------|
  | install port handlers                  |
  | forkling:bridge:connected(connectionId)|
  |-------------------------------------->|
  |                                       | mark connected
  | forkling:bridge:request                |
  |-------------------------------------->|
```

The parent does not accept bridge RPC traffic until it receives `forkling:bridge:connected` on the candidate port. The connection ID prevents a delayed acknowledgement from activating the wrong channel.

## Readiness and redirects

Each iframe document gets a random `runtimeId`. The SDK posts `forkling:bridge:ready` immediately after installing its bootstrap listener and repeats it every second until it accepts a port.

The ready message uses `targetOrigin: "*"` because a generated deployment does not know which Forkling origin embedded it. The parent accepts the message only when `event.source === iframe.contentWindow`. It then uses the ready event's observed origin as the target origin for the initialization message. This allows the final runtime origin to be selected after redirects without trusting unrelated windows.

The iframe accepts initialization only when `event.source === window.parent`, exactly one port is present, and the database dialect is valid.

## Retry behavior

After sending a port, the parent waits two seconds for `connected`.

If acknowledgement does not arrive:

1. The parent sends `forkling:bridge:disconnect` over the candidate port.
2. It closes the candidate channel.
3. It waits 100 ms.
4. It sends a fresh channel with a new connection ID.

The parent makes at most three attempts for one runtime. It then displays `App failed to connect` and ignores repeated readiness messages from that same runtime. A new document runtime starts a fresh handshake.

The SDK accepts a replacement initialization from its parent and closes the previous client first. This makes retry safe even if disconnect and replacement messages are observed in an unexpected order.

## Navigation and reload ordering

`iframe.contentWindow` is a stable `WindowProxy` across navigations, so source equality alone cannot distinguish the old document from a newly loaded one. The runtime ID supplies that distinction.

When a new runtime announces readiness, the parent:

- disconnects and closes the previous port;
- fails pending integration requests with `BRIDGE_CLOSED`;
- resets the attempt counter;
- starts a new handshake against the new runtime and origin.

Readiness can occur before `load`. The parent records that readiness was seen for the current load. When `load` arrives afterward, it preserves the newly connected session. If `load` arrives first, the parent closes any old session, enters `loading`, and waits for the new runtime's readiness message.

Component teardown closes the port, stops connection and popup timers, and resolves pending bridge work as closed. React remounts establish a new session through the same readiness flow.

## Rollout compatibility

The current parent accepts a legacy `connected` acknowledgement without a connection ID. The current SDK also accepts initialization from an older parent without a connection ID. This permits the webapp and generated apps to roll out in either order.

Apps built before readiness support will not initiate the new parent handshake. Generated apps bundle the SDK, so they must be rebuilt and activated to receive iframe-side protocol changes.

The SDK package must retain `"sideEffects": true`, because importing its entry module installs the bootstrap listener. Marking the package side-effect-free can cause production bundlers to remove the listener while retaining other SDK exports.

## Debug logging

Handshake diagnostics use `console.debug` and contain no credentials or RPC payloads.

Parent logs begin with:

```text
[Forkling bridge parent]
```

Iframe SDK logs begin with:

```text
[Forkling bridge iframe]
```

A normal trace contains:

```text
iframe  BOOTSTRAP_INSTALLED
iframe  READY
parent  READY
parent  INIT_SENT
iframe  INIT_RECEIVED
iframe  CONNECTED
parent  CONNECTED
parent  FRAME_LOADED action=keep_ready_session
```

Failure traces may include `CONNECTED_TIMEOUT`, `PORT_CLOSED`, `READY_IGNORED`, `FAILED`, `DISCONNECTED`, or `TEARDOWN`. Runtime and connection IDs can be matched across the parent and iframe console contexts.

## Troubleshooting

For a blank or stalled generated app:

1. Open the parent and iframe DevTools contexts and compare the handshake logs.
2. Confirm `READY` appears. If it does not, inspect the deployed bundle for `forkling:bridge:ready` and verify the SDK bootstrap survived tree-shaking.
3. Confirm `INIT_RECEIVED` and matching `CONNECTED` events appear.
4. Check whether the parent exhausted its three attempts.
5. Only after the bridge connects, inspect `/bridge/apps/<app_id>/db/execute` and integration requests in the Network panel.

An iframe background, HTTP 200 response, or `load` event does not establish bridge health. The `CONNECTED` acknowledgement is the first positive proof that both runtimes share an active port.
