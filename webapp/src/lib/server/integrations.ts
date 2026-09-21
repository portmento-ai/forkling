import "server-only";

import { Composio, ConnectedAccountStatuses } from "@composio/core";
import { Pool, type PoolClient } from "pg";

type DatabaseUser = { id: string; uuid: string; appUserInstanceId: string };
type Connection = { connection_id: string; name: string; provider: string; databaseId: string; externalId: string };
type RemoteConnection = { id: string; name: string };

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

async function syncConnections(client: PoolClient, user: DatabaseUser, provider: string, remote: RemoteConnection[]): Promise<Connection[]> {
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

async function prepareIntegration(appId: string, authSub: string, requestedProvider: string): Promise<Preparation> {
  const provider = normalizeProvider(requestedProvider);
  const client = await database().connect();
  try {
    await client.query("begin");
    const user = await appUser(client, appId, authSub);
    const connections = await syncConnections(client, user, provider, await activeRemoteConnections(user.uuid, provider));
    const activeIds = connections.map((connection) => connection.databaseId);
    if (activeIds.length) {
      const grant = await client.query<{ integration_connection_id: string }>(`
        select integration_connection_id from capability_grant
        where app_user_instance_id = $1 and grant_type = 'integration'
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
    await client.query("rollback");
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

export async function connectIntegration(appId: string, authSub: string, requestedProvider: string) {
  const provider = normalizeProvider(requestedProvider);
  const callbackUrl = process.env.COMPOSIO_CALLBACK_URL;
  if (!callbackUrl) throw new BridgeError(503, "COMPOSIO_CALLBACK_URL is not configured");
  const client = await database().connect();
  try {
    const user = await appUser(client, appId, authSub);
    try {
      const authConfigId = await authConfigForConnection(provider);
      const request = await composio().connectedAccounts.link(user.uuid, authConfigId, {
        callbackUrl,
      });
      return { status: "connection_required" as const, app_id: appId, provider, connection_request_id: request.id, connect_url: request.redirectUrl };
    } catch (error) {
      console.error("Composio Connect Link creation failed", error);
      throw new BridgeError(502, "Composio request failed");
    }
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
    await client.query(`
      insert into capability_grant (app_user_instance_id, grant_type, integration_connection_id)
      values ($1, 'integration', $2)
      on conflict do nothing
    `, [user.appUserInstanceId, connection.databaseId]);
    await client.query("commit");
    return { status: "ready" as const, app_id: appId, provider, connection: publicConnection(connection) };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
