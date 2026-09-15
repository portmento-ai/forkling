import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

import { workspaceUserId } from "@/lib/workspace-user-id";

type RouteContext = { params: Promise<{ appId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Authentication is required" }, { status: 401 });

  const workspaceUrl = process.env.WORKSPACE_API_URL;
  const workspaceToken = process.env.WORKSPACE_API_TOKEN;
  const clerkIssuer = process.env.CLERK_OIDC_ISSUER_URL;
  if (!workspaceUrl || !workspaceToken || !clerkIssuer) {
    return NextResponse.json({ error: "Bridge is not configured" }, { status: 503 });
  }

  const { appId } = await context.params;
  let body: { provider?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 400 });
  }
  if (typeof body.provider !== "string" || !body.provider.trim()) {
    return NextResponse.json({ error: "provider is required" }, { status: 422 });
  }

  try {
    const response = await fetch(
      `${workspaceUrl.replace(/\/$/, "")}/bridge/apps/${encodeURIComponent(appId)}/integrations/require`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${workspaceToken}`,
          "Content-Type": "application/json",
          "X-User-ID": workspaceUserId(clerkIssuer, userId),
        },
        body: JSON.stringify({ provider: body.provider }),
        cache: "no-store",
      },
    );
    const payload: unknown = await response.json();
    return NextResponse.json(payload, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Workspace service is unavailable" }, { status: 503 });
  }
}
