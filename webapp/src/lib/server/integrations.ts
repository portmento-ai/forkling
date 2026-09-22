import "server-only";

import { Composio, ConnectedAccountStatuses } from "@composio/core";
import { Pool, type PoolClient } from "pg";

type AccountUser = { id: string; uuid: string };
type DatabaseUser = AccountUser & { appUserInstanceId: string };
type Connection = { connection_id: string; name: string; provider: string; databaseId: string; externalId: string };
type RemoteConnection = { id: string; name: string };
type RemoteAccount = RemoteConnection & { provider: string };

export type IntegrationResult =
  | { status: "ready"; app_id: string; provider: string; connection: PublicConnection }
  | { status: "permission_required"; app_id: string; provider: string; connections: PublicConnection[] }
  | { status: "connection_required"; app_id: string; provider: string };

type PublicConnection = Pick<Connection, "connection_id" | "name" | "provider">;

type ReadyPreparation = {
  status: "ready";
  appId: string;
  provider: string;
  userUuid: string;
  connection: Connection;
};
type PendingPreparation = {
  status: "permission_required" | "connection_required";
  appId: string;
  provider: string;
  connections: Connection[];
};
type Preparation = ReadyPreparation | PendingPreparation;

type ToolImplementation = {
  providerToolId: string;
  providerVersion: string;
};

/** One of the user's Composio accounts, as the panel sees it. */
export type IntegrationAccount = { connection_id: string; name: string };

/**
 * What the Integrations panel shows for one provider. `not_connected` means the
 * user has no account at all; `connected` covers "connected but this app has no
 * approval", including a granted approval whose account has since gone away.
 */
export type IntegrationStatus = "not_connected" | "connected" | "approved" | "revoked";

export type AppIntegration = {
  provider: string;
  name: string;
  available: boolean;
  status: IntegrationStatus;
  last_requested_at?: string;
  status_changed_at?: string;
  approved_connection_id?: string;
  approved_connection_name?: string;
  connections: IntegrationAccount[];
};

/** An app's use of one provider, for the account-wide view. */
export type AccountIntegrationApp = {
  app_id: string;
  app_name: string;
  status: IntegrationStatus;
  approved_connection_id?: string;
  approved_connection_name?: string;
};

export type AccountIntegration = {
  provider: string;
  name: string;
  available: boolean;
  connections: IntegrationAccount[];
  apps: AccountIntegrationApp[];
};

export type IntegrationExecutionResult =
  | IntegrationResult
  | { status: "executed"; app_id: string; toolkit: string; tool: string; result: unknown };

let pool: Pool | undefined;

function database(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured");
  pool ??= new Pool({ connectionString });
  return pool;
}

function composio(): Composio {
  const apiKey = process.env.COMPOSIO_API_KEY;
  if (!apiKey) throw new Error("COMPOSIO_API_KEY is not configured");
  return new Composio({ apiKey });
}

const REMOTE_ACCOUNT_PAGE_LIMIT = 5;

function normalizeProvider(provider: string): string {
  const normalized = provider.trim().toLowerCase();
  if (!normalized || normalized.length > 100) throw new Error("Invalid integration provider");
  return normalized;
}

async function appUser(client: PoolClient, appId: string, authSub: string): Promise<DatabaseUser> {
  const result = await client.query<{ id: string; uuid: string; app_user_instance_id: string }>(`
    select u.id, u.uuid, i.id as app_user_instance_id
    from "user" u
    join app_user_instance i on i.user_id = u.id
    join app a on a.id = i.app_id
    where u.auth_sub = $1 and a.uuid = $2
  `, [authSub, appId]);
  const row = result.rows[0];
  if (!row) throw new BridgeError(404, "App access was not found");
  return { id: row.id, uuid: row.uuid, appUserInstanceId: row.app_user_instance_id };
}

/**
 * Resolves the user without an app in scope. This is the authorization gate for
 * the account-wide integration endpoints, standing in for `appUser`.
 */
async function accountUser(client: PoolClient, authSub: string): Promise<AccountUser> {
  const result = await client.query<{ id: string; uuid: string }>(`
    select id, uuid from "user" where auth_sub = $1
  `, [authSub]);
  const row = result.rows[0];
  if (!row) throw new BridgeError(404, "User was not found");
  return { id: row.id, uuid: row.uuid };
}

async function activeRemoteConnections(userUuid: string, provider: string): Promise<RemoteConnection[]> {
  try {
    const response = await composio().connectedAccounts.list({
      userIds: [userUuid],
      toolkitSlugs: [provider],
      statuses: [ConnectedAccountStatuses.ACTIVE],
    });
    return response.items.map((item) => ({ id: item.id, name: item.alias ?? "Connected account" }));
  } catch (error) {
    console.error("Composio connection lookup failed", error);
    throw new BridgeError(502, "Composio request failed");
  }
}

/**
 * Every active account the user holds, across all toolkits, so listing an app's
 * integrations costs one Composio round-trip instead of one per provider. The
 * page cap stops a pathological account from hanging the panel.
 */
async function activeRemoteAccounts(userUuid: string): Promise<RemoteAccount[]> {
  const accounts: RemoteAccount[] = [];
  try {
    let cursor: string | undefined;
    for (let page = 0; page < REMOTE_ACCOUNT_PAGE_LIMIT; page += 1) {
      const response = await composio().connectedAccounts.list({
        userIds: [userUuid],
        statuses: [ConnectedAccountStatuses.ACTIVE],
        cursor,
      });
      for (const item of response.items) {
        accounts.push({
          id: item.id,
          name: item.alias ?? "Connected account",
          provider: item.toolkit.slug.trim().toLowerCase(),
        });
      }
      cursor = response.nextCursor ?? undefined;
      if (!cursor) break;
    }
    return accounts;
  } catch (error) {
    console.error("Composio account listing failed", error);
    throw new BridgeError(502, "Composio request failed");
  }
}

/**
 * Use an existing Composio-managed auth config for this toolkit, or create one
 * only when a user first asks to connect it. This avoids a Forkling-maintained
 * config map for every supported provider while retaining our callback URL.
 */
async function authConfigForConnection(provider: string): Promise<string> {
  try {
    const existing = await composio().authConfigs.list({ toolkit: provider });
    if (existing.items[0]?.id) return existing.items[0].id;
    const created = await composio().authConfigs.create(provider, {
      type: "use_composio_managed_auth",
      name: `${provider} Auth Config`,
    });
    return created.id;
  } catch (error) {
    console.error("Composio auth config setup failed", { provider, error });
    throw new BridgeError(502, "Composio connection setup failed");
  }
}

async function syncConnections(client: PoolClient, user: AccountUser, provider: string, remote: RemoteConnection[]): Promise<Connection[]> {
  const connections: Connection[] = [];
  for (const account of remote) {
    const saved = await client.query<{ id: string; uuid: string; name: string; provider: string }>(`
      insert into integration_connection (name, user_id, provider, external_id)
      values ($1, $2, $3, $4)
      on conflict (provider, external_id) do update
        set name = excluded.name
        where integration_connection.user_id = excluded.user_id
      returning id, uuid, name, provider
    `, [account.name, user.id, provider, account.id]);
    const row = saved.rows[0];
    if (row) connections.push({
      connection_id: row.uuid,
      name: row.name,
      provider: row.provider,
      databaseId: row.id,
      externalId: account.id,
    });
  }
  return connections;
}

function publicConnection(connection: Connection): PublicConnection {
  return { connection_id: connection.connection_id, name: connection.name, provider: connection.provider };
}

export class BridgeError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function publicPreparation(preparation: Preparation): IntegrationResult {
  if (preparation.status === "ready") {
    return {
      status: "ready",
      app_id: preparation.appId,
      provider: preparation.provider,
      connection: publicConnection(preparation.connection),
    };
  }
  if (preparation.status === "permission_required") {
    return {
      status: "permission_required",
      app_id: preparation.appId,
      provider: preparation.provider,
      connections: preparation.connections.map(publicConnection),
    };
  }
  return { status: "connection_required", app_id: preparation.appId, provider: preparation.provider };
}

/**
 * Records that this app asked for the provider, which is what makes
 * `capability_grant` the list of integrations an app uses rather than only the
 * ones that were approved. Touching just the timestamp leaves an existing
 * `granted` or `revoked` decision intact.
 *
 * The insert reads from `integration_toolkit` so an app naming a provider that
 * is not in the synced catalogue cannot add noise to the user's panel; the
 * catalogue is already required to execute anything.
 */
async function recordIntegrationRequest(client: PoolClient, appUserInstanceId: string, provider: string): Promise<void> {
  await client.query(`
    insert into capability_grant (app_user_instance_id, grant_type, provider, status, last_requested_at)
    select $1, 'integration', toolkit.slug, 'requested', now()
    from integration_toolkit toolkit
    where toolkit.slug = $2
    on conflict (app_user_instance_id, provider) where grant_type = 'integration'
      do update set last_requested_at = now()
  `, [appUserInstanceId, provider]);
}

async function prepareIntegration(appId: string, authSub: string, requestedProvider: string): Promise<Preparation> {
  const provider = normalizeProvider(requestedProvider);
  const client = await database().connect();
  let started = false;
  try {
    const user = await appUser(client, appId, authSub);
    // Recorded before the transaction opens: the app asked even if Composio is
    // down and the sync below rolls everything else back.
    await recordIntegrationRequest(client, user.appUserInstanceId, provider);
    await client.query("begin");
    started = true;
    const connections = await syncConnections(client, user, provider, await activeRemoteConnections(user.uuid, provider));
    const activeIds = connections.map((connection) => connection.databaseId);
    if (activeIds.length) {
      const grant = await client.query<{ integration_connection_id: string }>(`
        select integration_connection_id from capability_grant
        where app_user_instance_id = $1 and grant_type = 'integration'
          and status = 'granted'
          and integration_connection_id = any($2::bigint[])
        limit 1
      `, [user.appUserInstanceId, activeIds]);
      const grantedId = grant.rows[0]?.integration_connection_id;
      const connection = connections.find((item) => item.databaseId === grantedId);
      if (connection) {
        await client.query("commit");
        return { status: "ready", appId, provider, userUuid: user.uuid, connection };
      }
    }
    await client.query("commit");
    if (connections.length) return { status: "permission_required", appId, provider, connections };
    return { status: "connection_required", appId, provider, connections: [] };
  } catch (error) {
    if (started) await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function requireIntegration(appId: string, authSub: string, requestedProvider: string): Promise<IntegrationResult> {
  return publicPreparation(await prepareIntegration(appId, authSub, requestedProvider));
}

function parseToolReference(toolReference: string): { toolkit: string; tool: string } {
  const separator = toolReference.indexOf(".");
  if (separator <= 0 || separator === toolReference.length - 1 || toolReference.indexOf(".", separator + 1) !== -1) {
    throw new BridgeError(422, "Integration tool must be formatted as toolkit.tool");
  }
  const toolkit = normalizeProvider(toolReference.slice(0, separator));
  const tool = toolReference.slice(separator + 1).trim();
  if (!tool || tool.length > 300) throw new BridgeError(422, "Invalid integration tool slug");
  return { toolkit, tool };
}

async function composioImplementation(toolkit: string, tool: string): Promise<ToolImplementation> {
  const result = await database().query<{ provider_tool_id: string; provider_version: string }>(`
    select implementation.provider_tool_id, implementation.provider_version
    from integration_toolkit toolkit
    join integration_tool tool on tool.toolkit_id = toolkit.id
    join integration_tool_implementation implementation on implementation.integration_tool_id = tool.id
    where toolkit.slug = $1
      and lower(replace(tool.slug, '_', '')) = lower(replace($2, '_', ''))
      and toolkit.enabled and tool.enabled
      and implementation.provider = 'composio' and implementation.active
    limit 1
  `, [toolkit, tool]);
  const implementation = result.rows[0];
  if (!implementation) throw new BridgeError(404, "Enabled Composio tool was not found");
  return { providerToolId: implementation.provider_tool_id, providerVersion: implementation.provider_version };
}

function inputArguments(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new BridgeError(422, "Integration input must be an object");
  }
  return input as Record<string, unknown>;
}

/**
 * Executes a registered `toolkit.tool` through the enabled Composio implementation.
 * Pending connection/grant states are returned only for the trusted parent to handle.
 */
export async function executeIntegration(
  appId: string,
  authSub: string,
  toolReference: string,
  input: unknown,
): Promise<IntegrationExecutionResult> {
  const { toolkit, tool } = parseToolReference(toolReference);
  const preparation = await prepareIntegration(appId, authSub, toolkit);
  if (preparation.status !== "ready") return publicPreparation(preparation);

  const implementation = await composioImplementation(toolkit, tool);
  try {
    const response = await composio().tools.execute(implementation.providerToolId, {
      userId: preparation.userUuid,
      connectedAccountId: preparation.connection.externalId,
      version: implementation.providerVersion,
      arguments: inputArguments(input),
    });
    if (!response.successful) {
      console.error("Composio tool returned an error", { toolkit, tool, error: response.error });
      throw new BridgeError(502, "Composio execution failed");
    }
    return {
      status: "executed",
      app_id: appId,
      toolkit,
      tool,
      result: {
        data: response.data,
        error: response.error,
        successful: response.successful,
      },
    };
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    console.error("Composio tool execution failed", error);
    throw new BridgeError(502, "Composio execution failed");
  }
}

/**
 * Starts a Composio Connect Link for the user. Shared by the app-scoped and
 * account-wide connect endpoints so the callback URL and error mapping live in
 * one place; a connection belongs to the user, never to an app.
 */
async function startComposioConnection(user: AccountUser, provider: string) {
  const callbackUrl = process.env.COMPOSIO_CALLBACK_URL;
  if (!callbackUrl) throw new BridgeError(503, "COMPOSIO_CALLBACK_URL is not configured");
  try {
    const authConfigId = await authConfigForConnection(provider);
    const request = await composio().connectedAccounts.link(user.uuid, authConfigId, { callbackUrl });
    return { connection_request_id: request.id, connect_url: request.redirectUrl };
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    console.error("Composio Connect Link creation failed", error);
    throw new BridgeError(502, "Composio request failed");
  }
}

export async function connectIntegration(appId: string, authSub: string, requestedProvider: string) {
  const provider = normalizeProvider(requestedProvider);
  const client = await database().connect();
  try {
    const user = await appUser(client, appId, authSub);
    const request = await startComposioConnection(user, provider);
    return { status: "connection_required" as const, app_id: appId, provider, ...request };
  } finally {
    client.release();
  }
}

/** The same flow with no app in scope, for the account-wide Integrations view. */
export async function connectAccountIntegration(authSub: string, requestedProvider: string) {
  const provider = normalizeProvider(requestedProvider);
  const client = await database().connect();
  try {
    const user = await accountUser(client, authSub);
    const request = await startComposioConnection(user, provider);
    return { status: "connection_required" as const, provider, ...request };
  } finally {
    client.release();
  }
}

export async function grantIntegration(appId: string, authSub: string, requestedProvider: string, connectionId: string) {
  const provider = normalizeProvider(requestedProvider);
  const client = await database().connect();
  try {
    await client.query("begin");
    const user = await appUser(client, appId, authSub);
    const connections = await syncConnections(client, user, provider, await activeRemoteConnections(user.uuid, provider));
    const connection = connections.find((item) => item.connection_id === connectionId);
    if (!connection) throw new BridgeError(404, "Active integration connection was not found");
    // An upsert, not `on conflict do nothing`: re-approving after a revoke and
    // switching to another account of the same provider both land here, and both
    // have to move the existing row rather than add a second one.
    await client.query(`
      insert into capability_grant (app_user_instance_id, grant_type, provider, status,
                                    integration_connection_id, last_requested_at, status_changed_at)
      values ($1, 'integration', $2, 'granted', $3, now(), now())
      on conflict (app_user_instance_id, provider) where grant_type = 'integration'
        do update set status = 'granted',
                      integration_connection_id = excluded.integration_connection_id,
                      status_changed_at = now()
    `, [user.appUserInstanceId, provider, connection.databaseId]);
    await client.query("commit");
    return { status: "ready" as const, app_id: appId, provider, connection: publicConnection(connection) };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Drops this app's approval for the provider. The row stays so the panel keeps
 * listing the integration and the app can ask for it again; the user's Composio
 * account is untouched. Idempotent — revoking twice is not an error.
 */
export async function revokeIntegration(appId: string, authSub: string, requestedProvider: string) {
  const provider = normalizeProvider(requestedProvider);
  const client = await database().connect();
  try {
    const user = await appUser(client, appId, authSub);
    await client.query(`
      update capability_grant
      set status = 'revoked', integration_connection_id = null, status_changed_at = now()
      where app_user_instance_id = $1 and grant_type = 'integration' and provider = $2
    `, [user.appUserInstanceId, provider]);
    return { status: "revoked" as const, app_id: appId, provider };
  } finally {
    client.release();
  }
}

type IntegrationGrantRow = {
  provider: string;
  name: string;
  available: boolean;
  status: string | null;
  integration_connection_id: string | null;
  last_requested_at: Date | null;
  status_changed_at: Date | null;
};

/**
 * The providers this app has asked for, across every instance of it, joined to
 * the current user's own grant row. App-wide because the panel answers "what
 * does this app use"; a user who has never triggered a provider should still see
 * it rather than an empty panel. Only the provider list is shared — status,
 * account names, and approvals stay strictly per user.
 */
async function appIntegrationRows(client: PoolClient, appId: string, appUserInstanceId: string): Promise<IntegrationGrantRow[]> {
  const result = await client.query<IntegrationGrantRow>(`
    with app_providers as (
      select distinct requested.provider
      from capability_grant requested
      join app_user_instance instance on instance.id = requested.app_user_instance_id
      join app on app.id = instance.app_id
      where app.uuid = $1 and requested.grant_type = 'integration' and requested.provider is not null
    )
    select app_providers.provider,
           coalesce(toolkit.name, app_providers.provider) as name,
           coalesce(toolkit.enabled, false) as available,
           mine.status, mine.integration_connection_id,
           mine.last_requested_at, mine.status_changed_at
    from app_providers
    left join integration_toolkit toolkit on toolkit.slug = app_providers.provider
    left join capability_grant mine
           on mine.app_user_instance_id = $2 and mine.grant_type = 'integration'
          and mine.provider = app_providers.provider
    order by name
  `, [appId, appUserInstanceId]);
  return result.rows;
}

/**
 * The user's connections for these providers, read from the local mirror. Used
 * only when Composio is unreachable: it can be stale in both directions, so
 * callers flag the response.
 */
async function cachedConnections(client: PoolClient, user: AccountUser, providers: string[]): Promise<Map<string, Connection[]>> {
  const result = await client.query<{ id: string; uuid: string; name: string; provider: string; external_id: string }>(`
    select id, uuid, name, provider, external_id
    from integration_connection
    where user_id = $1 and provider = any($2::varchar[])
    order by name
  `, [user.id, providers]);
  const grouped = new Map<string, Connection[]>();
  for (const row of result.rows) {
    const connections = grouped.get(row.provider) ?? [];
    connections.push({
      connection_id: row.uuid,
      name: row.name,
      provider: row.provider,
      databaseId: row.id,
      externalId: row.external_id,
    });
    grouped.set(row.provider, connections);
  }
  return grouped;
}

/**
 * Mirrors the given live accounts into `integration_connection` and returns them
 * grouped by provider. Takes the accounts rather than fetching them so a caller
 * that already listed them does not pay for a second round-trip.
 */
async function syncProviderConnections(
  client: PoolClient,
  user: AccountUser,
  providers: string[],
  remote: RemoteAccount[],
): Promise<Map<string, Connection[]>> {
  const wanted = new Set(providers);
  const grouped = new Map<string, RemoteConnection[]>();
  for (const account of remote) {
    if (!wanted.has(account.provider)) continue;
    const accounts = grouped.get(account.provider) ?? [];
    accounts.push({ id: account.id, name: account.name });
    grouped.set(account.provider, accounts);
  }

  const connections = new Map<string, Connection[]>();
  await client.query("begin");
  try {
    for (const provider of providers) {
      connections.set(provider, await syncConnections(client, user, provider, grouped.get(provider) ?? []));
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
  return connections;
}

/**
 * Live accounts for each provider. Falls back to the local mirror when Composio
 * is unreachable so the panel degrades to a list with a warning rather than an
 * error card.
 */
async function connectionsByProvider(
  client: PoolClient,
  user: AccountUser,
  providers: string[],
): Promise<{ connections: Map<string, Connection[]>; stale: boolean }> {
  try {
    const remote = await activeRemoteAccounts(user.uuid);
    return { connections: await syncProviderConnections(client, user, providers, remote), stale: false };
  } catch (error) {
    if (!(error instanceof BridgeError)) throw error;
    console.warn("Serving integrations from the local connection mirror", { status: error.status });
    return { connections: await cachedConnections(client, user, providers), stale: true };
  }
}

/**
 * Turns a grant row plus the user's live accounts into a panel status. Order
 * matters: with no account at all there is nothing to approve, and a `granted`
 * row whose account has since gone away is not an approval the runtime would
 * honour, so it reads as merely connected.
 */
function integrationStatus(row: IntegrationGrantRow, approved: Connection | undefined, connected: boolean): IntegrationStatus {
  if (!connected) return "not_connected";
  if (row.status === "revoked") return "revoked";
  return row.status === "granted" && approved ? "approved" : "connected";
}

function appIntegration(row: IntegrationGrantRow, connections: Connection[]): AppIntegration {
  const approved = connections.find((connection) => connection.databaseId === row.integration_connection_id);
  const status = integrationStatus(row, approved, connections.length > 0);
  return {
    provider: row.provider,
    name: row.name,
    available: row.available,
    status,
    last_requested_at: row.last_requested_at?.toISOString(),
    status_changed_at: row.status_changed_at?.toISOString(),
    approved_connection_id: status === "approved" ? approved?.connection_id : undefined,
    approved_connection_name: status === "approved" ? approved?.name : undefined,
    connections: connections.map((connection) => ({ connection_id: connection.connection_id, name: connection.name })),
  };
}

/** Every integration this app uses, with the current user's connection state. */
export async function listAppIntegrations(
  appId: string,
  authSub: string,
): Promise<{ app_id: string; stale: boolean; integrations: AppIntegration[] }> {
  const client = await database().connect();
  try {
    const user = await appUser(client, appId, authSub);
    const rows = await appIntegrationRows(client, appId, user.appUserInstanceId);
    if (!rows.length) return { app_id: appId, stale: false, integrations: [] };
    const { connections, stale } = await connectionsByProvider(client, user, rows.map((row) => row.provider));
    return {
      app_id: appId,
      stale,
      integrations: rows.map((row) => appIntegration(row, connections.get(row.provider) ?? [])),
    };
  } finally {
    client.release();
  }
}

type AccountGrantRow = IntegrationGrantRow & { app_id: string; app_name: string };

/** Every provider the user's apps have asked for, one row per app. */
async function accountIntegrationRows(client: PoolClient, authSub: string): Promise<AccountGrantRow[]> {
  const result = await client.query<AccountGrantRow>(`
    select app.uuid as app_id, app.name as app_name, mine.provider,
           coalesce(toolkit.name, mine.provider) as name,
           coalesce(toolkit.enabled, false) as available,
           mine.status, mine.integration_connection_id,
           mine.last_requested_at, mine.status_changed_at
    from capability_grant mine
    join app_user_instance instance on instance.id = mine.app_user_instance_id
    join "user" account on account.id = instance.user_id
    join app on app.id = instance.app_id
    left join integration_toolkit toolkit on toolkit.slug = mine.provider
    where account.auth_sub = $1 and mine.grant_type = 'integration' and mine.provider is not null
    order by name, app.name
  `, [authSub]);
  return result.rows;
}

/**
 * Account-wide view: one entry per provider, listing the user's accounts and
 * every app that asked for it. Providers the user has connected but no app has
 * asked for are included, so a connection is never invisible.
 */
export async function listAccountIntegrations(
  authSub: string,
): Promise<{ stale: boolean; integrations: AccountIntegration[] }> {
  const client = await database().connect();
  try {
    const user = await accountUser(client, authSub);
    const rows = await accountIntegrationRows(client, authSub);

    let remote: RemoteAccount[] = [];
    let stale = false;
    try {
      remote = await activeRemoteAccounts(user.uuid);
    } catch (error) {
      if (!(error instanceof BridgeError)) throw error;
      console.warn("Serving account integrations from the local connection mirror", { status: error.status });
      stale = true;
    }

    const providers = [...new Set([...rows.map((row) => row.provider), ...remote.map((account) => account.provider)])];
    if (!providers.length) return { stale, integrations: [] };

    const connections = stale
      ? await cachedConnections(client, user, providers)
      : await syncProviderConnections(client, user, providers, remote);

    // Providers reached only through a connection have no grant row to name them.
    const catalogue = await client.query<{ slug: string; name: string; enabled: boolean }>(`
      select slug, name, enabled from integration_toolkit where slug = any($1::varchar[])
    `, [providers]);
    const toolkits = new Map(catalogue.rows.map((row) => [row.slug, row]));

    const integrations = providers.map((provider) => {
      const providerRows = rows.filter((row) => row.provider === provider);
      const providerConnections = connections.get(provider) ?? [];
      const toolkit = toolkits.get(provider);
      return {
        provider,
        name: toolkit?.name ?? providerRows[0]?.name ?? provider,
        available: toolkit?.enabled ?? false,
        connections: providerConnections.map((connection) => ({
          connection_id: connection.connection_id,
          name: connection.name,
        })),
        apps: providerRows.map((row) => {
          const approved = providerConnections.find((connection) => connection.databaseId === row.integration_connection_id);
          const status = integrationStatus(row, approved, providerConnections.length > 0);
          return {
            app_id: row.app_id,
            app_name: row.app_name,
            status,
            approved_connection_id: status === "approved" ? approved?.connection_id : undefined,
            approved_connection_name: status === "approved" ? approved?.name : undefined,
          };
        }),
      };
    });

    integrations.sort((first, second) => first.name.localeCompare(second.name));
    return { stale, integrations };
  } finally {
    client.release();
  }
}
