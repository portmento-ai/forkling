import "server-only";

import { appDatabaseContext } from "./appDatabase";
import { correlationHeaders } from "./correlation";

export class SqliteBridgeError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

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

/** Executes a query only after resolving the signed-in user's private SQLite file. */
export async function executeSqliteQuery(
  appId: string,
  authSub: string,
  sql: string,
  parameters: unknown[],
  correlationId: string,
): Promise<SqliteQueryResult> {
  const context = await appDatabaseContext(appId, authSub);
  if (!context) throw new SqliteBridgeError(404, "App access was not found");
  if (context.dialect !== "sqlite") throw new SqliteBridgeError(409, "This app uses PostgreSQL, which is not available yet");

  const response = await fetch(
    `${managerUrl()}/internal/sqlite/v1/apps/${encodeURIComponent(appId)}/users/${encodeURIComponent(context.forklingUserId)}/queries`,
    {
      method: "POST",
      headers: correlationHeaders(correlationId, {
        Authorization: `Bearer ${managerToken()}`,
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({ sql, parameters }),
      cache: "no-store",
    },
  );
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = payload && typeof payload === "object" && typeof (payload as { detail?: unknown }).detail === "string"
      ? (payload as { detail: string }).detail
      : "SQLite manager request failed";
    throw new SqliteBridgeError(response.status === 400 ? 400 : 503, message);
  }
  if (!validQueryResult(payload)) throw new SqliteBridgeError(503, "SQLite manager returned an invalid response");
  return payload;
}
