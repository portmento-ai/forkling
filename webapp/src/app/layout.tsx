import type { Metadata } from "next";
import Link from "next/link";
import { ClerkProvider, Show, SignInButton, UserButton } from "@clerk/nextjs";
import "./globals.css";

export const metadata: Metadata = {
  title: "Forkling",
  description: "Sandboxed generated apps",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <ClerkProvider>
      <html lang="en">
        <body>
          <header className="site-header">
            <Link href="/">Forkling</Link>
            <Show when="signed-out"><SignInButton><button>Sign in</button></SignInButton></Show>
            <Show when="signed-in"><UserButton /></Show>
          </header>
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
