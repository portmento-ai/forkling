import "server-only";

import { appDatabaseContext } from "./appDatabase";
import { correlationHeaders } from "./correlation";

export class NeonBridgeError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type NeonQueryResult = {
  rows: Record<string, unknown>[];
  rowCount: number;
};

function bridgeUrl(): string {
  const value = process.env.SQLITE_MANAGER_URL;
  if (!value) throw new NeonBridgeError(503, "Database Bridge is not configured");
  return value.replace(/\/$/, "");
}

function bridgeToken(): string {
  const value = process.env.SQLITE_MANAGER_API_TOKEN;
  if (!value) throw new NeonBridgeError(503, "Database Bridge is not configured");
  return value;
}

/** Executes an app-scoped query against the app's server-held Neon project. */
export async function executeNeonQuery(
  appId: string,
  authSub: string,
  sql: string,
  parameters: unknown[],
  correlationId: string,
): Promise<NeonQueryResult> {
  const context = await appDatabaseContext(appId, authSub);
  if (!context) throw new NeonBridgeError(404, "App access was not found");
  if (context.dialect !== "postgres") throw new NeonBridgeError(409, "This app uses SQLite");
  if (!context.neonConnectionUri) throw new NeonBridgeError(503, "The collaborative database is still being provisioned");
  const response = await fetch(`${bridgeUrl()}/internal/postgres/v1/queries`, {
    method: "POST",
    headers: correlationHeaders(correlationId, { Authorization: `Bearer ${bridgeToken()}`, "Content-Type": "application/json" }),
    body: JSON.stringify({ connectionUri: context.neonConnectionUri, sql, parameters }),
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !payload || typeof payload !== "object") {
    const message = payload && typeof payload === "object" && typeof (payload as { detail?: unknown }).detail === "string"
      ? (payload as { detail: string }).detail
      : "PostgreSQL query failed";
    throw new NeonBridgeError(response.status === 400 ? 400 : 503, message);
  }
  const result = payload as Partial<NeonQueryResult>;
  if (!Array.isArray(result.rows) || typeof result.rowCount !== "number") {
    throw new NeonBridgeError(503, "Database Bridge returned an invalid query response");
  }
  return { rows: result.rows as Record<string, unknown>[], rowCount: result.rowCount };
}
