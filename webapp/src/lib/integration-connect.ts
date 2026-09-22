/**
 * The browser side of a Composio connection: opening the popup, noticing that
 * the user closed it, and hearing back from `/integrations/callback`.
 *
 * Shared by the in-sandbox permission overlay and the Integrations panel so both
 * use one popup name, one poll interval, and one message contract.
 */

export const INTEGRATION_CALLBACK_MESSAGE = "forkling:integration:callback";
export const CONNECT_POPUP_NAME = "forkling-composio-connect";
export const CONNECT_POPUP_FEATURES = "popup,width=600,height=760";
export const CONNECT_POPUP_POLL_MS = 750;

export type ConnectOutcome = "completed" | "cancelled" | "blocked";

/** Opens the connection popup. `null` means the browser blocked it. */
export function openConnectPopup(connectUrl: string): Window | null {
  return window.open(connectUrl, CONNECT_POPUP_NAME, CONNECT_POPUP_FEATURES);
}

/**
 * Calls back once the popup is gone, which is how a cancelled flow is detected —
 * a closed popup sends no message. Returns an unsubscribe.
 */
export function watchConnectPopup(popup: Window, onClosed: () => void): () => void {
  const timer = window.setInterval(() => {
    if (!popup.closed) return;
    window.clearInterval(timer);
    onClosed();
  }, CONNECT_POPUP_POLL_MS);
  return () => window.clearInterval(timer);
}

/**
 * Listens for the callback page's completion message. The type check is
 * load-bearing: this window also receives the sandboxed iframe's bridge
 * traffic. Returns an unsubscribe.
 */
export function onIntegrationCallback(listener: () => void): () => void {
  const onMessage = (event: MessageEvent<unknown>) => {
    if (event.origin !== window.location.origin || !event.data || typeof event.data !== "object") return;
    if ((event.data as { type?: unknown }).type !== INTEGRATION_CALLBACK_MESSAGE) return;
    listener();
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}

/**
 * Opens the popup and settles once the flow completes, is cancelled, or was
 * blocked. For callers that just want the outcome; the sandbox overlay uses the
 * pieces above directly because it has to route each outcome to a different
 * bridge error code.
 *
 * Pass a signal tied to the component: if the panel unmounts mid-OAuth the
 * interval and listener must come down rather than leak.
 */
export function openIntegrationConnect(
  connectUrl: string,
  options?: { signal?: AbortSignal },
): Promise<ConnectOutcome> {
  return new Promise((resolve) => {
    const popup = openConnectPopup(connectUrl);
    if (!popup) {
      resolve("blocked");
      return;
    }
    let settled = false;
    const settle = (outcome: ConnectOutcome) => {
      if (settled) return;
      settled = true;
      stopWatching();
      stopListening();
      options?.signal?.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const onAbort = () => settle("cancelled");
    const stopWatching = watchConnectPopup(popup, () => settle("cancelled"));
    const stopListening = onIntegrationCallback(() => settle("completed"));
    options?.signal?.addEventListener("abort", onAbort);
  });
}
