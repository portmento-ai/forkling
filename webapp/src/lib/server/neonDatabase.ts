import "server-only";

import { isSchemaTables, type SchemaTable } from "@/lib/database-schema";

import { appDatabaseContext } from "./appDatabase";
import { correlationHeaders } from "./correlation";

export class NeonBridgeError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type NeonQueryMode = "read" | "write";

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

/** Reads the `detail` the Bridge sends with a failure, or a stock message. */
function failure(payload: unknown, fallback: string): string {
  return payload && typeof payload === "object" && typeof (payload as { detail?: unknown }).detail === "string"
    ? (payload as { detail: string }).detail
    : fallback;
}

/** Resolves the app's server-held connection URI, or explains why it cannot. */
async function connectionUri(appId: string, authSub: string): Promise<string> {
  const context = await appDatabaseContext(appId, authSub);
  if (!context) throw new NeonBridgeError(404, "App access was not found");
  if (context.dialect !== "postgres") throw new NeonBridgeError(409, "This app uses SQLite");
  if (!context.neonConnectionUri) throw new NeonBridgeError(503, "The collaborative database is still being provisioned");
  return context.neonConnectionUri;
}

/**
 * Executes an app-scoped query against the app's server-held Neon project.
 *
 * `mode` defaults to the Bridge's own default so the iframe bridge keeps its
 * existing read/write behaviour; callers that only read pass `"read"` to have
 * the Bridge reject anything that is not a SELECT or EXPLAIN.
 */
export async function executeNeonQuery(
  appId: string,
  authSub: string,
  sql: string,
  parameters: unknown[],
  correlationId: string,
  mode: NeonQueryMode = "write",
): Promise<NeonQueryResult> {
  const uri = await connectionUri(appId, authSub);
  const response = await fetch(`${bridgeUrl()}/internal/postgres/v1/queries`, {
    method: "POST",
    headers: correlationHeaders(correlationId, { Authorization: `Bearer ${bridgeToken()}`, "Content-Type": "application/json" }),
    body: JSON.stringify({ connectionUri: uri, sql, parameters, mode }),
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !payload || typeof payload !== "object") {
    throw new NeonBridgeError(response.status === 400 ? 400 : 503, failure(payload, "PostgreSQL query failed"));
  }
  const result = payload as Partial<NeonQueryResult>;
  if (!Array.isArray(result.rows) || typeof result.rowCount !== "number") {
    throw new NeonBridgeError(503, "Database Bridge returned an invalid query response");
  }
  return { rows: result.rows as Record<string, unknown>[], rowCount: result.rowCount };
}

/** Lists the tables and columns in the app's `public` schema. */
export async function fetchNeonSchema(
  appId: string,
  authSub: string,
  correlationId: string,
): Promise<SchemaTable[]> {
  const uri = await connectionUri(appId, authSub);
  const response = await fetch(`${bridgeUrl()}/internal/postgres/v1/schema`, {
    method: "POST",
    headers: correlationHeaders(correlationId, { Authorization: `Bearer ${bridgeToken()}`, "Content-Type": "application/json" }),
    body: JSON.stringify({ connectionUri: uri }),
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new NeonBridgeError(response.status === 400 ? 400 : 503, failure(payload, "PostgreSQL schema request failed"));
  }
  if (!isSchemaTables(payload)) throw new NeonBridgeError(503, "Database Bridge returned an invalid schema");
  return payload;
}
