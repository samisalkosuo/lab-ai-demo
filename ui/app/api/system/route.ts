import { NextResponse } from "next/server";
import {
  getLLMConfig,
  INGESTION_API_URL,
  WATSONX_URL,
  LLM_PROVIDER,
} from "@/lib/config";
import { getLLMProvider, isModelListingProvider } from "@/lib/llm";

const OPENAI_BASE_URL = "https://api.openai.com";
const RHAI_BASE_HOST = "https://us-east.rhai.ibm.com";

export async function GET() {
  const cfg = getLLMConfig();

  let model: string;
  let url: string;

  switch (cfg.provider) {
    case "ollama":
      model = cfg.ollamaModel;
      url = cfg.ollamaUrl;
      break;
    case "watsonx":
      model = cfg.watsonxModelId;
      url = WATSONX_URL;
      break;
    case "rhai":
      model = cfg.rhaiModel;
      // Show the resolved endpoint if explicit, else derive from project ID for display
      url = cfg.rhaiEndpoint || (cfg.rhaiProjectId ? `${RHAI_BASE_HOST}/v1/projects/${cfg.rhaiProjectId}/inference` : RHAI_BASE_HOST);
      break;
    case "openai":
      model = cfg.openAiModel;
      url = OPENAI_BASE_URL;
      break;
    default:
      model = "";
      url = "";
  }

  const provider = getLLMProvider();

  return NextResponse.json({
    ingestionApiUrl: INGESTION_API_URL,
    llm: {
      provider: LLM_PROVIDER,
      model,
      url,
      /** The server-configured default model — used as fallback when the client has no cookie. */
      defaultModel: model,
      supportsModelListing: isModelListingProvider(provider),
    },
  });
}
