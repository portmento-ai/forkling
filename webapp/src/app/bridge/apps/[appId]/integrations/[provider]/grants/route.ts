import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { BridgeError, grantIntegration } from "@/lib/server/integrations";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string; provider: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const correlationId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: correlationId }, correlationId, { status: 401 });
  let body: { connection_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return correlatedJson({ error: "Expected JSON body", correlation_id: correlationId }, correlationId, { status: 400 });
  }
  if (typeof body.connection_id !== "string") return correlatedJson({ error: "connection_id is required", correlation_id: correlationId }, correlationId, { status: 422 });
  try {
    const { appId, provider } = await context.params;
    return correlatedJson(await grantIntegration(appId, userId, provider, body.connection_id), correlationId);
  } catch (error) {
    if (error instanceof BridgeError) return correlatedJson({ error: error.message, correlation_id: correlationId }, correlationId, { status: error.status });
    console.error("Bridge grant request failed", error);
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: correlationId }, correlationId, { status: 503 });
  }
}
