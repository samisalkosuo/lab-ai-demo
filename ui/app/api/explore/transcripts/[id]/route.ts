/**
 * /api/explore/transcripts/[id]
 *
 *   GET    → TranscriptRecord (full detail with text, srt, vtt, raw_json)
 *   DELETE → { deleted: true }
 *
 * The owner is always the logged-in user.
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { deleteTranscript, getTranscript } from "@/lib/ingestion/client";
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
    const transcript = await getTranscript(id, owner);
    return NextResponse.json(transcript);
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  const t = await getTranslations("errors");
  const { id } = await params;
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  try {
    await deleteTranscript(id, owner);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}
