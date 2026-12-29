import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { listKnowledgeBases, createKnowledgeBase } from "@/lib/ingestion/client";
import { auth } from "@/auth";

export async function GET() {
  const t = await getTranslations("errors");
  try {
    const session = await auth();
    const username = session?.user?.name ?? undefined;
    const kbs = await listKnowledgeBases({ user: username });
    return NextResponse.json(kbs);
  } catch (error) {
    return NextResponse.json(
      { error: t("upstreamUnreachable", { error: String(error) }) },
      { status: 502 }
    );
  }
}

export async function POST(request: NextRequest) {
  const t = await getTranslations("errors");
  try {
    const session = await auth();
    const username = session?.user?.name ?? null;
    const body = await request.json();
    const { name, slug, description, icon, isShared, is_shared } = body as {
      name: string;
      slug: string;
      description?: string;
      icon?: string;
      isShared?: boolean;
      is_shared?: boolean;
    };
    const sharedValue = isShared ?? is_shared;
    const kb = await createKnowledgeBase({
      name,
      slug,
      description,
      icon,
      is_shared: sharedValue !== undefined ? Boolean(sharedValue) : false,
      created_by: username,
    });
    return NextResponse.json(kb, { status: 201 });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 409) {
      return NextResponse.json(
        { error: t("kbSlugTaken") },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: t("upstreamUnreachable", { error: String(error) }) },
      { status: 502 }
    );
  }
}
