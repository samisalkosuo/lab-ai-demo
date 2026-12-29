/**
 * Shared helpers for the /api/explore/* route handlers (server only).
 */

import { NextResponse } from "next/server";
import type { getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { ExploreApiError } from "@/lib/ingestion/client";

/** Translator for the `errors` namespace. */
export type ErrorsT = Awaited<ReturnType<typeof getTranslations<"errors">>>;

/** Owner of every explore document = the logged-in username. Null when there is no session. */
export async function getSessionOwner(): Promise<string | null> {
  const session = await auth();
  const name = session?.user?.name?.trim();
  return name ? name : null;
}

/** Translated message for an error returned by the Ingestion API's explore endpoints. */
export function exploreErrorMessage(t: ErrorsT, err: unknown): { message: string; status: number } {
  if (err instanceof ExploreApiError) {
    const detail = err.detail ?? "";
    switch (err.status) {
      case 400:
        return { message: t("exploreInvalidRequest", { error: detail }), status: 400 };
      case 403:
        return { message: t("exploreForbidden"), status: 403 };
      case 404:
        return { message: t("documentNotFound"), status: 404 };
      case 415:
        return { message: t("exploreUnsupportedType"), status: 415 };
      case 422:
        return { message: t("exploreExtractionFailed", { error: detail }), status: 422 };
      case 502:
        return { message: t("exploreEmbeddingFailed", { error: detail }), status: 502 };
      default:
        return { message: t("exploreFailed", { status: err.status, error: detail }), status: 500 };
    }
  }
  return { message: t("upstreamUnreachable", { error: String(err) }), status: 502 };
}

export function unauthorizedResponse(t: ErrorsT): NextResponse {
  return NextResponse.json({ error: t("unauthorized") }, { status: 401 });
}

export function exploreErrorResponse(t: ErrorsT, err: unknown): NextResponse {
  const { message, status } = exploreErrorMessage(t, err);
  return NextResponse.json({ error: message }, { status });
}
