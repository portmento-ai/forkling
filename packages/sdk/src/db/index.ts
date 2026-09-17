import type { DatabaseDialect } from "./dialect.js";
import { BridgeDatabaseDriver, type QueryResult, type SqlParameters } from "./driver.js";

export type { DatabaseDialect, QueryResult, SqlParameters };

export type Db = {
  readonly dialect?: DatabaseDialect;
  execute<Row extends Record<string, unknown>>(sql: string, parameters?: SqlParameters): Promise<QueryResult<Row>>;
};

export type CreateDbOptions = {
  dialect?: DatabaseDialect;
};

/** Create a database facade backed by the authenticated Forkling Bridge. */
export function createDb(options: CreateDbOptions = {}): Db {
  const driver = new BridgeDatabaseDriver();
  return {
    dialect: options.dialect,
    execute: driver.execute.bind(driver),
  };
}
