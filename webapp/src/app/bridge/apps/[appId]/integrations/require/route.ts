import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { BridgeError, requireIntegration } from "@/lib/server/integrations";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const correlationId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: correlationId }, correlationId, { status: 401 });
  let body: { provider?: unknown };
  try {
    body = await request.json();
  } catch {
    return correlatedJson({ error: "Expected JSON body", correlation_id: correlationId }, correlationId, { status: 400 });
  }
  if (typeof body.provider !== "string") return correlatedJson({ error: "provider is required", correlation_id: correlationId }, correlationId, { status: 422 });
  try {
    return correlatedJson(await requireIntegration((await context.params).appId, userId, body.provider), correlationId);
  } catch (error) {
    if (error instanceof BridgeError) return correlatedJson({ error: error.message, correlation_id: correlationId }, correlationId, { status: error.status });
    console.error("Bridge integration request failed", error);
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: correlationId }, correlationId, { status: 503 });
  }
}
