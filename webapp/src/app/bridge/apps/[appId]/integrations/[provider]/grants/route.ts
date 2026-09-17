import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import { BridgeError, grantIntegration } from "@/lib/server/integrations";

type RouteContext = { params: Promise<{ appId: string; provider: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Authentication is required" }, { status: 401 });
  let body: { connection_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 400 });
  }
  if (typeof body.connection_id !== "string") return NextResponse.json({ error: "connection_id is required" }, { status: 422 });
  try {
    const { appId, provider } = await context.params;
    return NextResponse.json(await grantIntegration(appId, userId, provider, body.connection_id));
  } catch (error) {
    if (error instanceof BridgeError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Bridge grant request failed", error);
    return NextResponse.json({ error: "Bridge is unavailable" }, { status: 503 });
  }
}
