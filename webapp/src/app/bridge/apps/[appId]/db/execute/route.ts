import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { executeSqliteQuery, SqliteBridgeError } from "@/lib/server/sqliteDatabase";
import { executeNeonQuery, NeonBridgeError } from "@/lib/server/neonDatabase";
import { appDatabaseDialect } from "@/lib/server/appDatabase";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string }> };

function queryBody(value: unknown): { sql: string; parameters: unknown[] } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const body = value as { sql?: unknown; parameters?: unknown };
  if (typeof body.sql !== "string" || !Array.isArray(body.parameters)) return undefined;
  return { sql: body.sql, parameters: body.parameters };
}

export async function POST(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  const { appId } = await context.params;
  const { userId } = await auth();
  if (!userId) {
    console.warn("Bridge database request rejected", { requestId, appId, status: 401, reason: "unauthenticated" });
    return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  }
  const body = queryBody(await request.json().catch(() => undefined));
  if (!body) {
    console.warn("Bridge database request rejected", { requestId, appId, status: 422, reason: "invalid_body" });
    return correlatedJson({ error: "sql and parameters are required", correlation_id: requestId }, requestId, { status: 422 });
  }
  try {
    const dialect = await appDatabaseDialect(appId, userId);
    if (!dialect) {
      console.warn("Bridge database request rejected", { requestId, appId, status: 404, reason: "app_access_not_found" });
      return correlatedJson({ error: "App access was not found", correlation_id: requestId }, requestId, { status: 404 });
    }
    console.info("Bridge database request started", { requestId, appId, dialect });
    const result = dialect === "postgres"
      ? await executeNeonQuery(appId, userId, body.sql, body.parameters, requestId)
      : await executeSqliteQuery(appId, userId, body.sql, body.parameters, requestId);
    console.info("Bridge database request completed", { requestId, appId, dialect, rowCount: result.rowCount });
    return correlatedJson(result, requestId);
  } catch (error) {
    if (error instanceof SqliteBridgeError || error instanceof NeonBridgeError) {
      console.error("Bridge database request failed", {
        requestId,
        appId,
        status: error.status,
        error: error.message,
      });
      return correlatedJson({ error: error.message, correlation_id: requestId }, requestId, { status: error.status });
    }
    console.error("Bridge database execution failed", { requestId, appId, error });
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: requestId }, requestId, { status: 503 });
  }
}
