import assert from "node:assert/strict";
import test from "node:test";

import { BridgeClient, BridgeRpcError, initializeForklingBridge, resetForklingBridgeForTesting } from "../src/bridge/client.js";
import { createDb } from "../src/db/index.js";
import { integrations } from "../src/integrations/index.js";
import type { BridgeRequest, BridgeResponse } from "../src/bridge/protocol.js";

class FakePort {
  readonly sent: BridgeRequest[] = [];
  private readonly listeners = new Set<(event: MessageEvent<unknown>) => void>();

  addEventListener(_type: "message", listener: (event: MessageEvent<unknown>) => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "message", listener: (event: MessageEvent<unknown>) => void): void {
    this.listeners.delete(listener);
  }

  postMessage(message: BridgeRequest): void {
    this.sent.push(message);
  }

  start(): void {}
  close(): void {}

  respond(message: BridgeResponse): void {
    for (const listener of this.listeners) listener({ data: message } as MessageEvent<unknown>);
  }
}

function asMessagePort(port: FakePort): MessagePort {
  return port as unknown as MessagePort;
}

test("fails clearly when database methods run before Bridge initialization", async () => {
  resetForklingBridgeForTesting();
  await assert.rejects(
    createDb().execute("select 1"),
    /Forkling SDK is not initialized/,
  );
});

test("correlates out-of-order Bridge responses and surfaces structured errors", async () => {
  const port = new FakePort();
  const bridge = new BridgeClient(asMessagePort(port));
  const first = bridge.call<string>("db.execute", { sql: "select 1" });
  const second = bridge.call<number>("db.execute", { sql: "select 2" });
  assert.equal(port.sent.length, 2);
  assert.notEqual(port.sent[0].id, port.sent[1].id);

  port.respond({ type: "forkling:bridge:response", id: port.sent[1].id, ok: true, result: 2 });
  port.respond({
    type: "forkling:bridge:response",
    id: port.sent[0].id,
    ok: false,
    error: { code: "QUERY_DENIED", message: "Query denied" },
  });

  await assert.rejects(first, (error: unknown) => error instanceof BridgeRpcError && error.code === "QUERY_DENIED");
  assert.equal(await second, 2);
  bridge.close();
});

test("forwards database queries through the Bridge without platform identity", async () => {
  resetForklingBridgeForTesting();
  const port = new FakePort();
  initializeForklingBridge(asMessagePort(port));
  const query = createDb({ dialect: "sqlite" }).execute<{ id: number }>("select :id", { id: 7 });
  assert.deepEqual(port.sent[0], {
    type: "forkling:bridge:request",
    id: port.sent[0].id,
    method: "db.execute",
    params: { sql: "select :id", parameters: { id: 7 } },
  });
  port.respond({
    type: "forkling:bridge:response",
    id: port.sent[0].id,
    ok: true,
    result: { rows: [{ id: 7 }], rowCount: 1 },
  });
  assert.deepEqual(await query, { rows: [{ id: 7 }], rowCount: 1 });
  resetForklingBridgeForTesting();
});

test("forwards one integration execution request without platform identity", async () => {
  resetForklingBridgeForTesting();
  const port = new FakePort();
  initializeForklingBridge(asMessagePort(port));
  const execution = integrations.execute<{ ok: boolean }>("slack", "send_message", {
    channel: "C123",
    text: "Hello",
  });
  assert.deepEqual(port.sent[0], {
    type: "forkling:bridge:request",
    id: port.sent[0].id,
    method: "integrations.execute",
    params: { provider: "slack", action: "send_message", input: { channel: "C123", text: "Hello" } },
  });
  port.respond({ type: "forkling:bridge:response", id: port.sent[0].id, ok: true, result: { ok: true } });
  assert.deepEqual(await execution, { ok: true });
  resetForklingBridgeForTesting();
});
