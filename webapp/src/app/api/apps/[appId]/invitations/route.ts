import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";

import { createAppInvitation, listAppInvitations } from "@/lib/server/appDatabase";
import { correlationIdFor, correlatedJson } from "@/lib/server/correlation";
import { sendInvitationEmail } from "@/lib/server/invitationEmail";

type RouteContext = { params: Promise<{ appId: string }> };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function inviteBody(value: unknown): { email: string | null } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const email = (value as { email?: unknown }).email;
  if (email === undefined || email === null || email === "") return { email: null };
  if (typeof email !== "string") return undefined;
  const normalized = email.trim().toLowerCase();
  return normalized.length <= 320 && emailPattern.test(normalized) ? { email: normalized } : undefined;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  const { userId } = await auth();
  const { appId } = await context.params;
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  try {
    const invitations = await listAppInvitations(appId, userId);
    if (!invitations) return correlatedJson({ error: "Only the app owner can manage invitations", correlation_id: requestId }, requestId, { status: 403 });
    return correlatedJson({ invitations }, requestId);
  } catch (error) {
    console.error("Invitation list failed", { requestId, appId, error });
    return correlatedJson({ error: "Invitations could not be loaded", correlation_id: requestId }, requestId, { status: 503 });
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const requestId = correlationIdFor(request);
  const { userId } = await auth();
  const { appId } = await context.params;
  if (!userId) return correlatedJson({ error: "Authentication is required", correlation_id: requestId }, requestId, { status: 401 });
  const body = inviteBody(await request.json().catch(() => undefined));
  if (!body) return correlatedJson({ error: "A valid email is required", correlation_id: requestId }, requestId, { status: 422 });
  try {
    const created = await createAppInvitation(appId, userId, body.email);
    if (!created) return correlatedJson({ error: "Only the app owner can invite collaborators", correlation_id: requestId }, requestId, { status: 403 });
    const invitationUrl = new URL(`/invitations/${created.token}`, request.url).toString();
    if (body.email) {
      try {
        const appName = request.headers.get("x-forkling-app-name") || "an app";
        await sendInvitationEmail({ email: body.email, appName, invitationUrl });
      } catch (error) {
        console.error("Invitation email failed", { requestId, appId, error });
        return correlatedJson({ error: "Invitation was created, but the email could not be sent", invitation: created.invitation, invitation_url: invitationUrl, correlation_id: requestId }, requestId, { status: 503 });
      }
    }
    return correlatedJson({ invitation: created.invitation, invitation_url: invitationUrl, correlation_id: requestId }, requestId, { status: 201 });
  } catch (error) {
    console.error("Invitation create failed", { requestId, appId, error });
    return correlatedJson({ error: "Invitation could not be created", correlation_id: requestId }, requestId, { status: 503 });
  }
}
