import type { ReactNode } from "react";
import { auth } from "@clerk/nextjs/server";

import { AccountSidebar } from "@/components/account/account-sidebar";

/**
 * Shell for the signed-in account area: the apps home and profile settings.
 *
 * Access is enforced here rather than in middleware, matching `/apps/[appId]`
 * and the policy stated in `src/proxy.ts`.
 *
 * `body` is `h-full overflow-hidden` and `.site-header` takes 3.5rem, so this
 * claims exactly the remaining viewport and lets the content pane scroll on its
 * own — otherwise a long app list is clipped instead of scrolled.
 */
export default async function AccountLayout({ children }: { children: ReactNode }) {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) {
    redirectToSignIn();
    return null;
  }

  return (
    <div className="flex h-[calc(100svh-3.5rem)] min-h-0">
      <AccountSidebar />
      <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
