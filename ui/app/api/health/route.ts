import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getHealth } from "@/lib/ingestion/client";

export async function GET() {
  const t = await getTranslations("errors");
  try {
    const health = await getHealth();
    return NextResponse.json(health);
  } catch (error) {
    return NextResponse.json(
      { status: "error", error: t("upstreamUnreachable", { error: String(error) }) },
      { status: 503 }
    );
  }
}
