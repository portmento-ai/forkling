import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { listUserApps } from "@/lib/server/appDatabase";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

/** The apps the caller owns or has been given an instance of. */
export async function GET(request: NextRequest) {
  const requestId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) {
    console.warn("App list rejected", { requestId, status: 401, reason: "unauthenticated" });
    return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  }
  try {
    const apps = await listUserApps(userId);
    console.info("App list completed", { requestId, count: apps.length });
    return correlatedJson({ apps }, requestId);
  } catch (error) {
    console.error("App list failed", { requestId, error });
    return correlatedJson({ error: "Apps could not be loaded", correlation_id: requestId }, requestId, { status: 503 });
  }
}
