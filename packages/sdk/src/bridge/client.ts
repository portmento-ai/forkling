import {
  BRIDGE_CONNECT_MESSAGE,
  type BridgeConnectionMetadata,
  type BridgeDatabaseDialect,
  type BridgeErrorPayload,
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
let resolveInitialization: (() => void) | undefined;
let initialization = new Promise<void>((resolve) => {
  resolveInitialization = resolve;
});

/** Called by Forkling's iframe bootstrap after it receives the transferred port. */
export function initializeForklingBridge(port: MessagePort, metadata: BridgeConnectionMetadata): void {
  if (activeBridge) throw new Error("Forkling Bridge has already been initialized.");
  activeBridge = new BridgeClient(port, metadata.databaseDialect);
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
  const onConnect = (event: MessageEvent<unknown>): void => {
    if (event.source !== window.parent || activeBridge) return;
    if (typeof event.data !== "object" || event.data === null) return;
    if ((event.data as { type?: unknown }).type !== BRIDGE_CONNECT_MESSAGE || event.ports.length !== 1) return;
    const databaseDialect = (event.data as { databaseDialect?: unknown }).databaseDialect;
    if (databaseDialect !== "sqlite" && databaseDialect !== "postgres") return;
    window.removeEventListener("message", onConnect);
    initializeForklingBridge(event.ports[0], { databaseDialect });
  };
  window.addEventListener("message", onConnect);
}

/** Test-only lifecycle hook; not exported from the package entry point. */
export function resetForklingBridgeForTesting(): void {
  activeBridge?.close();
  activeBridge = undefined;
  initialization = new Promise<void>((resolve) => {
    resolveInitialization = resolve;
  });
}
