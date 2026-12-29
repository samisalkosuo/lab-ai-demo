import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import { INGESTION_API_URL, LLM_TRANSLATE_MAX_CHARS } from "@/lib/config";
import { isLocale } from "@/i18n/config";
import { splitForTranslation } from "@/lib/explore/translate-chunks";

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: Params) {
  const t = await getTranslations("errors");
  const { id } = await params;

  // ── Parse request body ────────────────────────────────────────────────────
  let targetLanguage: string;
  let modelOverride: string | undefined;

  try {
    const body = await req.json();
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: t("bodyNotObject") }, { status: 400 });
    }
    const b = body as Record<string, unknown>;
    if (typeof b.targetLanguage !== "string" || !b.targetLanguage) {
      return NextResponse.json(
        { error: t("translateMissingLanguage") },
        { status: 400 }
      );
    }
    if (!isLocale(b.targetLanguage)) {
      return NextResponse.json(
        { error: t("translateMissingLanguage") },
        { status: 400 }
      );
    }
    targetLanguage = b.targetLanguage;
    modelOverride = typeof b.model === "string" ? b.model : undefined;
  } catch {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }

  // ── Fetch document file text from upstream ────────────────────────────────
  const upstream = `${INGESTION_API_URL}/documents/${id}/file`;
  let fileText: string;

  try {
    const upstreamRes = await fetch(upstream, { cache: "no-store" });
    if (!upstreamRes.ok) {
      return NextResponse.json(
        { error: t("upstreamStatus", { status: upstreamRes.status }) },
        { status: upstreamRes.status }
      );
    }
    const buffer = await upstreamRes.arrayBuffer();
    fileText = new TextDecoder().decode(buffer);
    if (LLM_TRANSLATE_MAX_CHARS > 0 && fileText.length > LLM_TRANSLATE_MAX_CHARS) {
      return NextResponse.json(
        { error: t("translateFileTooLarge") },
        { status: 413 }
      );
    }
  } catch (err) {
    return NextResponse.json(
      { error: t("upstreamUnreachable", { error: String(err) }) },
      { status: 502 }
    );
  }

  // ── Translate via LLM ─────────────────────────────────────────────────────
  try {
    const provider = modelOverride
      ? getLLMProviderForModel(modelOverride)
      : getLLMProvider();
    // One call is capped at 4096 output tokens, so long texts are translated chunk by chunk.
    const translated: string[] = [];
    for (const chunk of splitForTranslation(fileText)) {
      if (req.signal.aborted) return new Response(null, { status: 499 });
      translated.push(await provider.translate(chunk, "auto", targetLanguage));
    }
    return NextResponse.json({ content: translated.join("\n\n") });
  } catch (err) {
    return NextResponse.json(
      { error: t("translateFailed", { error: String(err) }) },
      { status: 500 }
    );
  }
}
