/**
 * Red Hat AI Inference (RHAI) LLM provider.
 *
 * Uses the Red Hat AI Inference on IBM Cloud API, which is OpenAI-compatible:
 *   POST {endpoint}/chat/completions   (non-streaming and streaming)
 *   GET  {endpoint}/models             (model listing, requires auth)
 *
 * Authentication: IBM Cloud IAM bearer token, obtained from
 *   https://iam.cloud.ibm.com/identity/token with an API key.
 * Token is cached and refreshed 60 s before expiry (shared with WatsonxProvider pattern).
 *
 * Required env vars:
 *   RHAI_API_KEY      — IBM Cloud API key
 *   RHAI_PROJECT_ID   — RHAI project ID
 *   RHAI_ENDPOINT     — Full inference base URL, e.g.
 *                       https://us-east.rhai.ibm.com/v1/projects/{PROJECT_ID}/inference
 *                       (derived from RHAI_PROJECT_ID if not set explicitly)
 *
 * The active model is resolved client-side (cookie → first available) and sent
 * in every request body; no server-side default model is needed.
 */

import {
  RHAI_API_KEY,
  RHAI_PROJECT_ID,
  RHAI_ENDPOINT,
} from "@/lib/config";
import { getLocaleEnglishName } from "@/i18n/config";
import type { ChatMessage, ChatOptions, ChatResponse, LLMProvider, ModelInfo, ModelListingProvider } from "./types";

// IAM token exchange — same endpoint as watsonx
const IAM_TOKEN_URL = "https://iam.cloud.ibm.com/identity/token";
const TOKEN_EXPIRY_MARGIN_MS = 60_000;

const RHAI_BASE_HOST = "https://us-east.rhai.ibm.com";

interface IamTokenCache {
  accessToken: string;
  expiresAt: number;
}

export interface RhaiConfig {
  apiKey?: string;
  projectId?: string;
  /** Explicit full inference endpoint. Derived from projectId if omitted. */
  endpoint?: string;
  model?: string;
}

export class RhaiProvider implements LLMProvider, ModelListingProvider {
  private readonly endpoint: string;
  private readonly model: string;
  private readonly apiKey: string;

  /** Module-level token cache shared across all instances. */
  private static _tokenCache: IamTokenCache | null = null;

  constructor(config?: RhaiConfig) {
    this.apiKey = config?.apiKey ?? RHAI_API_KEY;
    const projectId = config?.projectId ?? RHAI_PROJECT_ID;

    // Resolve the inference base URL:
    // 1. Use explicit endpoint from config/env if provided.
    // 2. Otherwise derive from project ID.
    const explicit = config?.endpoint ?? RHAI_ENDPOINT;
    this.endpoint = explicit
      ? explicit
      : projectId
      ? `${RHAI_BASE_HOST}/v1/projects/${projectId}/inference`
      : "";

    this.model = config?.model ?? "";
  }

  private assertConfigured() {
    if (!this.apiKey || !this.endpoint) {
      throw new Error(
        "Red Hat AI Inference is not configured. Set RHAI_API_KEY and RHAI_ENDPOINT (or RHAI_PROJECT_ID)."
      );
    }
  }

  private async getIamToken(): Promise<string> {
    const cache = RhaiProvider._tokenCache;
    if (cache && Date.now() < cache.expiresAt - TOKEN_EXPIRY_MARGIN_MS) {
      return cache.accessToken;
    }

    const res = await fetch(IAM_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn:ibm:params:oauth:grant-type:apikey&apikey=${encodeURIComponent(this.apiKey)}`,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`RHAI IAM token exchange failed ${res.status}: ${text}`);
    }

    const data = await res.json();
    const accessToken: string = data.access_token;
    const expiresIn: number = data.expires_in ?? 3600;

    RhaiProvider._tokenCache = {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
    };

    return accessToken;
  }

  private async resolveModel(): Promise<string> {
    if (this.model) return this.model;
    const models = await this.listModels();
    return models[0]?.name ?? "";
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse> {
    this.assertConfigured();
    const token = await this.getIamToken();
    const activeModel = await this.resolveModel();

    const url = `${this.endpoint}/chat/completions`;
    const body = {
      model: activeModel,
      messages,
      stream: false,
      max_tokens: options?.maxTokens ?? 1024,
      temperature: options?.temperature ?? 0.7,
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`RHAI chat error ${res.status}: ${text}`);
    }

    const data = await res.json();
    // OpenAI-compatible response: { choices: [{ message: { content } }] }
    const content: string = data?.choices?.[0]?.message?.content ?? "";
    return { content, model: activeModel };
  }

  async *chatStream(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string> {
    this.assertConfigured();
    const token = await this.getIamToken();
    const activeModel = await this.resolveModel();

    const url = `${this.endpoint}/chat/completions`;
    const body = {
      model: activeModel,
      messages,
      stream: true,
      max_tokens: options?.maxTokens ?? 1024,
      temperature: options?.temperature ?? 0.7,
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`RHAI chat stream error ${res.status}: ${text}`);
    }

    if (!res.body) throw new Error("RHAI chat stream: no response body");

    const decoder = new TextDecoder();
    let buffer = "";

    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === "data: [DONE]") continue;
        if (!trimmed.startsWith("data:")) continue;

        const jsonStr = trimmed.slice("data:".length).trim();
        if (!jsonStr) continue;

        try {
          const parsed = JSON.parse(jsonStr);
          // OpenAI-compatible SSE: { choices: [{ delta: { content? }, finish_reason? }] }
          const delta: string = parsed?.choices?.[0]?.delta?.content ?? "";
          if (delta) yield delta;
          const finishReason: string | null = parsed?.choices?.[0]?.finish_reason ?? null;
          if (finishReason === "stop" || finishReason === "length") return;
        } catch {
          // skip malformed SSE lines
        }
      }
    }

    // flush remainder
    if (buffer.trim() && buffer.trim().startsWith("data:")) {
      const jsonStr = buffer.trim().slice("data:".length).trim();
      if (jsonStr && jsonStr !== "[DONE]") {
        try {
          const parsed = JSON.parse(jsonStr);
          const delta: string = parsed?.choices?.[0]?.delta?.content ?? "";
          if (delta) yield delta;
        } catch {
          // ignore
        }
      }
    }
  }

  async translate(text: string, sourceLang: string, targetLang: string): Promise<string> {
    const targetName = getLocaleEnglishName(targetLang);
    const fromLabel = sourceLang === "auto" ? "the source language" : getLocaleEnglishName(sourceLang);
    const messages: ChatMessage[] = [
      {
        role: "system",
        content: `You are an expert translator. Your sole task is to translate the provided text from ${fromLabel} into ${targetName}. Maintain all original markdown formatting, headers, lists, code blocks, and structural elements exactly. Output ONLY the raw ${targetName} translation with no introduction, explanation, commentary, or conversational framing.`,
      },
      {
        role: "user",
        content: `Translate the following text into ${targetName}:\n\n${text}\n\nOutput only the ${targetName} translation:`,
      },
    ];
    const response = await this.chat(messages, { temperature: 0.1, maxTokens: 4096 });
    let content = response.content.trim();
    if (content.includes("</think>")) {
      content = content.split("</think>").pop()?.trim() ?? content;
    }
    return content;
  }

  async transcribe(_audioBuffer: Buffer, _mimeType: string, _filename: string): Promise<string> {
    throw new Error("Speech-to-text is not supported by the Red Hat AI Inference provider.");
  }

  /**
   * Lists models available on the RHAI project endpoint.
   * Uses GET {endpoint}/models — requires IAM bearer token.
   * Response: OpenAI-compatible { data: [{ id: string, ... }] }
   *
   * RHAI models are cloud-hosted (serverless), so loaded=null and
   * sizeVram/expiresAt are always null.
   *
   * Implements ModelListingProvider.
   */
  async listModels(): Promise<ModelInfo[]> {
    if (!this.apiKey || !this.endpoint) return [];
    try {
      const token = await this.getIamToken();
      const url = `${this.endpoint}/models`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return [];

      const data = await res.json();
      // OpenAI-compatible list: { data: [{ id: string, object: "model", ... }] }
      const items: Array<{ id?: string }> = data?.data ?? [];

      return items
        .filter((m) => {
          if (typeof m.id !== "string" || m.id.length === 0) return false;
          // Exclude embedding models (same rule as Ollama)
          return !m.id.toLowerCase().includes("embed");
        })
        .map((m) => ({
          name: m.id as string,
          loaded: null,   // cloud-hosted — VRAM concept does not apply
          sizeVram: null,
          expiresAt: null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }
}
