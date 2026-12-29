import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { INGESTION_API_URL } from "@/lib/config";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  const { id } = await params;
  const upstream = `${INGESTION_API_URL}/documents/${id}/file`;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstream, { cache: "no-store" });
  } catch (err) {
    return NextResponse.json(
      { error: t("upstreamUnreachable", { error: String(err) }) },
      { status: 502 }
    );
  }

  if (!upstreamRes.ok) {
    return NextResponse.json(
      { error: t("upstreamStatus", { status: upstreamRes.status }) },
      { status: upstreamRes.status }
    );
  }

  const body = await upstreamRes.arrayBuffer();

  const headers = new Headers();
  const contentType = upstreamRes.headers.get("content-type");
  const contentDisposition = upstreamRes.headers.get("content-disposition");
  if (contentType) headers.set("content-type", contentType);
  if (contentDisposition) headers.set("content-disposition", contentDisposition);

  return new NextResponse(body, { status: 200, headers });
}
