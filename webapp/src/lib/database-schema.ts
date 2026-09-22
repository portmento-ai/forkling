/**
 * The schema shape the Bridge's `/schema` endpoints return, for both SQLite and
 * PostgreSQL.
 *
 * Unlike the integration types — which are restated in `integration-status` so
 * client modules never reach into `lib/server` — this file carries no runtime
 * code and no `server-only` marker, so the server helpers that fetch the schema
 * and the dock components that render it can share one definition.
 */

export type AppDatabaseDialect = "sqlite" | "postgres";

export type SchemaColumn = {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: boolean;
};

export type SchemaTable = {
  name: string;
  columns: SchemaColumn[];
};

/** The body of `GET /bridge/apps/[appId]/db/schema`. */
export type AppSchema = {
  tables: SchemaTable[];
  dialect: AppDatabaseDialect;
  /**
   * Whether this user may see table contents. False for collaborators on a
   * shared app, whose rows belong to everyone using it. The rows endpoint
   * enforces the same rule; this only decides whether to ask.
   */
  canPreviewRows: boolean;
};

/** Narrows an untrusted payload from the Bridge to `SchemaTable[]`. */
export function isSchemaTables(value: unknown): value is SchemaTable[] {
  return (
    Array.isArray(value) &&
    value.every((table) => {
      if (!table || typeof table !== "object") return false;
      const candidate = table as Partial<SchemaTable>;
      if (typeof candidate.name !== "string" || !Array.isArray(candidate.columns)) return false;
      return candidate.columns.every((column) => {
        if (!column || typeof column !== "object") return false;
        const field = column as Partial<SchemaColumn>;
        return typeof field.name === "string" && typeof field.type === "string";
      });
    })
  );
}
