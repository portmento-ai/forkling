"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MCP_SERVER_URL } from "@/lib/mcp";

import { OverlayDock } from "@/components/sandbox/overlay-dock";
import { SandboxShell } from "@/components/sandbox/sandbox-shell";
import {
  onIntegrationCallback,
  openConnectPopup,
  watchConnectPopup,
} from "@/lib/integration-connect";
import type { SandboxPermission } from "@/lib/sandbox";

const BRIDGE_CONNECT_MESSAGE = "forkling:bridge:connect";
const BRIDGE_READY_MESSAGE = "forkling:bridge:ready";
const BRIDGE_CONNECTED_MESSAGE = "forkling:bridge:connected";
const BRIDGE_DISCONNECT_MESSAGE = "forkling:bridge:disconnect";
const BRIDGE_CONNECT_TIMEOUT_MS = 2_000;
const BRIDGE_CONNECT_RETRY_DELAY_MS = 100;
const BRIDGE_CONNECT_MAX_ATTEMPTS = 3;
const STRICT_SANDBOX_PERMISSIONS: readonly SandboxPermission[] = ["allow-scripts", "allow-same-origin", "allow-forms"];

type BridgeRequest = { type: "forkling:bridge:request"; id: string; method: string; params: unknown };
type BridgeReady = { type: typeof BRIDGE_READY_MESSAGE; runtimeId?: string };
type BridgeConnected = { type: typeof BRIDGE_CONNECTED_MESSAGE; connectionId?: string };
type BridgePhase = "loading" | "iframe_ready" | "port_sent" | "connected" | "failed";
type BridgeResponse =
  | { type: "forkling:bridge:response"; id: string; ok: true; result: unknown }
  | { type: "forkling:bridge:response"; id: string; ok: false; error: { code: string; message: string } };
type ExecuteParams = { provider: string; action: string; input: unknown };
type DatabaseParams = { sql: string; parameters: unknown[] };
type Connection = { connection_id: string; name: string; provider: string };
type Overlay =
  | { kind: "connection"; requestId: string; provider: string; connecting: boolean }
  | { kind: "permission"; requestId: string; provider: string; connections: Connection[]; connectionId: string }
  | null;
type PendingExecution = { params: ExecuteParams; resolve: (response: BridgeResponse) => void };

type Props = { appId: string; appName: string; appUrl: string; databaseDialect: "sqlite" | "postgres"; canShare: boolean; forkedFromName?: string; newEdit?: boolean };

function failure(id: string, code: string, message: string): BridgeResponse {
  return { type: "forkling:bridge:response", id, ok: false, error: { code, message } };
}

function isBridgeRequest(value: unknown): value is BridgeRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Partial<BridgeRequest>;
  return request.type === "forkling:bridge:request" && typeof request.id === "string" && typeof request.method === "string";
}

function isBridgeConnected(value: unknown): value is BridgeConnected {
  return Boolean(value && typeof value === "object" && (value as { type?: unknown }).type === BRIDGE_CONNECTED_MESSAGE);
}

function bridgeReady(value: unknown): BridgeReady | undefined {
  if (!value || typeof value !== "object" || (value as { type?: unknown }).type !== BRIDGE_READY_MESSAGE) return undefined;
  const runtimeId = (value as { runtimeId?: unknown }).runtimeId;
  return { type: BRIDGE_READY_MESSAGE, ...(typeof runtimeId === "string" && runtimeId ? { runtimeId } : {}) };
}

function executionParams(params: unknown): ExecuteParams | undefined {
  if (!params || typeof params !== "object") return undefined;
  const value = params as Partial<ExecuteParams>;
  if (typeof value.provider !== "string" || !value.provider.trim() || typeof value.action !== "string" || !value.action.trim()) return undefined;
  return { provider: value.provider, action: value.action, input: value.input };
}

function databaseParams(params: unknown): DatabaseParams | undefined {
  if (!params || typeof params !== "object") return undefined;
  const value = params as Partial<DatabaseParams>;
  if (typeof value.sql !== "string" || !Array.isArray(value.parameters)) return undefined;
  return { sql: value.sql, parameters: value.parameters };
}

function isConnection(value: unknown): value is Connection {
  if (!value || typeof value !== "object") return false;
  const connection = value as Partial<Connection>;
  return typeof connection.connection_id === "string" && typeof connection.name === "string" && typeof connection.provider === "string";
}

export default function AppSandbox({ appId, appName, appUrl, databaseDialect, canShare, forkedFromName, newEdit }: Props) {
  const router = useRouter();
  const frame = useRef<HTMLIFrameElement>(null);
  const pending = useRef(new Map<string, PendingExecution>());
  const popupWatchers = useRef(new Map<string, () => void>());
  const executing = useRef(new Set<string>());
  const [status, setStatus] = useState("Loading app");
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [showNewEdit, setShowNewEdit] = useState(Boolean(newEdit));

  // Consume the onboarding flag immediately. The dialog remains open in local
  // state, but a refresh cannot reopen it after this navigation replacement.
  useEffect(() => {
    if (newEdit) router.replace(`/apps/${appId}`);
  }, [appId, newEdit, router]);

  const finish = useCallback((requestId: string, response: BridgeResponse) => {
    const request = pending.current.get(requestId);
    if (!request) return;
    popupWatchers.current.get(requestId)?.();
    popupWatchers.current.delete(requestId);
    pending.current.delete(requestId);
    setOverlay((current) => current?.requestId === requestId ? null : current);
    setStatus(response.ok ? "App loaded" : "Integration request failed");
    request.resolve(response);
  }, []);

  const executePending = useCallback(async (requestId: string, afterConnection = false) => {
    const request = pending.current.get(requestId);
    if (!request || executing.current.has(requestId)) return;
    executing.current.add(requestId);
    setStatus(`Using ${request.params.provider}`);
    try {
      const response = await fetch(`/bridge/apps/${appId}/integrations/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool: `${request.params.provider}.${request.params.action}`, input: request.params.input }),
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const message = payload && typeof payload === "object" && typeof (payload as { error?: unknown }).error === "string"
          ? (payload as { error: string }).error
          : "Integration execution failed.";
        console.error("Forkling integration request failed", {
          appId,
          requestId,
          provider: request.params.provider,
          action: request.params.action,
          status: response.status,
          message,
        });
        finish(requestId, failure(requestId, "INTEGRATION_EXECUTION_FAILED", message));
        return;
      }
      if (!payload || typeof payload !== "object") {
        console.error("Forkling integration returned an invalid response", {
          appId,
          requestId,
          provider: request.params.provider,
          action: request.params.action,
        });
        finish(requestId, failure(requestId, "INTEGRATION_EXECUTION_FAILED", "Integration execution failed."));
        return;
      }
      const result = payload as { status?: unknown; result?: unknown; provider?: unknown; connections?: unknown };
      if (result.status === "executed") {
        finish(requestId, { type: "forkling:bridge:response", id: requestId, ok: true, result: result.result });
        return;
      }
      if (result.status === "connection_required" && typeof result.provider === "string") {
        if (afterConnection) {
          finish(requestId, failure(requestId, "AUTHENTICATION_FAILED", "The connection was not completed."));
          return;
        }
        setOverlay({ kind: "connection", requestId, provider: result.provider, connecting: false });
        setStatus(`Connect ${result.provider}`);
        return;
      }
      if (result.status === "permission_required" && typeof result.provider === "string" && Array.isArray(result.connections)) {
        const connections = result.connections.filter(isConnection);
        if (connections.length) {
          setOverlay({ kind: "permission", requestId, provider: result.provider, connections, connectionId: connections[0].connection_id });
          setStatus(`Allow ${result.provider}`);
          return;
        }
      }
      finish(requestId, failure(requestId, "INTEGRATION_EXECUTION_FAILED", "Integration execution failed."));
    } catch {
      finish(requestId, failure(requestId, "INTEGRATION_UNAVAILABLE", "Integration service is unavailable."));
    } finally {
      executing.current.delete(requestId);
    }
  }, [appId, finish]);

  const executeDatabase = useCallback(async (request: BridgeRequest, params: DatabaseParams): Promise<BridgeResponse> => {
    try {
      const response = await fetch(`/bridge/apps/${appId}/db/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const message = payload && typeof payload === "object" && typeof (payload as { error?: unknown }).error === "string"
          ? (payload as { error: string }).error
          : "Database query failed.";
        console.error("Forkling database request failed", {
          appId,
          requestId: request.id,
          status: response.status,
          message,
        });
        setStatus("Database request failed");
        return failure(request.id, "DATABASE_QUERY_FAILED", message);
      }
      return { type: "forkling:bridge:response", id: request.id, ok: true, result: payload };
    } catch (error) {
      console.error("Forkling database bridge is unreachable", {
        appId,
        requestId: request.id,
        error: error instanceof Error ? error.message : String(error),
      });
      setStatus("Database service unavailable");
      return failure(request.id, "DATABASE_UNAVAILABLE", "Database service is unavailable.");
    }
  }, [appId]);

  const startConnection = useCallback(async () => {
    if (!overlay || overlay.kind !== "connection") return;
    setOverlay({ ...overlay, connecting: true });
    try {
      const response = await fetch(`/bridge/apps/${appId}/integrations/${encodeURIComponent(overlay.provider)}/connect`, { method: "POST" });
      const payload: unknown = await response.json();
      const connectUrl = payload && typeof payload === "object" ? (payload as { connect_url?: unknown }).connect_url : undefined;
      if (!response.ok || typeof connectUrl !== "string") {
        const message = payload && typeof payload === "object" && typeof (payload as { error?: unknown }).error === "string"
          ? (payload as { error: string }).error
          : "Could not start the connection flow.";
        finish(overlay.requestId, failure(overlay.requestId, "AUTHENTICATION_FAILED", message));
        return;
      }
      const popup = openConnectPopup(connectUrl);
      if (!popup) {
        finish(overlay.requestId, failure(overlay.requestId, "AUTH_POPUP_BLOCKED", "Allow popups to connect this integration."));
        return;
      }
      const stopWatching = watchConnectPopup(popup, () => {
        popupWatchers.current.delete(overlay.requestId);
        finish(overlay.requestId, failure(overlay.requestId, "USER_CANCELLED", "The connection flow was cancelled."));
      });
      popupWatchers.current.set(overlay.requestId, stopWatching);
    } catch {
      finish(overlay.requestId, failure(overlay.requestId, "AUTHENTICATION_FAILED", "Could not start the connection flow."));
    }
  }, [appId, finish, overlay]);

  const grantPermission = useCallback(async () => {
    if (!overlay || overlay.kind !== "permission") return;
    try {
      const response = await fetch(`/bridge/apps/${appId}/integrations/${encodeURIComponent(overlay.provider)}/grants`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connection_id: overlay.connectionId }),
      });
      if (!response.ok) {
        finish(overlay.requestId, failure(overlay.requestId, "PERMISSION_DENIED", "Permission could not be granted."));
        return;
      }
      await executePending(overlay.requestId);
    } catch {
      finish(overlay.requestId, failure(overlay.requestId, "PERMISSION_DENIED", "Permission could not be granted."));
    }
  }, [appId, executePending, finish, overlay]);

  const cancelInteraction = useCallback(() => {
    if (!overlay) return;
    finish(overlay.requestId, failure(overlay.requestId, "USER_CANCELLED", "The integration request was cancelled."));
  }, [finish, overlay]);

  const handleBridgeRequest = useCallback(async (request: BridgeRequest): Promise<BridgeResponse> => {
    if (request.method === "db.execute") {
      const params = databaseParams(request.params);
      if (!params) return failure(request.id, "INVALID_PARAMS", "sql and parameters are required.");
      return executeDatabase(request, params);
    }
    if (request.method === "integrations.execute") {
      const params = executionParams(request.params);
      if (!params) return failure(request.id, "INVALID_PARAMS", "provider and action are required.");
      if (overlay) return failure(request.id, "INTEGRATION_INTERACTION_IN_PROGRESS", "Complete the current integration request first.");
      return new Promise<BridgeResponse>((resolve) => {
        pending.current.set(request.id, { params, resolve });
        void executePending(request.id);
      });
    }
    return failure(request.id, "METHOD_NOT_IMPLEMENTED", `Bridge method ${request.method} is not available yet.`);
  }, [executeDatabase, executePending, overlay]);

  const handleBridgeRequestRef = useRef(handleBridgeRequest);
  useEffect(() => {
    handleBridgeRequestRef.current = handleBridgeRequest;
  }, [handleBridgeRequest]);

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    const activePopupWatchers = popupWatchers.current;

    let phase: BridgePhase = "loading";
    let activeReadyKey: string | undefined;
    let currentPort: MessagePort | undefined;
    let connectionTimer: number | undefined;
    let retryTimer: number | undefined;
    let attempts = 0;
    let readySinceLastLoad = false;
    let targetOrigin = "*";
    let disposed = false;

    const debugHandshake = (event: string, details?: Record<string, unknown>) => {
      console.debug(`[Forkling bridge parent] ${event}`, { appId, phase, ...details });
    };

    const clearConnectionTimers = () => {
      if (connectionTimer !== undefined) window.clearTimeout(connectionTimer);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      connectionTimer = undefined;
      retryTimer = undefined;
    };

    const closeCurrentPort = (notifyIframe: boolean) => {
      clearConnectionTimers();
      if (!currentPort) return;
      debugHandshake("PORT_CLOSED", { notifyIframe });
      if (notifyIframe) currentPort.postMessage({ type: BRIDGE_DISCONNECT_MESSAGE });
      currentPort.close();
      currentPort = undefined;
    };

    const failPendingRequests = (updateUi = true) => {
      for (const [requestId] of Array.from(pending.current)) {
        const response = failure(requestId, "BRIDGE_CLOSED", "The embedded app reloaded before the request completed.");
        if (updateUi) finish(requestId, response);
        else {
          pending.current.get(requestId)?.resolve(response);
          pending.current.delete(requestId);
        }
      }
    };

    const sendInit = () => {
      if (disposed || phase === "connected" || phase === "failed") return;
      const target = iframe.contentWindow;
      if (!target) return;
      if (attempts >= BRIDGE_CONNECT_MAX_ATTEMPTS) {
        closeCurrentPort(true);
        phase = "failed";
        debugHandshake("FAILED", { attempts, reason: "connected_timeout" });
        setStatus("App failed to connect");
        return;
      }

      closeCurrentPort(true);
      attempts += 1;
      const connectionId = window.crypto.randomUUID();
      const channel = new MessageChannel();
      currentPort = channel.port1;
      phase = "port_sent";
      debugHandshake("INIT_SENT", {
        activeReadyKey,
        connectionId,
        attempt: attempts,
        maxAttempts: BRIDGE_CONNECT_MAX_ATTEMPTS,
        targetOrigin,
      });

      channel.port1.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (disposed || currentPort !== channel.port1) return;
        if (isBridgeConnected(event.data)) {
          if (event.data.connectionId !== undefined && event.data.connectionId !== connectionId) {
            debugHandshake("CONNECTED_IGNORED", {
              connectionId: event.data.connectionId,
              expectedConnectionId: connectionId,
              reason: "connection_id_mismatch",
            });
            return;
          }
          clearConnectionTimers();
          phase = "connected";
          debugHandshake("CONNECTED", { activeReadyKey, connectionId });
          setStatus("App loaded");
          return;
        }
        if (phase !== "connected" || !isBridgeRequest(event.data)) return;
        const request = event.data;
        void handleBridgeRequestRef.current(request).then((response) => {
          if (!disposed && phase === "connected" && currentPort === channel.port1) channel.port1.postMessage(response);
        });
      });
      channel.port1.start();
      target.postMessage({ type: BRIDGE_CONNECT_MESSAGE, connectionId, databaseDialect }, targetOrigin, [channel.port2]);

      connectionTimer = window.setTimeout(() => {
        if (disposed || phase !== "port_sent" || currentPort !== channel.port1) return;
        debugHandshake("CONNECTED_TIMEOUT", { connectionId, attempt: attempts });
        closeCurrentPort(true);
        phase = "iframe_ready";
        retryTimer = window.setTimeout(sendInit, BRIDGE_CONNECT_RETRY_DELAY_MS);
      }, BRIDGE_CONNECT_TIMEOUT_MS);
    };

    const onBridgeReady = (event: MessageEvent<unknown>) => {
      if (event.source !== iframe.contentWindow) return;
      const ready = bridgeReady(event.data);
      if (!ready) return;

      const readyKey = ready.runtimeId ?? "legacy-runtime";
      readySinceLastLoad = true;
      if (activeReadyKey === readyKey && (phase === "iframe_ready" || phase === "port_sent" || phase === "failed")) {
        debugHandshake("READY_IGNORED", { readyKey, origin: event.origin, reason: `already_${phase}` });
        return;
      }
      if (ready.runtimeId && activeReadyKey === readyKey && phase === "connected") {
        debugHandshake("READY_IGNORED", { readyKey, origin: event.origin, reason: "already_connected" });
        return;
      }

      closeCurrentPort(true);
      failPendingRequests();
      activeReadyKey = readyKey;
      attempts = 0;
      targetOrigin = event.origin && event.origin !== "null" ? event.origin : "*";
      phase = "iframe_ready";
      debugHandshake("READY", { readyKey, origin: event.origin || "unknown", targetOrigin });
      setStatus("Connecting app");
      sendInit();
    };

    const onFrameLoad = () => {
      if (readySinceLastLoad) {
        readySinceLastLoad = false;
        debugHandshake("FRAME_LOADED", { action: "keep_ready_session" });
        return;
      }
      if (phase === "loading") return;
      debugHandshake("FRAME_LOADED", { action: "reset_stale_session" });
      closeCurrentPort(true);
      failPendingRequests();
      activeReadyKey = undefined;
      attempts = 0;
      phase = "loading";
      setStatus("Loading app");
    };

    window.addEventListener("message", onBridgeReady);
    iframe.addEventListener("load", onFrameLoad);
    return () => {
      disposed = true;
      debugHandshake("TEARDOWN");
      window.removeEventListener("message", onBridgeReady);
      iframe.removeEventListener("load", onFrameLoad);
      closeCurrentPort(true);
      for (const stopWatching of activePopupWatchers.values()) stopWatching();
      activePopupWatchers.clear();
      failPendingRequests(false);
    };
  }, [appId, appUrl, databaseDialect, finish]);

  useEffect(() => {
    return onIntegrationCallback(() => {
      if (!overlay || overlay.kind !== "connection") return;
      popupWatchers.current.get(overlay.requestId)?.();
      popupWatchers.current.delete(overlay.requestId);
      void executePending(overlay.requestId, true);
    });
  }, [executePending, overlay]);

  return (
    <div className="sandbox-preview">
      <SandboxShell src={appUrl} permissions={STRICT_SANDBOX_PERMISSIONS} frameRef={frame}>
        <OverlayDock appId={appId} canShare={canShare} label={appName} />
        <span className="sr-only" aria-live="polite">{status}</span>
        {forkedFromName ? <div className="pointer-events-auto absolute left-4 top-4 rounded-full bg-background/80 px-3 py-1 text-sm backdrop-blur">Forked from {forkedFromName}</div> : null}
        {showNewEdit ? <div className="pointer-events-auto absolute inset-0 grid place-items-center bg-black/40 p-4"><div className="w-full max-w-xl rounded-2xl bg-background p-6 shadow-xl"><h2 className="font-heading text-2xl">{appName}</h2>{forkedFromName ? <p className="mt-1 text-sm text-muted-foreground">Forked from {forkedFromName}</p> : null}<p className="mt-5 text-muted-foreground">Ask your agent to start editing this app.</p><label className="mt-5 block text-sm font-medium">MCP server URL<input readOnly value={MCP_SERVER_URL} className="mt-2 w-full rounded-md border bg-muted px-3 py-2 font-mono text-sm" /></label><button className="mt-6 rounded-md bg-primary px-4 py-2 text-primary-foreground" onClick={() => setShowNewEdit(false)}>Done</button></div></div> : null}
      {overlay && <div className="integration-overlay" role="dialog" aria-modal="true" aria-label="Integration permission">
        <section className="integration-dialog">
          {overlay.kind === "connection" ? <>
            <h1>Connect {overlay.provider}</h1>
            <p>This app wants to use your {overlay.provider} account.</p>
            <div className="integration-actions">
              <button type="button" onClick={cancelInteraction}>Cancel</button>
              <button type="button" className="primary" onClick={startConnection} disabled={overlay.connecting}>
                {overlay.connecting ? "Waiting for connection…" : `Connect ${overlay.provider}`}
              </button>
            </div>
          </> : <>
            <h1>Allow this app to use {overlay.provider}?</h1>
            <label>Connection<select value={overlay.connectionId} onChange={(event) => setOverlay({ ...overlay, connectionId: event.target.value })}>
              {overlay.connections.map((connection) => <option key={connection.connection_id} value={connection.connection_id}>{connection.name}</option>)}
            </select></label>
            <div className="integration-actions">
              <button type="button" onClick={cancelInteraction}>Cancel</button>
              <button type="button" className="primary" onClick={grantPermission}>Allow</button>
            </div>
          </>}
        </section>
      </div>}
      </SandboxShell>
    </div>
  );
}
