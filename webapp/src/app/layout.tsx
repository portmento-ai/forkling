import type { Metadata } from "next";
import Link from "next/link";
import { ClerkProvider, Show, SignInButton, UserButton } from "@clerk/nextjs";

import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: "Forkling",
  description: "Sandboxed generated apps",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <ClerkProvider>
      <html lang="en" className="h-full antialiased">
        <body className="h-full overflow-hidden bg-background text-foreground">
          <TooltipProvider>
            <header className="site-header">
              <Link href="/">Forkling</Link>
              <Show when="signed-out"><SignInButton><button>Sign in</button></SignInButton></Show>
              <Show when="signed-in"><UserButton /></Show>
            </header>
            {children}
          </TooltipProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
