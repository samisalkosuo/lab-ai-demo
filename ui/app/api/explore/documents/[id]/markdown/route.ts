/**
 * GET /api/explore/documents/[id]/markdown → { markdown: string }
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getExploreMarkdown } from "@/lib/ingestion/client";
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
    return NextResponse.json({ markdown: await getExploreMarkdown(id, owner) });
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}
