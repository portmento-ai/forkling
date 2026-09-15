import { createHash } from "node:crypto";

// UUID namespace URL, matching Python's uuid.NAMESPACE_URL used by the MCP.
const URL_NAMESPACE = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");

/** Keep this compatible with mcp/auth.py's uuid5(NAMESPACE_URL, f"{issuer}:{subject}"). */
export function workspaceUserId(issuer: string, subject: string): string {
  const hash = createHash("sha1")
    .update(Buffer.concat([URL_NAMESPACE, Buffer.from(`${issuer}:${subject}`, "utf8")]))
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
