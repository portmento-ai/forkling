import "server-only";

import { Pool } from "pg";

export type AppDatabaseDialect = "sqlite" | "postgres";

export type AppDatabaseContext = {
  dialect: AppDatabaseDialect;
  forklingUserId: string;
  liveUrl?: string;
  neonConnectionUri?: string;
};

let pool: Pool | undefined;

function database(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured");
  pool ??= new Pool({ connectionString });
  return pool;
}

/** Resolve database mode and private storage identity for an authenticated app user. */
export async function appDatabaseContext(appId: string, authSub: string): Promise<AppDatabaseContext | undefined> {
  const result = await database().query<{ database_mode: string; user_uuid: string; neon_connection_uri: string | null; live_url: string | null }>(`
    select a.database_mode, a.neon_connection_uri, a.live_url, u.uuid as user_uuid
    from app a
    join app_user_instance instance on instance.app_id = a.id
    join "user" u on u.id = instance.user_id
    where a.uuid = $1 and u.auth_sub = $2
    limit 1
  `, [appId, authSub]);
  const row = result.rows[0];
  if (!row) return undefined;
  return {
    dialect: row.database_mode === "collaborative" ? "postgres" : "sqlite",
    forklingUserId: row.user_uuid,
    ...(row.live_url ? { liveUrl: row.live_url } : {}),
    ...(row.neon_connection_uri ? { neonConnectionUri: row.neon_connection_uri } : {}),
  };
}

export async function appDatabaseDialect(appId: string, authSub: string): Promise<AppDatabaseDialect | undefined> {
  return (await appDatabaseContext(appId, authSub))?.dialect;
}
