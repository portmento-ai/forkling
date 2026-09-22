import "server-only";

import { Pool } from "pg";

import type { AppDatabaseDialect } from "@/lib/database-schema";

export type { AppDatabaseDialect };

export type AppDatabaseContext = {
  dialect: AppDatabaseDialect;
  name: string;
  forklingUserId: string;
  /** Whether this user owns the app, as opposed to holding an instance of it. */
  owned: boolean;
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

/** Resolve app name, database mode and private storage identity for an authenticated app user. */
export async function appDatabaseContext(appId: string, authSub: string): Promise<AppDatabaseContext | undefined> {
  const result = await database().query<{ database_mode: string; name: string; user_uuid: string; owned: boolean; neon_connection_uri: string | null; live_url: string | null }>(`
    select a.database_mode, a.name, a.neon_connection_uri, a.live_url, u.uuid as user_uuid,
           a.owner = u.id as owned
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
    name: row.name,
    forklingUserId: row.user_uuid,
    owned: row.owned,
    ...(row.live_url ? { liveUrl: row.live_url } : {}),
    ...(row.neon_connection_uri ? { neonConnectionUri: row.neon_connection_uri } : {}),
  };
}

export async function appDatabaseDialect(appId: string, authSub: string): Promise<AppDatabaseDialect | undefined> {
  return (await appDatabaseContext(appId, authSub))?.dialect;
}

/** Postgres unique-violation. The `user` table has unique indexes on email and auth_sub. */
const UNIQUE_VIOLATION = "23505";

export class ProfileConflictError extends Error {}

/**
 * Mirror a Clerk profile onto the platform user row.
 *
 * Clerk owns identity; this only keeps the local copy that `appDatabaseContext`
 * and the workspace service read. Row creation stays with the workspace service
 * (`UserService.save_profile`), so a missing row is reported rather than inserted.
 */
export async function updateUserProfile(authSub: string, name: string, email: string): Promise<boolean> {
  try {
    const result = await database().query(
      `update "user" set name = $1, email = $2 where auth_sub = $3`,
      [name, email, authSub],
    );
    return (result.rowCount ?? 0) > 0;
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION) {
      throw new ProfileConflictError("Email already in use");
    }
    throw error;
  }
}

export type UserApp = {
  id: string;
  name: string;
  owned: boolean;
  collaborative: boolean;
  published: boolean;
  createdAt: string;
};

/**
 * Every app the user has an instance of — the ones they own and the ones shared
 * with them. Ordered newest first.
 */
export async function listUserApps(authSub: string): Promise<UserApp[]> {
  const result = await database().query<{
    uuid: string;
    name: string;
    owned: boolean;
    database_mode: string;
    published: boolean;
    created_at: Date;
  }>(`
    select a.uuid, a.name, a.database_mode, a.owner = u.id as owned,
           a.live_url is not null as published, a.created_at
    from app a
    join app_user_instance instance on instance.app_id = a.id
    join "user" u on u.id = instance.user_id
    where u.auth_sub = $1
    order by a.created_at desc
  `, [authSub]);
  return result.rows.map((row) => ({
    id: row.uuid,
    name: row.name,
    owned: row.owned,
    collaborative: row.database_mode === "collaborative",
    published: row.published,
    createdAt: row.created_at.toISOString(),
  }));
}
