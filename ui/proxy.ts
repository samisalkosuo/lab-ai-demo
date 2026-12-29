/**
 * Next.js proxy (middleware) — runs in the Edge Runtime.
 *
 * Exports the Auth.js `auth` handler directly so the `authorized()` callback
 * in auth.config.ts drives all routing decisions (login redirect + role checks).
 * Must only import from auth.config.ts — never from auth.ts (which uses ldapts).
 */
import NextAuth from "next-auth";
import { authConfig } from "@/auth.config";

export const { auth: default_ } = NextAuth(authConfig);
export default default_;

export const config = {
  matcher: [
    /*
     * Match all paths except:
     *  - _next/static  (Next.js static assets)
     *  - _next/image   (Next.js image optimisation)
     *  - favicon.ico
     *  - /api/auth/*   (Auth.js internal endpoints — must never be gated)
     */
    "/((?!_next/static|_next/image|favicon.ico|api/auth).*)",
  ],
};
