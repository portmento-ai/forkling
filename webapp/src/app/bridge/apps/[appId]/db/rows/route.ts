import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { appDatabaseContext } from "@/lib/server/appDatabase";
import { canPreviewRows, fetchAppSchema } from "@/lib/server/appSchema";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";
import { executeNeonQuery, NeonBridgeError } from "@/lib/server/neonDatabase";
import { executeSqliteQuery, SqliteBridgeError } from "@/lib/server/sqliteDatabase";

type RouteContext = { params: Promise<{ appId: string }> };

/** Enough to show the shape of the data without turning the dock into a report. */
const PREVIEW_ROWS = 5;

/**
 * A handful of rows from one table, for the dock's Database panel.
 *
 * The table name arrives from the browser but is never interpolated: it is
 * matched against the schema the Bridge just reported, and the statement is
 * built from the Bridge's own copy of the name. SQL identifiers cannot be bound
 * as parameters, so provenance is the defence — the quoting below is a second
 * line, as is running the statement in the Bridge's read-only mode.
 */
export async function GET(request: NextRequest, route: RouteContext) {
  const correlationId = correlationIdFor(request);
  const { appId } = await route.params;
  const { userId } = await auth();
  if (!userId) {
    console.warn("Database rows request rejected", { correlationId, appId, status: 401, reason: "unauthenticated" });
    return correlatedJson({ error: "Authentication is required", correlation_id: correlationId }, correlationId, { status: 401 });
  }
  const requested = request.nextUrl.searchParams.get("table");
  if (!requested) {
    return correlatedJson({ error: "table is required", correlation_id: correlationId }, correlationId, { status: 422 });
  }
  try {
    const context = await appDatabaseContext(appId, userId);
    if (!context) {
      console.warn("Database rows request rejected", { correlationId, appId, status: 404, reason: "app_access_not_found" });
      return correlatedJson({ error: "App access was not found", correlation_id: correlationId }, correlationId, { status: 404 });
    }
    if (!canPreviewRows(context)) {
      console.warn("Database rows request rejected", { correlationId, appId, status: 403, reason: "not_app_owner" });
      return correlatedJson(
        { error: "Only the app owner can preview rows on a shared app", correlation_id: correlationId },
        correlationId,
        { status: 403 },
      );
    }

    const tables = await fetchAppSchema(context, appId, userId, correlationId);
    const table = tables.find((candidate) => candidate.name === requested);
    if (!table) {
      console.warn("Database rows request rejected", { correlationId, appId, status: 404, reason: "table_not_found" });
      return correlatedJson({ error: "Table was not found", correlation_id: correlationId }, correlationId, { status: 404 });
    }

    const sql = `select * from "${table.name.replaceAll('"', '""')}" limit ${PREVIEW_ROWS}`;
    const result = context.dialect === "postgres"
      ? await executeNeonQuery(appId, userId, sql, [], correlationId, "read")
      : await executeSqliteQuery(appId, userId, sql, [], correlationId, "read");
    console.info("Database rows request completed", { correlationId, appId, dialect: context.dialect, rowCount: result.rowCount });
    return correlatedJson({ rows: result.rows, columns: table.columns.map((column) => column.name) }, correlationId);
  } catch (error) {
    if (error instanceof SqliteBridgeError || error instanceof NeonBridgeError) {
      console.warn("Database rows request failed", { correlationId, appId, status: error.status, error: error.message });
      return correlatedJson({ error: error.message, correlation_id: correlationId }, correlationId, { status: error.status });
    }
    console.error("Database rows request failed", { correlationId, appId, error });
    return correlatedJson({ error: "Bridge is unavailable", correlation_id: correlationId }, correlationId, { status: 503 });
  }
}
