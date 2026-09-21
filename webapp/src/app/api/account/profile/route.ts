import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { ProfileConflictError, updateUserProfile } from "@/lib/server/appDatabase";
import { correlatedJson, correlationIdFor } from "@/lib/server/correlation";

/** Column widths on the platform `user` table (workspace/models/User.py). */
const NAME_MAX = 200;
const EMAIL_MAX = 320;

function profileBody(value: unknown): { name: string; email: string } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const body = value as { name?: unknown; email?: unknown };
  if (typeof body.name !== "string" || typeof body.email !== "string") return undefined;
  const name = body.name.trim();
  const email = body.email.trim().toLowerCase();
  if (!name || name.length > NAME_MAX) return undefined;
  if (email.length > EMAIL_MAX) return undefined;
  const at = email.indexOf("@");
  if (at <= 0 || at === email.length - 1) return undefined;
  return { name, email };
}

/**
 * Mirror the caller's Clerk profile onto their platform user row. Clerk remains
 * the source of truth; this keeps the local copy readable by the workspace
 * service and `appDatabaseContext`.
 */
export async function PUT(request: NextRequest) {
  const requestId = correlationIdFor(request);
  const { userId } = await auth();
  if (!userId) {
    console.warn("Profile mirror rejected", { requestId, status: 401, reason: "unauthenticated" });
    return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  }
  const body = profileBody(await request.json().catch(() => undefined));
  if (!body) {
    console.warn("Profile mirror rejected", { requestId, status: 422, reason: "invalid_body" });
    return correlatedJson({ error: "A valid name and email are required", correlation_id: requestId }, requestId, { status: 422 });
  }
  try {
    console.info("Profile mirror started", { requestId });
    const updated = await updateUserProfile(userId, body.name, body.email);
    if (!updated) {
      console.warn("Profile mirror rejected", { requestId, status: 404, reason: "user_row_not_found" });
      return correlatedJson({ error: "User was not found", correlation_id: requestId }, requestId, { status: 404 });
    }
    console.info("Profile mirror completed", { requestId });
    return correlatedJson({ name: body.name, email: body.email }, requestId);
  } catch (error) {
    if (error instanceof ProfileConflictError) {
      console.warn("Profile mirror rejected", { requestId, status: 409, reason: "email_taken" });
      return correlatedJson({ error: error.message, correlation_id: requestId }, requestId, { status: 409 });
    }
    console.error("Profile mirror failed", { requestId, error });
    return correlatedJson({ error: "Profile could not be saved", correlation_id: requestId }, requestId, { status: 503 });
  }
}
