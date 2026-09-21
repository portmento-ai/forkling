import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { BridgeError, executeIntegration } from "@/lib/server/integrations";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const correlationId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: correlationId }, correlationId, { status: 401 });
  let body: { tool?: unknown; input?: unknown };
  try {
    body = await request.json();
  } catch {
    return correlatedJson({ error: "Expected JSON body", correlation_id: correlationId }, correlationId, { status: 400 });
  }
  if (typeof body.tool !== "string") return correlatedJson({ error: "tool is required", correlation_id: correlationId }, correlationId, { status: 422 });
  const { appId } = await context.params;
  try {
    return correlatedJson(await executeIntegration(appId, userId, body.tool, body.input), correlationId);
  } catch (error) {
    if (error instanceof BridgeError) {
      console.warn("Bridge integration execution rejected", { correlationId, appId, tool: body.tool, status: error.status, error: error.message });
      return correlatedJson({ error: error.message, correlation_id: correlationId }, correlationId, { status: error.status });
    }
    console.error("Bridge integration execution failed", error);
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: correlationId }, correlationId, { status: 503 });
  }
}
