/**
 * watsonx.ai LLM provider.
 *
 * Uses the watsonx.ai Chat REST API (/ml/v1/text/chat and /ml/v1/text/chat_stream).
 * IAM bearer token is obtained from https://iam.cloud.ibm.com/identity/token and
 * cached until shortly before expiry (60 s safety margin).
 *
 * Also implements ModelListingProvider via GET /ml/v1/foundation_model_specs
 * (public catalog endpoint, no auth required). Only models with
 * filters=function_text_chat are listed — these are the models that support
 * the chat API used by this provider.
 *
 * Required env vars: WATSONX_URL, WATSONX_API_KEY, WATSONX_PROJECT_ID, WATSONX_MODEL_ID
 */

import {
  WATSONX_URL,
  WATSONX_API_KEY,
  WATSONX_PROJECT_ID,
  WATSONX_MODEL_ID,
} from "@/lib/config";
import { getLocaleEnglishName } from "@/i18n/config";
import type { ChatMessage, ChatOptions, ChatResponse, LLMProvider, ModelInfo, ModelListingProvider } from "./types";

// API version for the watsonx.ai Chat endpoints
const WATSONX_API_VERSION = "2024-05-31";
// API version for the foundation model specs (catalog) endpoint
const WATSONX_SPECS_VERSION = "2024-05-01";

// IAM token exchange endpoint (IBM Cloud)
const IAM_TOKEN_URL = "https://iam.cloud.ibm.com/identity/token";

// Safety margin: refresh the token 60 s before it expires
const TOKEN_EXPIRY_MARGIN_MS = 60_000;

interface IamTokenCache {
  accessToken: string;
  /** Epoch ms at which the token expires */
  expiresAt: number;
}

export interface WatsonxConfig {
  modelId?: string;
}

export class WatsonxProvider implements LLMProvider, ModelListingProvider {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly projectId: string;
  private readonly modelId: string;

  /** Module-level token cache shared across instances with the same API key. */
  private static _tokenCache: IamTokenCache | null = null;

  constructor(config?: WatsonxConfig) {
    this.baseUrl = WATSONX_URL;
    this.apiKey = WATSONX_API_KEY;
    this.projectId = WATSONX_PROJECT_ID;
    this.modelId = config?.modelId ?? WATSONX_MODEL_ID;
  }

  private assertConfigured() {
    if (!this.baseUrl || !this.apiKey || !this.projectId) {
      throw new Error(
        "watsonx.ai is not configured. Set WATSONX_URL, WATSONX_API_KEY, and WATSONX_PROJECT_ID."
      );
    }
  }

  /**
   * Returns a valid IAM bearer token, fetching a fresh one when the cached
   * token is absent or within TOKEN_EXPIRY_MARGIN_MS of expiry.
   */
  private async getIamToken(): Promise<string> {
    const cache = WatsonxProvider._tokenCache;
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
      throw new Error(`watsonx.ai IAM token exchange failed ${res.status}: ${text}`);
    }

    const data = await res.json();
    const accessToken: string = data.access_token;
    const expiresIn: number = data.expires_in ?? 3600; // seconds

    WatsonxProvider._tokenCache = {
      accessToken,
      expiresAt: Date.now() + expiresIn * 1000,
    };

    return accessToken;
  }

  /**
   * Converts ChatMessage[] (with plain string content) to the watsonx.ai
   * messages format (content as an array of { type, text } objects for user/assistant,
   * or a plain string for system messages which some models require).
   */
  private toWatsonxMessages(messages: ChatMessage[]) {
    return messages.map((m) => {
      if (m.role === "system") {
        // system role uses plain string content
        return { role: m.role, content: m.content };
      }
      return {
        role: m.role,
        content: [{ type: "text", text: m.content }],
      };
    });
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse> {
    this.assertConfigured();
    const token = await this.getIamToken();

    const url = `${this.baseUrl}/ml/v1/text/chat?version=${WATSONX_API_VERSION}`;
    const body = {
      model_id: this.modelId,
      project_id: this.projectId,
      messages: this.toWatsonxMessages(messages),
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
      throw new Error(`watsonx.ai chat error ${res.status}: ${text}`);
    }

    const data = await res.json();
    // Response shape: { choices: [{ message: { content: string } }], model: string }
    const content: string = data?.choices?.[0]?.message?.content ?? "";
    return { content, model: this.modelId };
  }

  async *chatStream(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string> {
    this.assertConfigured();
    const token = await this.getIamToken();

    const url = `${this.baseUrl}/ml/v1/text/chat_stream?version=${WATSONX_API_VERSION}`;
    const body = {
      model_id: this.modelId,
      project_id: this.projectId,
      messages: this.toWatsonxMessages(messages),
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
      throw new Error(`watsonx.ai chat stream error ${res.status}: ${text}`);
    }

    if (!res.body) throw new Error("watsonx.ai chat stream: no response body");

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
          // SSE shape: { choices: [{ delta: { content?: string }, finish_reason?: string }] }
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
    // TODO: Implement using watsonx.ai Voxtral model when API details are confirmed.
    // See: local/notes.md — voxtral in cloud watsonx.ai
    throw new Error(
      "Speech-to-text via watsonx.ai Voxtral is not yet implemented. API details needed."
    );
  }

  /**
   * Lists watsonx.ai foundation models that support the chat API.
   * Uses GET /ml/v1/foundation_model_specs?filters=function_text_chat — a
   * public catalog endpoint that requires no IAM token.
   *
   * watsonx models are serverless (always available), so loaded=false and
   * sizeVram/expiresAt are always null — the concept doesn't apply.
   *
   * Implements ModelListingProvider.
   */
  async listModels(): Promise<ModelInfo[]> {
    if (!this.baseUrl) return [];
    try {
      const url = `${this.baseUrl}/ml/v1/foundation_model_specs?version=${WATSONX_SPECS_VERSION}&filters=function_text_chat`;
      const res = await fetch(url);
      if (!res.ok) return [];

      const data = await res.json();
      // Response shape: { resources: [{ model_id: string, label: string, ... }] }
      const resources: Array<{ model_id?: string }> = data?.resources ?? [];

      return resources
        .filter((r) => typeof r.model_id === "string" && r.model_id.length > 0)
        .map((r) => ({
          name: r.model_id as string,
          loaded: null,   // serverless — VRAM concept does not apply
          sizeVram: null,
          expiresAt: null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }
}
