import "server-only";

import type { SchemaTable } from "@/lib/database-schema";

import type { AppDatabaseContext } from "./appDatabase";
import { fetchNeonSchema } from "./neonDatabase";
import { fetchSqliteSchema } from "./sqliteDatabase";

/** Lists the app's tables from whichever backend holds its database. */
export function fetchAppSchema(
  context: AppDatabaseContext,
  appId: string,
  authSub: string,
  correlationId: string,
): Promise<SchemaTable[]> {
  return context.dialect === "postgres"
    ? fetchNeonSchema(appId, authSub, correlationId)
    : fetchSqliteSchema(appId, authSub, correlationId);
}

/**
 * Whether this user may read table contents.
 *
 * A personal app's SQLite file holds only the caller's own rows, so there is
 * nothing to withhold. A collaborative app's PostgreSQL tables are shared by
 * everyone using it, so only the owner sees the data; other collaborators still
 * get the structure. The single place this rule is decided — the schema route
 * reports it, the rows route enforces it.
 */
export function canPreviewRows(context: AppDatabaseContext): boolean {
  return context.dialect === "sqlite" || context.owned;
}
