import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import type { ChatMessage } from "@/lib/llm/types";

export async function POST(req: NextRequest) {
  const t = await getTranslations("errors");
  let messages: ChatMessage[];
  let modelOverride: string | undefined;

  try {
    const body = await req.json();
    if (!Array.isArray(body?.messages)) {
      return NextResponse.json({ error: t("messagesRequired") }, { status: 400 });
    }
    messages = body.messages as ChatMessage[];
    modelOverride = typeof body.model === "string" ? body.model : undefined;
  } catch {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }

  try {
    const provider = modelOverride ? getLLMProviderForModel(modelOverride) : getLLMProvider();
    const response = await provider.chat(messages);
    return NextResponse.json({ content: response.content, model: response.model });
  } catch (error) {
    return NextResponse.json({ error: t("unexpected", { error: String(error) }) }, { status: 500 });
  }
}
