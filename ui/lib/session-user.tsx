"use client";

/**
 * Makes the logged-in username (resolved on the server in the main layout)
 * available to client components, so persisted state can be namespaced per user.
 */

import { createContext, useContext } from "react";

const SessionUserContext = createContext<string | null>(null);

export function SessionUserProvider({
  username,
  children,
}: {
  username: string | null;
  children: React.ReactNode;
}) {
  return <SessionUserContext.Provider value={username}>{children}</SessionUserContext.Provider>;
}

export function useSessionUser(): string | null {
  return useContext(SessionUserContext);
}
