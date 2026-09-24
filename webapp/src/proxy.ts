import { clerkMiddleware } from "@clerk/nextjs/server";
import type { NextFetchEvent, NextRequest } from "next/server";

// Clerk must process a request before auth() can read its session. Pages and
// route handlers enforce access locally.
const clerk = clerkMiddleware();

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  try {
    const response = await clerk(request, event);
    if (response && response.status >= 400) {
      console.error("Clerk proxy returned an error response", { path: request.nextUrl.pathname, status: response.status });
    }
    return response;
  } catch (error) {
    console.error("Clerk proxy failed", { path: request.nextUrl.pathname, error });
    throw error;
  }
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico)).*)",
    "/(api|trpc)(.*)",
  ],
};
