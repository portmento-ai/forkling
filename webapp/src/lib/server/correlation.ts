import "server-only";

import { NextResponse } from "next/server";

export const CORRELATION_HEADER = "X-Correlation-ID";
const validCorrelationId = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

/** Accept only bounded, trace-safe IDs from callers; otherwise start a new trace. */
export function correlationIdFor(request: Request): string {
  const candidate = request.headers.get(CORRELATION_HEADER);
  return candidate && validCorrelationId.test(candidate) ? candidate : crypto.randomUUID();
}

export function correlationHeaders(correlationId: string, headers?: HeadersInit): Headers {
  const result = new Headers(headers);
  result.set(CORRELATION_HEADER, correlationId);
  return result;
}

export function correlatedJson(body: unknown, correlationId: string, init?: ResponseInit): NextResponse {
  return NextResponse.json(body, { ...init, headers: correlationHeaders(correlationId, init?.headers) });
}
