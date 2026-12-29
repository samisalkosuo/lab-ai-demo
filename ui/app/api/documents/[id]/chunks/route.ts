import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getDocumentChunks } from "@/lib/ingestion/client";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  try {
    const { id } = await params;
    const chunks = await getDocumentChunks(id);
    return NextResponse.json(chunks);
  } catch (error) {
    return NextResponse.json({ error: t("unexpected", { error: String(error) }) }, { status: 500 });
  }
}
