import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { appDatabaseContext } from "@/lib/server/appDatabase";
import { canPreviewRows, fetchAppSchema } from "@/lib/server/appSchema";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";
import { NeonBridgeError } from "@/lib/server/neonDatabase";
import { SqliteBridgeError } from "@/lib/server/sqliteDatabase";

type RouteContext = { params: Promise<{ appId: string }> };

/**
 * The tables and columns in this app's database, for the dock's Database panel.
 *
 * Structure is visible to anyone with access to the app; `canPreviewRows` tells
 * the client whether to bother asking for table contents as well.
 */
export async function GET(request: NextRequest, route: RouteContext) {
  const correlationId = correlationIdFor(request);
  const { appId } = await route.params;
  const { userId } = await auth();
  if (!userId) {
    console.warn("Database schema request rejected", { correlationId, appId, status: 401, reason: "unauthenticated" });
    return correlatedJson({ error: "Authentication is required", correlation_id: correlationId }, correlationId, { status: 401 });
  }
  try {
    const context = await appDatabaseContext(appId, userId);
    if (!context) {
      console.warn("Database schema request rejected", { correlationId, appId, status: 404, reason: "app_access_not_found" });
      return correlatedJson({ error: "App access was not found", correlation_id: correlationId }, correlationId, { status: 404 });
    }
    const tables = await fetchAppSchema(context, appId, userId, correlationId);
    console.info("Database schema request completed", { correlationId, appId, dialect: context.dialect, tables: tables.length });
    return correlatedJson(
      { tables, dialect: context.dialect, canPreviewRows: canPreviewRows(context) },
      correlationId,
    );
  } catch (error) {
    if (error instanceof SqliteBridgeError || error instanceof NeonBridgeError) {
      console.warn("Database schema request failed", { correlationId, appId, status: error.status, error: error.message });
      return correlatedJson({ error: error.message, correlation_id: correlationId }, correlationId, { status: error.status });
    }
    console.error("Database schema request failed", { correlationId, appId, error });
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: correlationId }, correlationId, { status: 503 });
  }
}
