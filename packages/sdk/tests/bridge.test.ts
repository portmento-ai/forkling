import assert from "node:assert/strict";
import test from "node:test";

import { BridgeClient, BridgeRpcError, initializeForklingBridge, resetForklingBridgeForTesting, waitForForklingBridge } from "../src/bridge/client.js";
import { createDb } from "../src/db/index.js";

type TasksDatabase = { tasks: { id: number; title: string } };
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
