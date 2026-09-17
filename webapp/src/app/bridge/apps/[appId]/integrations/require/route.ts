import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import { BridgeError, requireIntegration } from "@/lib/server/integrations";

type RouteContext = { params: Promise<{ appId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Authentication is required" }, { status: 401 });
  let body: { provider?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 400 });
  }
  if (typeof body.provider !== "string") return NextResponse.json({ error: "provider is required" }, { status: 422 });
  try {
    return NextResponse.json(await requireIntegration((await context.params).appId, userId, body.provider));
  } catch (error) {
    if (error instanceof BridgeError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Bridge integration request failed", error);
    return NextResponse.json({ error: "Bridge is unavailable" }, { status: 503 });
  }
}
