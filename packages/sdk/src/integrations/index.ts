import { getForklingBridge } from "../bridge/client.js";

export type IntegrationActionInput = Record<string, unknown>;

/**
 * Execute a Forkling integration action.
 *
 * The Promise remains pending while Forkling obtains a connection or the
 * user's app-specific approval outside the generated iframe.
 */
async function execute<TResult = unknown>(
  provider: string,
  action: string,
  input: IntegrationActionInput,
): Promise<TResult> {
  if (!provider.trim() || !action.trim()) {
    throw new Error("Integration provider and action are required.");
  }
  return getForklingBridge().call<TResult>("integrations.execute", { provider, action, input });
}

export const integrations = Object.freeze({ execute });
