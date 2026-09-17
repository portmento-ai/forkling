/** The only browser message used to transfer the Bridge MessagePort. */
export const BRIDGE_CONNECT_MESSAGE = "forkling:bridge:connect";

/** Database information selected by Forkling's trusted parent. */
export type BridgeDatabaseDialect = "sqlite" | "postgres";

export type BridgeConnectionMetadata = {
  databaseDialect: BridgeDatabaseDialect;
};

export type BridgeRequest = {
  type: "forkling:bridge:request";
  id: string;
  method: string;
  params: unknown;
};

export type BridgeErrorPayload = {
  code: string;
  message: string;
  details?: unknown;
};

export type BridgeSuccessResponse = {
  type: "forkling:bridge:response";
  id: string;
  ok: true;
  result: unknown;
};

export type BridgeFailureResponse = {
  type: "forkling:bridge:response";
  id: string;
  ok: false;
  error: BridgeErrorPayload;
};

export type BridgeResponse = BridgeSuccessResponse | BridgeFailureResponse;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Ignore malformed or unrelated port traffic without disrupting active calls. */
export function isBridgeResponse(value: unknown): value is BridgeResponse {
  if (!isRecord(value) || value.type !== "forkling:bridge:response" || typeof value.id !== "string" || typeof value.ok !== "boolean") {
    return false;
  }
  if (value.ok) return "result" in value;
  return isRecord(value.error) && typeof value.error.code === "string" && typeof value.error.message === "string";
}
