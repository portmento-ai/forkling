"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { databaseBridgeFetch } from "@/lib/database-bridge";

const BRIDGE_CONNECT_MESSAGE = "forkling:bridge:connect";
const INTEGRATION_CALLBACK_MESSAGE = "forkling:integration:callback";

type BridgeRequest = { type: "forkling:bridge:request"; id: string; method: string; params: unknown };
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

type Props = { appId: string; appUrl: string; databaseDialect: "sqlite" | "postgres" };

function failure(id: string, code: string, message: string): BridgeResponse {
  return { type: "forkling:bridge:response", id, ok: false, error: { code, message } };
}

function isBridgeRequest(value: unknown): value is BridgeRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Partial<BridgeRequest>;
  return request.type === "forkling:bridge:request" && typeof request.id === "string" && typeof request.method === "string";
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

export default function AppSandbox({ appId, appUrl, databaseDialect }: Props) {
  const { getToken } = useAuth();
  const frame = useRef<HTMLIFrameElement>(null);
  const loadTimer = useRef<number | null>(null);
  const bridgeConnected = useRef(false);
  const bridgePort = useRef<MessagePort | null>(null);
  const pending = useRef(new Map<string, PendingExecution>());
  const popupTimers = useRef(new Map<string, number>());
  const executing = useRef(new Set<string>());
  const [status, setStatus] = useState("Loading app");
  const [overlay, setOverlay] = useState<Overlay>(null);

  const finish = useCallback((requestId: string, response: BridgeResponse) => {
    const request = pending.current.get(requestId);
    if (!request) return;
    const timer = popupTimers.current.get(requestId);
    if (timer) window.clearInterval(timer);
    popupTimers.current.delete(requestId);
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
      const payload: unknown = await response.json();
      if (!response.ok || !payload || typeof payload !== "object") {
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
      const response = await databaseBridgeFetch(getToken, appId, "queries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const message = payload && typeof payload === "object" && typeof ((payload as { error?: unknown; detail?: unknown }).error ?? (payload as { detail?: unknown }).detail) === "string"
          ? String((payload as { error?: unknown; detail?: unknown }).error ?? (payload as { detail?: unknown }).detail)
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
  }, [appId, getToken]);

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
      const popup = window.open(connectUrl, "forkling-composio-connect", "popup,width=600,height=760");
      if (!popup) {
        finish(overlay.requestId, failure(overlay.requestId, "AUTH_POPUP_BLOCKED", "Allow popups to connect this integration."));
        return;
      }
      const timer = window.setInterval(() => {
        if (!popup.closed) return;
        window.clearInterval(timer);
        popupTimers.current.delete(overlay.requestId);
        finish(overlay.requestId, failure(overlay.requestId, "USER_CANCELLED", "The connection flow was cancelled."));
      }, 750);
      popupTimers.current.set(overlay.requestId, timer);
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

  const connectBridge = useCallback(() => {
    if (bridgeConnected.current) return;
    const target = frame.current?.contentWindow;
    if (!target) return;
    bridgeConnected.current = true;
    if (loadTimer.current !== null) window.clearTimeout(loadTimer.current);
    bridgePort.current?.close();
    const channel = new MessageChannel();
    bridgePort.current = channel.port1;
    channel.port1.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (!isBridgeRequest(event.data)) return;
      void handleBridgeRequest(event.data).then((response) => channel.port1.postMessage(response));
    });
    channel.port1.start();
    target.postMessage({ type: BRIDGE_CONNECT_MESSAGE, databaseDialect }, "*", [channel.port2]);
    setStatus("App loaded");
  }, [databaseDialect, handleBridgeRequest]);

  useEffect(() => {
    const timer = window.setTimeout(connectBridge, 1000);
    return () => window.clearTimeout(timer);
  }, [connectBridge]);

  const handleFrameError = useCallback(() => {
    if (loadTimer.current !== null) window.clearTimeout(loadTimer.current);
    setStatus("App failed to load");
  }, []);

  useEffect(() => {
    loadTimer.current = window.setTimeout(() => setStatus("App failed to load (iframe timeout)"), 10000);
    return () => {
      if (loadTimer.current !== null) window.clearTimeout(loadTimer.current);
    };
  }, [appUrl]);

  useEffect(() => {
    const onCallback = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin || !event.data || typeof event.data !== "object") return;
      if ((event.data as { type?: unknown }).type !== INTEGRATION_CALLBACK_MESSAGE || !overlay || overlay.kind !== "connection") return;
      const timer = popupTimers.current.get(overlay.requestId);
      if (timer) window.clearInterval(timer);
      popupTimers.current.delete(overlay.requestId);
      void executePending(overlay.requestId, true);
    };
    window.addEventListener("message", onCallback);
    return () => window.removeEventListener("message", onCallback);
  }, [executePending, overlay]);

  useEffect(() => () => {
    bridgePort.current?.close();
    for (const timer of popupTimers.current.values()) window.clearInterval(timer);
    for (const [requestId, request] of pending.current) request.resolve(failure(requestId, "BRIDGE_CLOSED", "Forkling closed the integration request."));
    pending.current.clear();
  }, []);

  return (
    <main className="sandbox-page">
      <p className="sandbox-status" aria-live="polite">{status}</p>
      <iframe ref={frame} className="app-frame" src={appUrl} title={`App ${appId}`}
        sandbox="allow-scripts allow-same-origin allow-forms" referrerPolicy="no-referrer" onLoad={connectBridge} onError={handleFrameError} />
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
    </main>
  );
}
