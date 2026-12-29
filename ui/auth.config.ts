/**
 * Edge-safe Auth.js configuration.
 *
 * This file must NOT import any Node.js-only modules (ldapts, node:crypto, etc.)
 * because it is imported by proxy.ts which runs in the Edge Runtime.
 *
 * The full config (with the LDAP Credentials provider) lives in auth.ts and is
 * only imported by server-side code (API routes, Server Components).
 */
import type { NextAuthConfig } from "next-auth";
import { NextResponse } from "next/server";

// Routes that require the 'writer' role (checked after auth is confirmed)
const WRITE_PATTERNS: { method: string; pattern: RegExp }[] = [
  // POST /api/documents (document upload) — not sub-paths like /translate
  { method: "POST",   pattern: /^\/api\/documents\/?$/ },
  { method: "DELETE", pattern: /^\/api\/documents\// },
  // Knowledge bases: create, delete, and ingest/generate documents into one.
  // (Explore routes are scoped to the logged-in owner, so they stay open to readers.)
  { method: "POST",   pattern: /^\/api\/knowledge-bases\/?$/ },
  { method: "DELETE", pattern: /^\/api\/knowledge-bases\/[^/]+\/?$/ },
  { method: "POST",   pattern: /^\/api\/knowledge-bases\/[^/]+\/(ingest|generate)\/?$/ },
];

export const authConfig: NextAuthConfig = {
  providers: [],          // populated in auth.ts with the Credentials+LDAP provider
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  callbacks: {
    authorized({ auth, request }) {
      const { pathname } = request.nextUrl;

      // Always allow the login page (avoids redirect loop)
      if (pathname.startsWith("/login")) return true;

      // No session → redirect to /login
      if (!auth) return false;

      // Enforce writer role on write-gated routes
      const isWriteRoute = WRITE_PATTERNS.some(
        ({ method, pattern }) =>
          request.method === method && pattern.test(pathname)
      );
      if (isWriteRoute && (auth.user as { role?: string })?.role !== "writer") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      return true;
    },
    jwt({ token, user }) {
      if (user) token.role = (user as { role?: string }).role ?? "reader";
      return token;
    },
    session({ session, token }) {
      (session.user as { role?: string }).role = token.role as string;
      return session;
    },
  },
};
