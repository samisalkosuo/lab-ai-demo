import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { listDocuments } from "@/lib/ingestion/client";

export async function GET(request: NextRequest) {
  const t = await getTranslations("errors");
  try {
    const { searchParams } = request.nextUrl;
    // Forward category as-is — the ingestion API accepts the stored category value
    // (e.g. "building_inspection") and filters server-side.
    const category = searchParams.get("category") ?? undefined;
    const docs = await listDocuments({ category });
    return NextResponse.json(docs);
  } catch (error) {
    return NextResponse.json({ error: t("unexpected", { error: String(error) }) }, { status: 500 });
  }
}
