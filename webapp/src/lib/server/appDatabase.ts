import "server-only";

import { Pool } from "pg";
import { createHash } from "node:crypto";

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
  forkedFromName?: string;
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
  const result = await database().query<{ database_mode: string; name: string; user_uuid: string; owned: boolean; neon_connection_uri: string | null; live_url: string | null; forked_from_name: string | null }>(`
    select a.database_mode, a.name, a.neon_connection_uri, a.live_url, parent.name as forked_from_name, u.uuid as user_uuid,
           a.owner = u.id as owned
    from app a
    join app_user_instance instance on instance.app_id = a.id
    join "user" u on u.id = instance.user_id
    left join app parent on parent.id = a.forked_from_app_id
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
    ...(row.forked_from_name ? { forkedFromName: row.forked_from_name } : {}),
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

export type AppFork = {
  appId: string;
  name: string;
  status: "creating" | "ready" | "failed";
  error?: string;
  createdAt: string;
};

type AppForkRow = {
  target_app_uuid: string;
  name: string;
  status: AppFork["status"];
  error: string | null;
  created_at: Date;
};

export async function listOwnedAppForks(appId: string, authSub: string): Promise<AppFork[] | undefined> {
  const access = await database().query<{ id: number }>(`
    select a.id
    from app a
    join app_user_instance instance on instance.app_id = a.id
    join "user" viewer on viewer.id = instance.user_id
    where a.uuid = $1 and viewer.auth_sub = $2
    limit 1
  `, [appId, authSub]);
  const sourceId = access.rows[0]?.id;
  if (!sourceId) return undefined;
  const result = await database().query<AppForkRow>(`
    select job.target_app_uuid, job.name, job.status, job.error, job.created_at
    from app_fork_job job
    join "user" owner on owner.id = job.owner_user_id
    where job.source_app_id = $1 and owner.auth_sub = $2
    order by job.created_at desc
  `, [sourceId, authSub]);
  return result.rows.map((row) => ({
    appId: row.target_app_uuid,
    name: row.name,
    status: row.status,
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.created_at.toISOString(),
  }));
}

export type AppInvitation = {
  id: string;
  email: string | null;
  role: "editor";
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  createdAt: string;
};

type InvitationRow = {
  uuid: string; invitee_email: string | null; role: "editor";
  status: AppInvitation["status"]; expires_at: Date; created_at: Date;
};

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function invitationJson(row: InvitationRow): AppInvitation {
  return { id: row.uuid, email: row.invitee_email, role: row.role, status: row.status, expiresAt: row.expires_at.toISOString(), createdAt: row.created_at.toISOString() };
}

export async function listAppInvitations(appId: string, authSub: string): Promise<AppInvitation[] | undefined> {
  const result = await database().query<InvitationRow>(`
    select invitation.uuid, invitation.invitee_email, invitation.role, invitation.status, invitation.expires_at, invitation.created_at
    from app_invitation invitation join app on app.id = invitation.app_id join "user" owner on owner.id = app.owner
    where app.uuid = $1 and owner.auth_sub = $2 order by invitation.created_at desc
  `, [appId, authSub]);
  const owner = await database().query(`select 1 from app join "user" on "user".id = app.owner where app.uuid = $1 and "user".auth_sub = $2`, [appId, authSub]);
  return owner.rowCount ? result.rows.map(invitationJson) : undefined;
}

export async function createAppInvitation(appId: string, authSub: string, email: string | null): Promise<{ invitation: AppInvitation; token: string } | undefined> {
  const token = crypto.randomUUID();
  const result = await database().query<InvitationRow>(`
    insert into app_invitation (app_id, invited_by_user_id, invitee_email, token_hash, expires_at)
    select app.id, owner.id, $3, $4, now() + interval '7 days'
    from app join "user" owner on owner.id = app.owner
    where app.uuid = $1 and owner.auth_sub = $2
    returning uuid, invitee_email, role, status, expires_at, created_at
  `, [appId, authSub, email, tokenHash(token)]);
  const row = result.rows[0];
  return row ? { invitation: invitationJson(row), token } : undefined;
}

export async function revokeAppInvitation(appId: string, invitationId: string, authSub: string): Promise<boolean | undefined> {
  const result = await database().query(`
    update app_invitation invitation set status = 'revoked'
    from app join "user" owner on owner.id = app.owner
    where invitation.app_id = app.id and app.uuid = $1 and invitation.uuid = $2 and owner.auth_sub = $3 and invitation.status = 'pending'
  `, [appId, invitationId, authSub]);
  const owner = await database().query(`select 1 from app join "user" on "user".id = app.owner where app.uuid = $1 and "user".auth_sub = $2`, [appId, authSub]);
  return owner.rowCount ? (result.rowCount ?? 0) > 0 : undefined;
}

export async function acceptAppInvitation(token: string, authSub: string, email: string, name: string): Promise<string | undefined> {
  const client = await database().connect();
  try {
    await client.query("begin");
    const invitation = await client.query<{ id: string; app_id: number; app_uuid: string; invitee_email: string | null; status: string; expires_at: Date }>(`
      select invitation.id, invitation.app_id, app.uuid as app_uuid, invitation.invitee_email, invitation.status, invitation.expires_at
      from app_invitation invitation join app on app.id = invitation.app_id where invitation.token_hash = $1 for update
    `, [tokenHash(token)]);
    const row = invitation.rows[0];
    if (!row) { await client.query("rollback"); return undefined; }
    if (row.status !== "pending" || row.expires_at <= new Date()) {
      if (row.status === "pending") await client.query("update app_invitation set status = 'expired' where id = $1", [row.id]);
      await client.query("commit"); return undefined;
    }
    if (row.invitee_email && row.invitee_email !== email.toLowerCase()) { await client.query("rollback"); return undefined; }
    let user = await client.query<{ id: number }>('select id from "user" where auth_sub = $1 for update', [authSub]);
    if (!user.rows[0]) {
      const existingEmail = await client.query<{ id: number; auth_sub: string | null }>('select id, auth_sub from "user" where email = $1 for update', [email.toLowerCase()]);
      if (existingEmail.rows[0] && existingEmail.rows[0].auth_sub && existingEmail.rows[0].auth_sub !== authSub) { await client.query("rollback"); return undefined; }
      if (existingEmail.rows[0]) user = await client.query<{ id: number }>('update "user" set auth_sub = $1, name = $2 where id = $3 returning id', [authSub, name, existingEmail.rows[0].id]);
      else user = await client.query<{ id: number }>('insert into "user" (auth_sub, email, name) values ($1, $2, $3) returning id', [authSub, email.toLowerCase(), name]);
    }
    await client.query("insert into app_user_instance (app_id, user_id) values ($1, $2) on conflict (app_id, user_id) do nothing", [row.app_id, user.rows[0].id]);
    await client.query("update app_invitation set status = 'accepted' where id = $1", [row.id]);
    await client.query("commit");
    return row.app_uuid;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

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
