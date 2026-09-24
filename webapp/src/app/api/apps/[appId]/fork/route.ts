import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { appDatabaseContext, listOwnedAppForks } from "@/lib/server/appDatabase";
import { correlatedJson, correlationHeaders, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  try {
    const { userId } = await auth();
    if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
    const { appId } = await context.params;
    const forks = await listOwnedAppForks(appId, userId);
    if (!forks) return correlatedJson({ error: "App access was not found", correlation_id: requestId }, requestId, { status: 404 });
    return correlatedJson({ forks }, requestId);
  } catch (error) {
    console.error("List forks failed", { requestId, error });
    return correlatedJson({ error: "Forks could not be loaded", correlation_id: requestId }, requestId, { status: 500 });
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  try {
    console.error("Fork request received", { requestId });
    const { userId } = await auth();
    if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
    const { appId } = await context.params;
    const app = await appDatabaseContext(appId, userId);
    if (!app) return correlatedJson({ error: "App access was not found", correlation_id: requestId }, requestId, { status: 404 });
    const url = process.env.WORKSPACE_API_URL?.replace(/\/$/, "");
    const token = process.env.WORKSPACE_API_TOKEN;
    if (!url || !token) {
      console.error("Workspace fork configuration is missing", {
        requestId,
        hasWorkspaceApiUrl: Boolean(url),
        hasWorkspaceApiToken: Boolean(token),
      });
      return correlatedJson({ error: "Workspace is not configured", correlation_id: requestId }, requestId, { status: 503 });
    }
    const payload = await request.json().catch(() => ({})) as { name?: unknown; forkAppId?: unknown };
    const name = typeof payload.name === "string" ? payload.name.trim() : undefined;
    const forkAppId = typeof payload.forkAppId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.forkAppId)
      ? payload.forkAppId
      : crypto.randomUUID();
    const response = await fetch(`${url}/apps/${encodeURIComponent(appId)}/fork`, {
      method: "POST",
      headers: correlationHeaders(requestId, { Authorization: `Bearer ${token}`, "X-User-ID": app.forklingUserId, "X-Auth-Sub": userId }),
      body: JSON.stringify({ ...(name ? { name } : {}), fork_app_id: forkAppId }),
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
    console.error("Fork route failed", { requestId, error });
    return correlatedJson({ error: "Workspace is unavailable", correlation_id: requestId }, requestId, { status: 503 });
  }
}
