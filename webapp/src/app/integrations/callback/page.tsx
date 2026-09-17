"use client";

import { useEffect } from "react";

export default function IntegrationCallbackPage() {
  useEffect(() => {
    window.opener?.postMessage({ type: "forkling:integration:callback" }, window.location.origin);
    window.setTimeout(() => window.close(), 100);
  }, []);

  return <main className="integration-callback">Connection complete. You can close this window.</main>;
}
