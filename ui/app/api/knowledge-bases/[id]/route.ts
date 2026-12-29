import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { deleteKnowledgeBase } from "@/lib/ingestion/client";

interface Params {
  params: Promise<{ id: string }>;
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  const { id } = await params;
  try {
    await deleteKnowledgeBase(id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 403) {
      return NextResponse.json(
        { error: t("kbSeededCannotDelete") },
        { status: 403 }
      );
    }
    if (status === 404) {
      return NextResponse.json(
        { error: t("kbNotFound") },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { error: t("upstreamUnreachable", { error: String(error) }) },
      { status: 502 }
    );
  }
}
