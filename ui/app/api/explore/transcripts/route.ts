/**
 * /api/explore/transcripts
 *
 *   GET   ?limit=<n>      → TranscriptRecord[] (the logged-in user's recent transcripts)
 *   POST  multipart/form-data with part `file` (and optional `language`) → TranscriptRecord
 *         (201 = newly transcribed, 200 = same content already stored)
 *
 * The owner is always the logged-in user; any `owner` sent by the client is ignored.
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { listTranscripts, uploadTranscript } from "@/lib/ingestion/client";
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
    return NextResponse.json(await listTranscripts(owner, limit));
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}

export async function POST(req: NextRequest) {
  const t = await getTranslations("errors");
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  let file: File;
  let language: string | undefined;

  try {
    const formData = await req.formData();
    const entry = formData.get("file");
    if (!entry || !(entry instanceof File)) {
      return NextResponse.json({ error: t("exploreFileRequired") }, { status: 400 });
    }
    file = entry;

    const langEntry = formData.get("language");
    if (typeof langEntry === "string" && langEntry.trim()) {
      language = langEntry.trim();
    }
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
    const { transcript, created } = await uploadTranscript(owner, file, language);
    return NextResponse.json(transcript, { status: created ? 201 : 200 });
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}
