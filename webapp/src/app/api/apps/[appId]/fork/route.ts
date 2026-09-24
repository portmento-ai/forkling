import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { appDatabaseContext } from "@/lib/server/appDatabase";
import { correlatedJson, correlationHeaders, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  console.error("Fork request received", { requestId });
  const { userId } = await auth();
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  const { appId } = await context.params;
  const app = await appDatabaseContext(appId, userId);
  if (!app) return correlatedJson({ error: "App access was not found", correlation_id: requestId }, requestId, { status: 404 });
  const url = process.env.WORKSPACE_API_URL?.replace(/\/$/, "");
  const token = process.env.WORKSPACE_API_TOKEN;
  if (!url || !token) return correlatedJson({ error: "Workspace is not configured", correlation_id: requestId }, requestId, { status: 503 });
  try {
    const payload = await request.json().catch(() => ({})) as { name?: unknown };
    const name = typeof payload.name === "string" ? payload.name.trim() : undefined;
    const response = await fetch(`${url}/apps/${encodeURIComponent(appId)}/fork`, {
      method: "POST",
      headers: correlationHeaders(requestId, { Authorization: `Bearer ${token}`, "X-User-ID": app.forklingUserId, "X-Auth-Sub": userId }),
      body: JSON.stringify(name ? { name } : {}),
      cache: "no-store",
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok || !body || typeof body !== "object" || typeof (body as { app_id?: unknown }).app_id !== "string") {
      console.error("Workspace fork request failed", {
        requestId,
        appId,
        status: response.status,
        detail: body && typeof body === "object" && typeof (body as { detail?: unknown }).detail === "string"
          ? (body as { detail: string }).detail
          : undefined,
      });
      return correlatedJson({ error: "Fork could not be created", correlation_id: requestId }, requestId, { status: response.status || 503 });
    }
    return correlatedJson({ appId: (body as { app_id: string }).app_id }, requestId);
  } catch (error) {
    console.error("Workspace fork request failed", { requestId, appId, error });
    return correlatedJson({ error: "Workspace is unavailable", correlation_id: requestId }, requestId, { status: 503 });
  }
}
