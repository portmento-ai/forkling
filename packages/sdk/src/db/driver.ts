import type {
  CompiledQuery,
  DatabaseConnection,
  Driver,
  QueryResult,
  TransactionSettings,
} from "kysely";

import { getForklingBridge } from "../bridge/client.js";

type BridgeQueryResult<Row> = {
  rows: Row[];
  rowCount?: number;
};

/** Kysely connection that delegates compiled SQL to Forkling's Bridge. */
export class BridgeDatabaseConnection implements DatabaseConnection {
  async executeQuery<Row>(compiledQuery: CompiledQuery): Promise<QueryResult<Row>> {
    const result = await getForklingBridge().call<BridgeQueryResult<Row>>("db.execute", {
      sql: compiledQuery.sql,
      parameters: compiledQuery.parameters,
    });
    return {
      rows: result.rows,
      ...(result.rowCount === undefined ? {} : { numAffectedRows: BigInt(result.rowCount) }),
    };
  }

  async *streamQuery<Row>(): AsyncIterableIterator<QueryResult<Row>> {
    throw new Error("Streaming database queries are not available yet.");
  }
}

/**
 * Browser-safe Kysely driver. It has no database credentials or direct network
 * transport; each compiled query is sent through the initialized Bridge.
 */
export class BridgeDatabaseDriver implements Driver {
  private readonly connection = new BridgeDatabaseConnection();

  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    return this.connection;
  }

  async beginTransaction(_connection: DatabaseConnection, _settings: TransactionSettings): Promise<void> {
    throw new Error("Database transactions are not available yet.");
  }

  async commitTransaction(_connection: DatabaseConnection): Promise<void> {
    throw new Error("Database transactions are not available yet.");
  }

  async rollbackTransaction(_connection: DatabaseConnection): Promise<void> {
    throw new Error("Database transactions are not available yet.");
  }

  async releaseConnection(_connection: DatabaseConnection): Promise<void> {}

  async destroy(): Promise<void> {}

  async savepoint(): Promise<void> {
    throw new Error("Database transactions are not available yet.");
  }

  async rollbackToSavepoint(): Promise<void> {
    throw new Error("Database transactions are not available yet.");
  }

  async releaseSavepoint(): Promise<void> {
    throw new Error("Database transactions are not available yet.");
  }
}
