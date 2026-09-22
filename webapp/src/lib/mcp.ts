/** Shown as the connector name in Claude/ChatGPT's "Add custom connector" dialog. */
export const MCP_CONNECTOR_NAME = "Forkling"

/**
 * The MCP endpoint users paste into their agent.
 *
 * Inlined at build time, so the `process.env.NEXT_PUBLIC_MCP_URL` access has to
 * stay literal — Next cannot substitute a computed key. The fallback is the
 * local compose default (`docker-compose.yml`: `MCP_OAUTH_RESOURCE_URL`);
 * deployments set the public `https://<domain>/mcp` form in their own env.
 */
export const MCP_SERVER_URL = process.env.NEXT_PUBLIC_MCP_URL ?? "http://localhost:8001/mcp"
