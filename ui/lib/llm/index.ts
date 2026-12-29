/**
 * LLM provider factory.
 * Returns the single configured provider instance.
 *
 * Per-request model overrides are handled at the API route level — pass
 * `model` in the request body and use `getLLMProviderForModel(model)` to
 * create a provider with that specific model.
 *
 * Supported provider values: "watsonx" | "ollama" | "openai" | "rhai"
 */

import { getLLMConfig } from "@/lib/config";
import type { LLMProvider } from "./types";

let _instance: LLMProvider | null = null;

export function getLLMProvider(): LLMProvider {
  if (_instance) return _instance;

  const config = getLLMConfig();

  let instance: LLMProvider;

  switch (config.provider) {
    case "watsonx": {
      const { WatsonxProvider } = require("./watsonx");
      instance = new WatsonxProvider({ modelId: config.watsonxModelId });
      break;
    }
    case "ollama": {
      const { OllamaProvider } = require("./ollama");
      instance = new OllamaProvider({
        baseUrl: config.ollamaUrl,
        model: config.ollamaModel,
        auth: config.ollamaAuth,
      });
      break;
    }
    case "rhai": {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { RhaiProvider } = require("./rhai");
      instance = new RhaiProvider({
        apiKey: config.rhaiApiKey,
        projectId: config.rhaiProjectId,
        endpoint: config.rhaiEndpoint,
        model: config.rhaiModel,
      });
      break;
    }
    case "openai": {
      const { OpenAIProvider } = require("./openai");
      instance = new OpenAIProvider({ model: config.openAiModel });
      break;
    }
    default:
      throw new Error(
        `Unknown LLM provider "${config.provider}". Must be one of: watsonx, ollama, openai, rhai.`
      );
  }

  _instance = instance;
  return instance;
}

/**
 * Creates a provider instance using the given model name override.
 * Does NOT cache — each call returns a fresh instance with the specified model.
 * The model override is honoured for all providers that accept a dynamic model arg.
 */
export function getLLMProviderForModel(model: string): LLMProvider {
  const config = getLLMConfig();

  switch (config.provider) {
    case "ollama": {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { OllamaProvider } = require("./ollama");
      return new OllamaProvider({
        baseUrl: config.ollamaUrl,
        model,
        auth: config.ollamaAuth,
      });
    }
    case "watsonx": {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { WatsonxProvider } = require("./watsonx");
      return new WatsonxProvider({ modelId: model });
    }
    case "rhai": {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { RhaiProvider } = require("./rhai");
      return new RhaiProvider({
        apiKey: config.rhaiApiKey,
        projectId: config.rhaiProjectId,
        endpoint: config.rhaiEndpoint,
        model,
      });
    }
    case "openai": {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { OpenAIProvider } = require("./openai");
      return new OpenAIProvider({ model });
    }
    default:
      throw new Error(
        `Unknown LLM provider "${config.provider}". Must be one of: watsonx, ollama, openai, rhai.`
      );
  }
}

export type { LLMProvider, ChatMessage, ChatOptions, ChatResponse, ModelInfo, ModelListingProvider } from "./types";
export { isModelListingProvider } from "./types";
