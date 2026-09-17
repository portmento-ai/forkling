import { getForklingBridge } from "../bridge/client.js";

export type SqlParameters = readonly unknown[] | Readonly<Record<string, unknown>>;

export type QueryResult<Row extends Record<string, unknown> = Record<string, unknown>> = {
  rows: readonly Row[];
  rowCount: number;
};

/** Keeps the public database facade separate from the Bridge transport. */
export class BridgeDatabaseDriver {
  async execute<Row extends Record<string, unknown>>(
    sql: string,
    parameters?: SqlParameters,
  ): Promise<QueryResult<Row>> {
    if (!sql.trim()) throw new Error("SQL must not be blank.");
    return getForklingBridge().call<QueryResult<Row>>("db.execute", { sql, parameters });
  }
}
