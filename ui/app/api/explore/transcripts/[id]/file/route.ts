/**
 * GET /api/explore/transcripts/[id]/file
 *
 * Proxies the stored audio/video file (if stored) with its content type.
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getTranscriptFile } from "@/lib/ingestion/client";
import {
  exploreErrorResponse,
  getSessionOwner,
  unauthorizedResponse,
} from "@/lib/explore/route-helpers";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  const { id } = await params;
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  try {
    const upstream = await getTranscriptFile(id, owner);
    const headers = new Headers();
    const contentType = upstream.headers.get("content-type");
    const contentDisposition = upstream.headers.get("content-disposition");
    if (contentType) headers.set("content-type", contentType);
    if (contentDisposition) headers.set("content-disposition", contentDisposition);
    headers.set("cache-control", "private, no-store");
    return new NextResponse(await upstream.arrayBuffer(), { status: 200, headers });
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}
