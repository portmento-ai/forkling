/**
 * A database dialect is a future ORM/compiler concern. The Bridge chooses the
 * actual database and credentials; this value never identifies a database.
 */
export type DatabaseDialect = "sqlite" | "postgresql" | (string & {});
