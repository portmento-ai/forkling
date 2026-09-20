import {
  BRIDGE_CONNECTED_MESSAGE,
  BRIDGE_CONNECT_MESSAGE,
  BRIDGE_DISCONNECT_MESSAGE,
  BRIDGE_READY_MESSAGE,
  type BridgeConnectionMetadata,
  type BridgeConnectMessage,
  type BridgeDatabaseDialect,
  type BridgeErrorPayload,
  type BridgeReadyMessage,
  type BridgeRequest,
  isBridgeResponse,
} from "./protocol.js";

export class BridgeRpcError extends Error {
  readonly code: string;
  readonly details: unknown;

  constructor(error: BridgeErrorPayload) {
    super(error.message);
    this.name = "BridgeRpcError";
    this.code = error.code;
    this.details = error.details;
  }
}

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

/** Internal RPC transport. It is intentionally not re-exported from the package entry point. */
export class BridgeClient {
  private readonly pending = new Map<string, PendingRequest>();
  private sequence = 0;
  private closed = false;

  constructor(
    private readonly port: MessagePort,
    readonly databaseDialect: BridgeDatabaseDialect,
    private readonly onDisconnect?: () => void,
  ) {
    this.port.addEventListener("message", this.onMessage);
    this.port.start();
  }

  call<Result>(method: string, params: unknown): Promise<Result> {
    if (this.closed) return Promise.reject(new Error("Forkling Bridge has been closed."));
    const id = this.nextId();
    const request: BridgeRequest = { type: "forkling:bridge:request", id, method, params };
    return new Promise<Result>((resolve, reject) => {
      // Bridge responses cross a transport boundary as unknown. The caller's
      // method-specific result type is restored at this single boundary.
      this.pending.set(id, { resolve: (value) => resolve(value as Result), reject });
      try {
        this.port.postMessage(request);
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  close(reason = new Error("Forkling Bridge has been closed.")): void {
    if (this.closed) return;
    this.closed = true;
    this.port.removeEventListener("message", this.onMessage);
    for (const request of this.pending.values()) request.reject(reason);
    this.pending.clear();
    this.port.close();
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    if (event.data && typeof event.data === "object" && (event.data as { type?: unknown }).type === BRIDGE_DISCONNECT_MESSAGE) {
      this.close();
      this.onDisconnect?.();
      return;
    }
    if (!isBridgeResponse(event.data)) return;
    const pending = this.pending.get(event.data.id);
    if (!pending) return;
    this.pending.delete(event.data.id);
    if (event.data.ok) pending.resolve(event.data.result);
    else pending.reject(new BridgeRpcError(event.data.error));
  };

  private nextId(): string {
    const cryptoApi = globalThis.crypto;
    if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
    this.sequence += 1;
    return `forkling-${Date.now().toString(36)}-${this.sequence.toString(36)}`;
  }
}

let activeBridge: BridgeClient | undefined;
let bootstrapInstalled = false;
let readyTimer: number | undefined;
let readyAnnouncement = 0;
const runtimeId = globalThis.crypto?.randomUUID?.() ?? `forkling-runtime-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
let resolveInitialization: (() => void) | undefined;
let initialization = new Promise<void>((resolve) => {
  resolveInitialization = resolve;
});

/** Called by Forkling's iframe bootstrap after it receives the transferred port. */
function resetInitialization(): void {
  initialization = new Promise<void>((resolve) => {
    resolveInitialization = resolve;
  });
}

function debugHandshake(event: string, details?: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  window.console?.debug(`[Forkling bridge iframe] ${event}`, details ?? {});
}

function announceReady(): void {
  if (typeof window !== "undefined" && window.parent !== window && !activeBridge) {
    readyAnnouncement += 1;
    const message: BridgeReadyMessage = { type: BRIDGE_READY_MESSAGE, runtimeId };
    debugHandshake("READY", { runtimeId, announcement: readyAnnouncement });
    window.parent.postMessage(message, "*");
  }
}

function startReadyAnnouncements(): void {
  if (typeof window === "undefined" || readyTimer !== undefined) return;
  announceReady();
  readyTimer = window.setInterval(announceReady, 1000);
}

function stopReadyAnnouncements(): void {
  if (typeof window === "undefined" || readyTimer === undefined) return;
  window.clearInterval(readyTimer);
  readyTimer = undefined;
}

function disconnectForklingBridge(bridge: BridgeClient): void {
  if (activeBridge !== bridge) return;
  debugHandshake("DISCONNECTED", { runtimeId, reason: "parent_disconnect" });
  activeBridge = undefined;
  resetInitialization();
  startReadyAnnouncements();
}

export function initializeForklingBridge(port: MessagePort, metadata: BridgeConnectionMetadata): void {
  if (activeBridge) throw new Error("Forkling Bridge has already been initialized.");
  let bridge: BridgeClient;
  bridge = new BridgeClient(port, metadata.databaseDialect, () => disconnectForklingBridge(bridge));
  activeBridge = bridge;
  debugHandshake("CONNECTED", { runtimeId, databaseDialect: metadata.databaseDialect, mode: "direct" });
  resolveInitialization?.();
  resolveInitialization = undefined;
}

/** Wait until Forkling's trusted parent has transferred the Bridge MessagePort. */
export function waitForForklingBridge(): Promise<void> {
  return activeBridge ? Promise.resolve() : initialization;
}

export function getForklingBridge(): BridgeClient {
  if (!activeBridge) {
    throw new Error("Forkling SDK is not initialized. Load the app inside Forkling or initialize its Bridge MessagePort first.");
  }
  return activeBridge;
}

export function getForklingDatabaseDialect(): BridgeDatabaseDialect {
  return getForklingBridge().databaseDialect;
}

/**
 * Installs the one-time browser bootstrap listener. Requests use MessagePort
 * after this handoff and never use window.postMessage again.
 */
export function installForklingBridgeBootstrap(): void {
  if (typeof window === "undefined" || bootstrapInstalled) return;
  bootstrapInstalled = true;
  debugHandshake("BOOTSTRAP_INSTALLED", { runtimeId });
  const onConnect = (event: MessageEvent<unknown>): void => {
    if (event.source !== window.parent) return;
    if (typeof event.data !== "object" || event.data === null) return;
    if ((event.data as { type?: unknown }).type !== BRIDGE_CONNECT_MESSAGE || event.ports.length !== 1) return;
    const { connectionId, databaseDialect } = event.data as Partial<BridgeConnectMessage>;
    if (connectionId !== undefined && (typeof connectionId !== "string" || !connectionId)) return;
    if (databaseDialect !== "sqlite" && databaseDialect !== "postgres") return;
    debugHandshake("INIT_RECEIVED", {
      runtimeId,
      connectionId: connectionId ?? "legacy",
      databaseDialect,
      parentOrigin: event.origin || "unknown",
      replacingConnection: Boolean(activeBridge),
    });
    stopReadyAnnouncements();
    activeBridge?.close(new Error("Forkling Bridge connection was replaced."));
    activeBridge = undefined;
    let bridge: BridgeClient;
    bridge = new BridgeClient(event.ports[0], databaseDialect, () => disconnectForklingBridge(bridge));
    activeBridge = bridge;
    resolveInitialization?.();
    resolveInitialization = undefined;
    event.ports[0].postMessage({
      type: BRIDGE_CONNECTED_MESSAGE,
      ...(connectionId ? { connectionId } : {}),
    });
    debugHandshake("CONNECTED", {
      runtimeId,
      connectionId: connectionId ?? "legacy",
      databaseDialect,
      mode: "bootstrap",
    });
  };
  window.addEventListener("message", onConnect);
  startReadyAnnouncements();
}

/** Test-only lifecycle hook; not exported from the package entry point. */
export function resetForklingBridgeForTesting(): void {
  stopReadyAnnouncements();
  activeBridge?.close();
  activeBridge = undefined;
  resetInitialization();
}
