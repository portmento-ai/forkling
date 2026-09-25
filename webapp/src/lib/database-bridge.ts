export type TokenGetter = () => Promise<string | null>;

const DATABASE_BRIDGE_URL = (process.env.NEXT_PUBLIC_DATABASE_BRIDGE_URL ?? "http://localhost:8010").replace(/\/$/, "");

export async function databaseBridgeFetch(
  getToken: TokenGetter,
  appId: string,
  operation: "queries" | "schema" | `rows?table=${string}`,
  init: RequestInit = {},
): Promise<Response> {
  const token = await getToken();
  if (!token) throw new Error("Authentication is required");
  return fetch(
    `${DATABASE_BRIDGE_URL}/internal/postgres/v1/apps/${encodeURIComponent(appId)}/${operation}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...init.headers,
      },
    },
  );
}
