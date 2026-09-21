import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import { BridgeError, executeIntegration } from "@/lib/server/integrations";

type RouteContext = { params: Promise<{ appId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Authentication is required" }, { status: 401 });
  let body: { tool?: unknown; input?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 400 });
  }
  if (typeof body.tool !== "string") return NextResponse.json({ error: "tool is required" }, { status: 422 });
  const { appId } = await context.params;
  try {
    return NextResponse.json(await executeIntegration(appId, userId, body.tool, body.input));
  } catch (error) {
    if (error instanceof BridgeError) {
      console.warn("Bridge integration execution rejected", { appId, tool: body.tool, status: error.status, error: error.message });
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Bridge integration execution failed", error);
    return NextResponse.json({ error: "Bridge is unavailable" }, { status: 503 });
  }
}
