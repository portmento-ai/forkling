export type TokenGetter = () => Promise<string | null>;

function databaseBridgeUrl(): string {
  const configured = process.env.NEXT_PUBLIC_DATABASE_BRIDGE_URL;
  if (!configured) throw new Error("NEXT_PUBLIC_DATABASE_BRIDGE_URL is not configured");
  return configured.replace(/\/$/, "");
}

export async function databaseBridgeFetch(
  getToken: TokenGetter,
  appId: string,
  operation: "queries" | "schema" | `rows?table=${string}`,
  init: RequestInit = {},
): Promise<Response> {
  const token = await getToken();
  if (!token) throw new Error("Authentication is required");
  return fetch(
    `${databaseBridgeUrl()}/internal/postgres/v1/apps/${encodeURIComponent(appId)}/${operation}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...init.headers,
      },
    },
  );
}
