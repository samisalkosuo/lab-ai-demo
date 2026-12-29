/**
 * /api/explore/transcripts/[id]/translations
 *
 *   GET  → TranscriptTranslation[] (all saved translations for this transcript)
 *   POST → TranscriptTranslation (save or update a translation)
 *          Request body: { targetLanguage: string, format: string, content: string }
 *
 * The owner is always the logged-in user.
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import {
  listTranscriptTranslations,
  saveTranscriptTranslation,
} from "@/lib/ingestion/client";
import {
  exploreErrorResponse,
  getSessionOwner,
  unauthorizedResponse,
} from "@/lib/explore/route-helpers";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const t = await getTranslations("errors");
  const { id } = await params;
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  try {
    const list = await listTranscriptTranslations(id, owner);
    return NextResponse.json(list);
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const t = await getTranslations("errors");
  const { id } = await params;
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  try {
    const body = await req.json();
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: t("bodyNotObject") }, { status: 400 });
    }
    const { targetLanguage, format, content } = body as {
      targetLanguage?: string;
      format?: string;
      content?: string;
    };
    if (!targetLanguage || typeof targetLanguage !== "string") {
      return NextResponse.json({ error: t("translateMissingLanguage") }, { status: 400 });
    }
    if (!format || typeof format !== "string") {
      return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
    }
    if (typeof content !== "string") {
      return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
    }

    const saved = await saveTranscriptTranslation(id, owner, targetLanguage, format, content);
    return NextResponse.json(saved);
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}
