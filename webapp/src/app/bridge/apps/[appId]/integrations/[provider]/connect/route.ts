import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { BridgeError, connectIntegration } from "@/lib/server/integrations";

type RouteContext = { params: Promise<{ appId: string; provider: string }> };

export async function POST(_request: Request, context: RouteContext) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Authentication is required" }, { status: 401 });
  const { appId, provider } = await context.params;
  try {
    return NextResponse.json(await connectIntegration(appId, userId, provider));
  } catch (error) {
    if (error instanceof BridgeError) {
      console.warn("Bridge connection request rejected", { appId, provider, status: error.status, error: error.message });
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Bridge Connect Link request failed", error);
    return NextResponse.json({ error: "Bridge is unavailable" }, { status: 503 });
  }
}
