import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import { executeSqliteQuery, SqliteBridgeError } from "@/lib/server/sqliteDatabase";

type RouteContext = { params: Promise<{ appId: string }> };

function queryBody(value: unknown): { sql: string; parameters: unknown[] } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const body = value as { sql?: unknown; parameters?: unknown };
  if (typeof body.sql !== "string" || !Array.isArray(body.parameters)) return undefined;
  return { sql: body.sql, parameters: body.parameters };
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Authentication is required" }, { status: 401 });
  const body = queryBody(await request.json().catch(() => undefined));
  if (!body) return NextResponse.json({ error: "sql and parameters are required" }, { status: 422 });
  try {
    return NextResponse.json(await executeSqliteQuery((await context.params).appId, userId, body.sql, body.parameters));
  } catch (error) {
    if (error instanceof SqliteBridgeError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Bridge SQLite execution failed", error);
    return NextResponse.json({ error: "Bridge is unavailable" }, { status: 503 });
  }
}
