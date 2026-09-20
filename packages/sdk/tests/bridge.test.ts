import assert from "node:assert/strict";
import test from "node:test";

import { BridgeClient, BridgeRpcError, getForklingBridge, initializeForklingBridge, installForklingBridgeBootstrap, resetForklingBridgeForTesting, waitForForklingBridge } from "../src/bridge/client.js";
import { createDb } from "../src/db/index.js";

type TasksDatabase = { tasks: { id: number; title: string } };
import { integrations } from "../src/integrations/index.js";
import type { BridgeRequest, BridgeResponse } from "../src/bridge/protocol.js";

class FakePort {
  readonly sent: BridgeRequest[] = [];
  closed = false;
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
  close(): void { this.closed = true; }

  respond(message: BridgeResponse | { type: "forkling:bridge:disconnect" }): void {
    for (const listener of this.listeners) listener({ data: message } as MessageEvent<unknown>);
  }
}

function asMessagePort(port: FakePort): MessagePort {
  return port as unknown as MessagePort;
}

async function waitForRequest(port: FakePort): Promise<BridgeRequest> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (port.sent[0]) return port.sent[0];
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("Bridge request was not sent");
}

test("fails clearly when a database client is created before Bridge initialization", () => {
  resetForklingBridgeForTesting();
  assert.throws(() => createDb(), /Forkling SDK is not initialized/);
});

test("waits for trusted Bridge initialization", async () => {
  resetForklingBridgeForTesting();
  const waiting = waitForForklingBridge();
  initializeForklingBridge(asMessagePort(new FakePort()), { databaseDialect: "sqlite" });
  await waiting;
  resetForklingBridgeForTesting();
});

test("returns to the ready state when the parent disconnects", async () => {
  resetForklingBridgeForTesting();
  const firstPort = new FakePort();
  initializeForklingBridge(asMessagePort(firstPort), { databaseDialect: "sqlite" });
  const request = getForklingBridge().call("db.execute", { sql: "select 1" });

  firstPort.respond({ type: "forkling:bridge:disconnect" });
  await assert.rejects(request, /closed/);

  let reconnected = false;
  const waiting = waitForForklingBridge().then(() => { reconnected = true; });
  await Promise.resolve();
  assert.equal(reconnected, false);
  initializeForklingBridge(asMessagePort(new FakePort()), { databaseDialect: "postgres" });
  await waiting;
  assert.equal(getForklingBridge().databaseDialect, "postgres");
  resetForklingBridgeForTesting();
});

test("announces readiness, acknowledges a connection, and replaces a stale port", () => {
  resetForklingBridgeForTesting();
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const parentMessages: unknown[] = [];
  const listeners = new Set<(event: MessageEvent<unknown>) => void>();
  const parentWindow = { postMessage: (message: unknown) => parentMessages.push(message) };
  const fakeWindow = {
    parent: parentWindow,
    addEventListener: (_type: string, listener: (event: MessageEvent<unknown>) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MessageEvent<unknown>) => void) => listeners.delete(listener),
    setInterval: () => 1,
    clearInterval: () => undefined,
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });

  try {
    installForklingBridgeBootstrap();
    assert.equal((parentMessages[0] as { type?: unknown }).type, "forkling:bridge:ready");
    assert.equal(typeof (parentMessages[0] as { runtimeId?: unknown }).runtimeId, "string");

    const firstPort = new FakePort();
    for (const listener of listeners) listener({
      source: parentWindow,
      data: { type: "forkling:bridge:connect", connectionId: "connection-1", databaseDialect: "sqlite" },
      ports: [asMessagePort(firstPort)],
    } as unknown as MessageEvent<unknown>);
    assert.deepEqual(firstPort.sent[0], { type: "forkling:bridge:connected", connectionId: "connection-1" });

    const replacementPort = new FakePort();
    for (const listener of listeners) listener({
      source: parentWindow,
      data: { type: "forkling:bridge:connect", connectionId: "connection-2", databaseDialect: "postgres" },
      ports: [asMessagePort(replacementPort)],
    } as unknown as MessageEvent<unknown>);
    assert.equal(firstPort.closed, true);
    assert.deepEqual(replacementPort.sent[0], { type: "forkling:bridge:connected", connectionId: "connection-2" });
    assert.equal(getForklingBridge().databaseDialect, "postgres");

    const legacyPort = new FakePort();
    for (const listener of listeners) listener({
      source: parentWindow,
      data: { type: "forkling:bridge:connect", databaseDialect: "sqlite" },
      ports: [asMessagePort(legacyPort)],
    } as unknown as MessageEvent<unknown>);
    assert.equal(replacementPort.closed, true);
    assert.deepEqual(legacyPort.sent[0], { type: "forkling:bridge:connected" });
  } finally {
    resetForklingBridgeForTesting();
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("correlates out-of-order Bridge responses and surfaces structured errors", async () => {
  const port = new FakePort();
  const bridge = new BridgeClient(asMessagePort(port), "sqlite");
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

test("compiles SQLite queries and forwards them through the Bridge without platform identity", async () => {
  resetForklingBridgeForTesting();
  const port = new FakePort();
  initializeForklingBridge(asMessagePort(port), { databaseDialect: "sqlite" });
  const query = createDb<TasksDatabase>()
    .selectFrom("tasks")
    .selectAll()
    .where("id", "=", 7)
    .execute();
  const request = await waitForRequest(port);
  assert.deepEqual(request, {
    type: "forkling:bridge:request",
    id: request.id,
    method: "db.execute",
    params: { sql: 'select * from "tasks" where "id" = ?', parameters: [7] },
  });
  port.respond({
    type: "forkling:bridge:response",
    id: request.id,
    ok: true,
    result: { rows: [{ id: 7, title: "Inbox" }], rowCount: 1 },
  });
  assert.deepEqual(await query, [{ id: 7, title: "Inbox" }]);
  resetForklingBridgeForTesting();
});

test("compiles PostgreSQL queries when selected by trusted bootstrap metadata", async () => {
  resetForklingBridgeForTesting();
  const port = new FakePort();
  initializeForklingBridge(asMessagePort(port), { databaseDialect: "postgres" });
  const query = createDb<TasksDatabase>()
    .selectFrom("tasks")
    .select("title")
    .where("id", "=", 7)
    .execute();
  const request = await waitForRequest(port);
  assert.deepEqual(request.params, {
    sql: 'select "title" from "tasks" where "id" = $1',
    parameters: [7],
  });
  port.respond({ type: "forkling:bridge:response", id: request.id, ok: true, result: { rows: [{ title: "Inbox" }] } });
  assert.deepEqual(await query, [{ title: "Inbox" }]);
  resetForklingBridgeForTesting();
});

test("forwards one integration execution request without platform identity", async () => {
  resetForklingBridgeForTesting();
  const port = new FakePort();
  initializeForklingBridge(asMessagePort(port), { databaseDialect: "sqlite" });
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
