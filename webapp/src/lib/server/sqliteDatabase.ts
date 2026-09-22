import "server-only";

import { isSchemaTables, type SchemaTable } from "@/lib/database-schema";

import { appDatabaseContext } from "./appDatabase";
import { correlationHeaders } from "./correlation";

export class SqliteBridgeError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type SqliteQueryMode = "read" | "write";

type SqliteQueryResult = {
  rows: unknown[];
  rowCount: number;
};

function managerUrl(): string {
  const value = process.env.SQLITE_MANAGER_URL;
  if (!value) throw new SqliteBridgeError(503, "SQLITE_MANAGER_URL is not configured");
  return value.replace(/\/$/, "");
}

function managerToken(): string {
  const value = process.env.SQLITE_MANAGER_API_TOKEN;
  if (!value) throw new SqliteBridgeError(503, "SQLITE_MANAGER_API_TOKEN is not configured");
  return value;
}

function validQueryResult(value: unknown): value is SqliteQueryResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<SqliteQueryResult>;
  return Array.isArray(result.rows) && typeof result.rowCount === "number";
}

/** Reads the `detail` the manager sends with a failure, or a stock message. */
function failure(payload: unknown, fallback: string): string {
  return payload && typeof payload === "object" && typeof (payload as { detail?: unknown }).detail === "string"
    ? (payload as { detail: string }).detail
    : fallback;
}

/** Resolves the signed-in user's private SQLite file, or explains why it cannot. */
async function sqliteContext(appId: string, authSub: string) {
  const context = await appDatabaseContext(appId, authSub);
  if (!context) throw new SqliteBridgeError(404, "App access was not found");
  if (context.dialect !== "sqlite") throw new SqliteBridgeError(409, "This app uses PostgreSQL, which is not available yet");
  return context;
}

/**
 * Executes a query only after resolving the signed-in user's private SQLite file.
 *
 * `mode` defaults to the manager's own default so the iframe bridge keeps its
 * existing read/write behaviour; callers that only read pass `"read"` to have
 * the manager reject anything that is not a SELECT or EXPLAIN.
 */
export async function executeSqliteQuery(
  appId: string,
  authSub: string,
  sql: string,
  parameters: unknown[],
  correlationId: string,
  mode: SqliteQueryMode = "write",
): Promise<SqliteQueryResult> {
  const context = await sqliteContext(appId, authSub);

  const response = await fetch(
    `${managerUrl()}/internal/sqlite/v1/apps/${encodeURIComponent(appId)}/users/${encodeURIComponent(context.forklingUserId)}/queries`,
    {
      method: "POST",
      headers: correlationHeaders(correlationId, {
        Authorization: `Bearer ${managerToken()}`,
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({ sql, parameters, mode }),
      cache: "no-store",
    },
  );
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new SqliteBridgeError(response.status === 400 ? 400 : 503, failure(payload, "SQLite manager request failed"));
  }
  if (!validQueryResult(payload)) throw new SqliteBridgeError(503, "SQLite manager returned an invalid response");
  return payload;
}

/** Lists the tables and columns in the signed-in user's private SQLite file. */
export async function fetchSqliteSchema(
  appId: string,
  authSub: string,
  correlationId: string,
): Promise<SchemaTable[]> {
  const context = await sqliteContext(appId, authSub);

  const response = await fetch(
    `${managerUrl()}/internal/sqlite/v1/apps/${encodeURIComponent(appId)}/users/${encodeURIComponent(context.forklingUserId)}/schema`,
    {
      method: "GET",
      headers: correlationHeaders(correlationId, { Authorization: `Bearer ${managerToken()}` }),
      cache: "no-store",
    },
  );
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    // The manager 404s a file it has never created; an app whose database has
    // not been provisioned yet simply has no tables to show.
    if (response.status === 404) return [];
    throw new SqliteBridgeError(response.status === 400 ? 400 : 503, failure(payload, "SQLite manager request failed"));
  }
  if (!isSchemaTables(payload)) throw new SqliteBridgeError(503, "SQLite manager returned an invalid schema");
  return payload;
}
