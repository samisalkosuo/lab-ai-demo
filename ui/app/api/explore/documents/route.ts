/**
 * /api/explore/documents
 *
 *   GET   ?limit=<n>      → ExploreDocument[] (the logged-in user's recent documents)
 *   POST  multipart/form-data with part `file` → ExploreDocument
 *         (201 = newly processed, 200 = same content already stored, no re-processing)
 *
 * The owner is always the logged-in user; any `owner` sent by the client is ignored.
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { listExploreDocuments, uploadExploreDocument } from "@/lib/ingestion/client";
import { MAX_UPLOAD_SIZE_MB } from "@/lib/config";
import {
  exploreErrorResponse,
  getSessionOwner,
  unauthorizedResponse,
} from "@/lib/explore/route-helpers";

export async function GET(req: NextRequest) {
  const t = await getTranslations("errors");
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  const limitParam = req.nextUrl.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    return NextResponse.json({ error: t("exploreLimitInteger") }, { status: 400 });
  }

  try {
    return NextResponse.json(await listExploreDocuments(owner, limit));
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}

export async function POST(req: NextRequest) {
  const t = await getTranslations("errors");
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  let file: File;
  try {
    const formData = await req.formData();
    const entry = formData.get("file");
    if (!entry || !(entry instanceof File)) {
      return NextResponse.json({ error: t("exploreFileRequired") }, { status: 400 });
    }
    file = entry;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: t("uploadFailed", { error: detail }) }, { status: 400 });
  }

  if (file.size > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
    return NextResponse.json(
      { error: t("fileTooLarge", { max: MAX_UPLOAD_SIZE_MB }) },
      { status: 413 }
    );
  }

  try {
    const { document, created } = await uploadExploreDocument(owner, file);
    return NextResponse.json(document, { status: created ? 201 : 200 });
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}
