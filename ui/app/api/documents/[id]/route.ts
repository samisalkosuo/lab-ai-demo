import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getDocument } from "@/lib/ingestion/client";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  try {
    const { id } = await params;
    const doc = await getDocument(id);
    if (!doc) {
      return NextResponse.json({ error: t("documentNotFound") }, { status: 404 });
    }
    return NextResponse.json(doc);
  } catch (error) {
    return NextResponse.json({ error: t("unexpected", { error: String(error) }) }, { status: 500 });
  }
}
