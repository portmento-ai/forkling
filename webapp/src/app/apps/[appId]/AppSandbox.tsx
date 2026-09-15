"use client";

import { useEffect, useRef, useState } from "react";

type BridgeRequest = {
  type: "bridge:integrations.require";
  requestId: string;
  provider: string;
};

type Props = { appId: string; appUrl: string };

function isBridgeRequest(value: unknown): value is BridgeRequest {
  if (!value || typeof value !== "object") return false;
  const request = value as Partial<BridgeRequest>;
  return request.type === "bridge:integrations.require" &&
    typeof request.requestId === "string" && typeof request.provider === "string";
}

export default function AppSandbox({ appId, appUrl }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState("Loading app");

  useEffect(() => {
    async function onMessage(event: MessageEvent<unknown>) {
      if (event.source !== frame.current?.contentWindow || !isBridgeRequest(event.data)) return;

      setStatus(`Checking ${event.data.provider}`);
      const response = await fetch(`/bridge/apps/${appId}/integrations/require`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: event.data.provider }),
      });
      const result: unknown = await response.json();
      frame.current?.contentWindow?.postMessage({
        type: "bridge:integrations.result",
        requestId: event.data.requestId,
        ok: response.ok,
        result,
      }, "*");
      setStatus(response.ok ? "App loaded" : "Integration check failed");
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [appId]);

  return (
    <main className="sandbox-page">
      <p className="sandbox-status" aria-live="polite">{status}</p>
      <iframe ref={frame} className="app-frame" src={appUrl} title={`App ${appId}`}
        sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer"
        onLoad={() => setStatus("App loaded")} />
    </main>
  );
}
