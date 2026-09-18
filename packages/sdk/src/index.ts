import { installForklingBridgeBootstrap } from "./bridge/client.js";

installForklingBridgeBootstrap();

export { initializeForklingBridge, waitForForklingBridge } from "./bridge/client.js";
export { BRIDGE_CONNECT_MESSAGE } from "./bridge/protocol.js";
export { createDb } from "./db/index.js";
export type { Kysely } from "kysely";
export type { DatabaseDialect } from "./db/index.js";
export { integrations } from "./integrations/index.js";
export { functions } from "./functions/index.js";
