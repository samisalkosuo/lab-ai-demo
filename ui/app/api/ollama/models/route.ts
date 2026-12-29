/**
 * GET /api/ollama/models
 *
 * Returns the list of non-embedding models available on the configured LLM
 * provider.  Delegates to the provider's ModelListingProvider implementation
 * (OllamaProvider.listModels).  If the provider does not implement
 * ModelListingProvider, returns an empty list gracefully.
 *
 * Response: { models: ModelInfo[] }
 *   ModelInfo: { name, loaded, sizeVram, expiresAt }
 *
 * Auth and Ollama URL are resolved server-side — never exposed to the browser.
 */

import { NextResponse } from "next/server";
import { getLLMProvider, isModelListingProvider } from "@/lib/llm";

export async function GET() {
  try {
    const provider = getLLMProvider();
    if (!isModelListingProvider(provider)) {
      return NextResponse.json({ models: [] });
    }
    const models = await provider.listModels();
    return NextResponse.json({ models });
  } catch {
    return NextResponse.json({ models: [] });
  }
}
