import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import { acceptAppInvitation } from "@/lib/server/appDatabase";

export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { userId, redirectToSignIn } = await auth();
  if (!userId) {
    redirectToSignIn({ returnBackUrl: `/invitations/${encodeURIComponent(token)}` });
    return null;
  }
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.username || "Forkling user";
  if (!email) return <main className="mx-auto max-w-lg p-8"><h1 className="text-lg font-medium">An email address is required</h1><p className="mt-2 text-sm text-muted-foreground">Add a primary email address to your account, then open this invitation again.</p></main>;
  const appId = await acceptAppInvitation(token, userId, email, name);
  if (!appId) return <main className="mx-auto max-w-lg p-8"><h1 className="text-lg font-medium">This invitation is unavailable</h1><p className="mt-2 text-sm text-muted-foreground">It may be expired, revoked, already accepted, or addressed to another email.</p></main>;
  redirect(`/apps/${appId}`);
}
