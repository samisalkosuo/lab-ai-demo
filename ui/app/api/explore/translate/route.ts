/**
 * POST /api/explore/translate
 *
 * Translates raw text (no document ID, nothing stored). Shared by the Explore
 * Document translation tabs and the standalone Translate tool.
 *
 * Request body:
 *   { text: string, targetLanguage: <locale code>, sourceLanguage?: "auto" | <locale code>, model?: string }
 * Response: { content: string }
 *
 * Text longer than LLM_TRANSLATE_MAX_CHARS (0 = unlimited) is rejected with 413.
 * `/api/documents/[id]/translate` is a separate route and is not affected.
 */

import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import { LLM_TRANSLATE_MAX_CHARS } from "@/lib/config";
import { isLocale } from "@/i18n/config";
import { getSessionOwner, unauthorizedResponse } from "@/lib/explore/route-helpers";
import { splitForTranslation } from "@/lib/explore/translate-chunks";

export async function POST(req: NextRequest) {
  const t = await getTranslations("errors");
  if (!(await getSessionOwner())) return unauthorizedResponse(t);

  let text: string;
  let targetLanguage: string;
  let sourceLanguage = "auto";
  let modelOverride: string | undefined;

  try {
    const body = await req.json();
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: t("bodyNotObject") }, { status: 400 });
    }
    const b = body as Record<string, unknown>;
    if (typeof b.text !== "string" || !b.text.trim()) {
      return NextResponse.json({ error: t("translateTextRequired") }, { status: 400 });
    }
    if (typeof b.targetLanguage !== "string" || !isLocale(b.targetLanguage)) {
      return NextResponse.json({ error: t("translateMissingLanguage") }, { status: 400 });
    }
    if (b.sourceLanguage !== undefined && b.sourceLanguage !== "auto") {
      if (typeof b.sourceLanguage !== "string" || !isLocale(b.sourceLanguage)) {
        return NextResponse.json({ error: t("translateInvalidSourceLanguage") }, { status: 400 });
      }
      sourceLanguage = b.sourceLanguage;
    }
    text = b.text;
    targetLanguage = b.targetLanguage;
    modelOverride = typeof b.model === "string" && b.model ? b.model : undefined;
  } catch {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }

  if (LLM_TRANSLATE_MAX_CHARS > 0 && text.length > LLM_TRANSLATE_MAX_CHARS) {
    return NextResponse.json(
      { error: t("translateTextTooLarge", { max: LLM_TRANSLATE_MAX_CHARS }) },
      { status: 413 }
    );
  }

  try {
    const provider = modelOverride ? getLLMProviderForModel(modelOverride) : getLLMProvider();
    // One call is capped at 4096 output tokens, so long texts are translated chunk by chunk.
    const translated: string[] = [];
    for (const chunk of splitForTranslation(text)) {
      if (req.signal.aborted) return new Response(null, { status: 499 });
      translated.push(await provider.translate(chunk, sourceLanguage, targetLanguage));
    }
    return NextResponse.json({ content: translated.join("\n\n") });
  } catch (err) {
    return NextResponse.json(
      { error: t("translateFailed", { error: String(err) }) },
      { status: 500 }
    );
  }
}
