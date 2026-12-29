/**
 * Full Auth.js configuration — Node.js runtime only.
 *
 * This file imports ldapts (which uses node:crypto, node:net, etc.) and must
 * never be imported by middleware.ts. The middleware uses auth.config.ts instead.
 */
import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { Client, EqualityFilter } from "ldapts";
import {
  LDAP_URL,
  LDAP_BASE_DN,
  LDAP_ADMIN_DN,
  LDAP_ADMIN_PASSWORD,
  LDAP_USERS_OU,
  LDAP_WRITERS_GROUP,
} from "@/lib/config";
import { authConfig } from "@/auth.config";

// ─── Type augmentation ────────────────────────────────────────────────────────
declare module "next-auth" {
  interface Session {
    user: {
      role: string;
    } & DefaultSession["user"];
  }
  interface User {
    role: string;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    role: string;
  }
}

// ─── LDAP helpers ─────────────────────────────────────────────────────────────

/** Resolve a username to its full DN by searching as the admin bind user. */
async function findUserDn(username: string): Promise<string | null> {
  const client = new Client({ url: LDAP_URL });
  try {
    await client.bind(LDAP_ADMIN_DN, LDAP_ADMIN_PASSWORD);
    const { searchEntries } = await client.search(
      `${LDAP_USERS_OU},${LDAP_BASE_DN}`,
      {
        scope: "one",
        // EqualityFilter sends the value as-is, so LDAP filter metacharacters in
        // the username (e.g. "*", "(", ")") cannot alter the search.
        filter: new EqualityFilter({ attribute: "uid", value: username }),
        attributes: ["dn"],
      }
    );
    if (searchEntries.length === 0) return null;
    return searchEntries[0].dn;
  } finally {
    await client.unbind();
  }
}

/** Determine role by checking group membership for the given user DN. */
async function resolveRole(userDn: string): Promise<"writer" | "reader"> {
  const client = new Client({ url: LDAP_URL });
  try {
    await client.bind(LDAP_ADMIN_DN, LDAP_ADMIN_PASSWORD);
    const { searchEntries } = await client.search(LDAP_WRITERS_GROUP, {
      scope: "base",
      filter: new EqualityFilter({ attribute: "member", value: userDn }),
      attributes: ["dn"],
    });
    return searchEntries.length > 0 ? "writer" : "reader";
  } finally {
    await client.unbind();
  }
}

// ─── Auth.js config (extends the Edge-safe base config) ──────────────────────

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        username: { label: "Username", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const username = credentials?.username as string | undefined;
        const password = credentials?.password as string | undefined;
        if (!username || !password) return null;

        // 1. Find the user's DN via an admin search.
        const userDn = await findUserDn(username).catch(() => null);
        if (!userDn) return null;

        // 2. Verify the password by binding as the user.
        const userClient = new Client({ url: LDAP_URL });
        try {
          await userClient.bind(userDn, password);
        } catch {
          return null;
        } finally {
          await userClient.unbind();
        }

        // 3. Determine role from group membership.
        const role = await resolveRole(userDn).catch(() => "reader" as const);

        return { id: username, name: username, email: undefined, role };
      },
    }),
  ],
});
