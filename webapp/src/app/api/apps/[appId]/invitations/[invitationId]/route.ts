import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { revokeAppInvitation } from "@/lib/server/appDatabase";
import { correlationIdFor, correlatedJson } from "@/lib/server/correlation";

type RouteContext = { params: Promise<{ appId: string; invitationId: string }> };

export async function DELETE(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  const { userId } = await auth();
  const { appId, invitationId } = await context.params;
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  try {
    const revoked = await revokeAppInvitation(appId, invitationId, userId);
    if (revoked === undefined) return correlatedJson({ error: "Only the app owner can revoke invitations", correlation_id: requestId }, requestId, { status: 403 });
    if (!revoked) return correlatedJson({ error: "Invitation is no longer pending", correlation_id: requestId }, requestId, { status: 409 });
    return correlatedJson({ revoked: true, correlation_id: requestId }, requestId);
  } catch (error) {
    console.error("Invitation revoke failed", { requestId, appId, invitationId, error });
    return correlatedJson({ error: "Invitation could not be revoked", correlation_id: requestId }, requestId, { status: 503 });
  }
}
