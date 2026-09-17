import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type Dialect,
} from "kysely";

import { getForklingDatabaseDialect } from "../bridge/client.js";
import { BridgeDatabaseDriver } from "./driver.js";

export type { DatabaseDialect } from "./dialect.js";

function bridgeDialect(): Dialect {
  const driver = new BridgeDatabaseDriver();
  if (getForklingDatabaseDialect() === "sqlite") {
    return {
      createDriver: () => driver,
      createAdapter: () => new SqliteAdapter(),
      createQueryCompiler: () => new SqliteQueryCompiler(),
      createIntrospector: (db) => new SqliteIntrospector(db),
    };
  }
  return {
    createDriver: () => driver,
    createAdapter: () => new PostgresAdapter(),
    createQueryCompiler: () => new PostgresQueryCompiler(),
    createIntrospector: (db) => new PostgresIntrospector(db),
  };
}

/**
 * Create a Kysely client for this Forkling app. The trusted parent selects the
 * SQLite or PostgreSQL dialect during Bridge initialization.
 */
export function createDb<Database>(): Kysely<Database> {
  return new Kysely<Database>({ dialect: bridgeDialect() });
}
