import { auth } from "@clerk/nextjs/server";

import { BridgeError, connectIntegration } from "@/lib/server/integrations";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string; provider: string }> };

export async function POST(request: Request, context: RouteContext) {
  const correlationId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: correlationId }, correlationId, { status: 401 });
  const { appId, provider } = await context.params;
  try {
    return correlatedJson(await connectIntegration(appId, userId, provider), correlationId);
  } catch (error) {
    if (error instanceof BridgeError) {
      console.warn("Bridge connection request rejected", { correlationId, appId, provider, status: error.status, error: error.message });
      return correlatedJson({ error: error.message, correlation_id: correlationId }, correlationId, { status: error.status });
    }
    console.error("Bridge Connect Link request failed", error);
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: correlationId }, correlationId, { status: 503 });
  }
}
