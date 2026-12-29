import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";

export async function POST(req: NextRequest) {
  const t = await getTranslations("errors");
  try {
    let modelOverride: string | undefined;
    try {
      const body = await req.json();
      modelOverride = typeof body?.model === "string" ? body.model : undefined;
    } catch {
      // body is optional — ignore parse errors
    }
    const provider = modelOverride ? getLLMProviderForModel(modelOverride) : getLLMProvider();
    const response = await provider.chat([
      { role: "user", content: "Reply with exactly: Hello from AI Demo." },
    ]);
    return NextResponse.json({ ok: true, response: response.content, model: response.model });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: t("llmTestFailed", { error: String(error) }) },
      { status: 500 }
    );
  }
}
