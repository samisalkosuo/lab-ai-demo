/**
 * /api/explore/documents/[id]
 *
 *   GET     → ExploreDocument (also updates last-opened time)
 *   DELETE  → { deleted: true }
 *
 * Scoped to the logged-in user; another user's document returns 403.
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { deleteExploreDocument, getExploreDocument } from "@/lib/ingestion/client";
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
    return NextResponse.json(await getExploreDocument(id, owner));
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  const { id } = await params;
  const owner = await getSessionOwner();
  if (!owner) return unauthorizedResponse(t);

  try {
    await deleteExploreDocument(id, owner);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return exploreErrorResponse(t, err);
  }
}
