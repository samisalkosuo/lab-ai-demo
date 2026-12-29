"use server";

import { cookies } from "next/headers";
import {
  isLocale,
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
} from "@/i18n/config";

/**
 * Stores the chosen UI language in the NEXT_LOCALE cookie. Unsupported codes
 * are ignored. The caller is expected to call `router.refresh()` afterwards.
 */
export async function setLocale(code: string): Promise<void> {
  if (!isLocale(code)) return;
  const cookieStore = await cookies();
  cookieStore.set(LOCALE_COOKIE, code, {
    path: "/",
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
  });
}
