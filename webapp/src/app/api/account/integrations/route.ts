import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { BridgeError, listAccountIntegrations } from "@/lib/server/integrations";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

/** Every integration the caller's apps use, grouped by provider. */
export async function GET(request: NextRequest) {
  const requestId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) {
    console.warn("Account integration list rejected", { requestId, status: 401, reason: "unauthenticated" });
    return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  }
  try {
    const result = await listAccountIntegrations(userId);
    console.info("Account integration list completed", { requestId, count: result.integrations.length, stale: result.stale });
    return correlatedJson(result, requestId);
  } catch (error) {
    if (error instanceof BridgeError) {
      console.warn("Account integration list rejected", { requestId, status: error.status, error: error.message });
      return correlatedJson({ error: error.message, correlation_id: requestId }, requestId, { status: error.status });
    }
    console.error("Account integration list failed", { requestId, error });
    return correlatedJson({ error: "Integrations could not be loaded", correlation_id: requestId }, requestId, { status: 503 });
  }
}
