"use client";

import { useEffect } from "react";
import { clearAllSessionState } from "@/lib/session-store";

/** Renders nothing; wipes this tab's remembered filters/chats (used on the login page). */
export function ClearSessionState() {
  useEffect(() => {
    clearAllSessionState();
  }, []);
  return null;
}
