import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { BridgeError, listAppIntegrations } from "@/lib/server/integrations";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string }> };

/** The integrations this app uses, with the caller's connection state for each. */
export async function GET(request: NextRequest, context: RouteContext) {
  const correlationId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: correlationId }, correlationId, { status: 401 });
  const { appId } = await context.params;
  try {
    return correlatedJson(await listAppIntegrations(appId, userId), correlationId);
  } catch (error) {
    if (error instanceof BridgeError) {
      console.warn("Integration list rejected", { correlationId, appId, status: error.status, error: error.message });
      return correlatedJson({ error: error.message, correlation_id: correlationId }, correlationId, { status: error.status });
    }
    console.error("Integration list failed", { correlationId, appId, error });
    return correlatedJson({ error: "Integrations could not be loaded", correlation_id: correlationId }, correlationId, { status: 503 });
  }
}
