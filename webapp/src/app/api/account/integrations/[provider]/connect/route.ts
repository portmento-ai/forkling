import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { BridgeError, connectAccountIntegration } from "@/lib/server/integrations";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ provider: string }> };

/** Starts a Composio connection with no app in scope; connections are the user's. */
export async function POST(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) {
    console.warn("Account connection request rejected", { requestId, status: 401, reason: "unauthenticated" });
    return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  }
  const { provider } = await context.params;
  try {
    return correlatedJson(await connectAccountIntegration(userId, provider), requestId);
  } catch (error) {
    if (error instanceof BridgeError) {
      console.warn("Account connection request rejected", { requestId, provider, status: error.status, error: error.message });
      return correlatedJson({ error: error.message, correlation_id: requestId }, requestId, { status: error.status });
    }
    console.error("Account connection request failed", { requestId, provider, error });
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: requestId }, requestId, { status: 503 });
  }
}
