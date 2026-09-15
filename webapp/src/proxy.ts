import { clerkMiddleware } from "@clerk/nextjs/server";

// Clerk must process a request before auth() can read its session. Pages and
// route handlers enforce access locally.
export default clerkMiddleware();

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico)).*)",
    "/(api|trpc)(.*)",
  ],
};
