import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ClerkProvider, Show, SignInButton } from "@clerk/nextjs";

import { Button } from "@/components/ui/button";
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
              <Link href="/" className="flex items-center gap-2">
                <Image
                  src="/TB_logo_01.svg"
                  alt=""
                  aria-hidden
                  width={28}
                  height={28}
                  unoptimized
                  className="size-7"
                />
                Forkling
              </Link>
              <Show when="signed-out">
                <SignInButton>
                  <Button size="sm">Sign in</Button>
                </SignInButton>
              </Show>
            </header>
            {children}
          </TooltipProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}
