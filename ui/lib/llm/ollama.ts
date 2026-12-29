/**
 * Ollama LLM provider.
 *
 * Uses the Ollama /api/chat endpoint.
 * Required env vars: OLLAMA_URL
 * Optional: OLLAMA_AUTH (format: "user:password" for HTTP Basic auth)
 *
 * Also implements ModelListingProvider via /admin/api/models (merges tags + ps).
 * Embedding models are filtered out automatically.
 * The active model is resolved client-side (cookie → first available) and sent
 * in every request body; no server-side default model is needed.
 */

import { OLLAMA_URL, OLLAMA_AUTH } from "@/lib/config";
import { getLocaleEnglishName } from "@/i18n/config";
import type { ChatMessage, ChatOptions, ChatResponse, LLMProvider, ModelInfo, ModelListingProvider } from "./types";

export interface OllamaConfig {
  baseUrl?: string;
  model?: string;
  auth?: string;
}

export class OllamaProvider implements LLMProvider, ModelListingProvider {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly authHeader: string | null;

  constructor(config?: OllamaConfig) {
    const rawAuth = config?.auth ?? OLLAMA_AUTH;
    this.baseUrl = config?.baseUrl ?? OLLAMA_URL;
    this.model = config?.model ?? "";
    this.authHeader = rawAuth
      ? `Basic ${Buffer.from(rawAuth).toString("base64")}`
      : null;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.authHeader) h["Authorization"] = this.authHeader;
    return h;
  }

  private async resolveModel(): Promise<string> {
    if (this.model) return this.model;
    const models = await this.listModels();
    return models[0]?.name ?? "";
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse> {
    const activeModel = await this.resolveModel();
    const url = `${this.baseUrl}/api/chat`;
    const body = {
      model: activeModel,
      messages,
      stream: false,
      options: {
        temperature: options?.temperature ?? 0.7,
        num_predict: options?.maxTokens ?? 1024,
      },
    };

    const res = await fetch(url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Ollama chat error ${res.status}: ${text}`);
    }

    const data = await res.json();
    const content: string = data?.message?.content ?? "";
    return { content, model: activeModel };
  }

  async *chatStream(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string> {
    const activeModel = await this.resolveModel();
    const url = `${this.baseUrl}/api/chat`;
    const body = {
      model: activeModel,
      messages,
      stream: true,
      options: {
        temperature: options?.temperature ?? 0.7,
        num_predict: options?.maxTokens ?? 1024,
      },
    };

    const res = await fetch(url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Ollama chat stream error ${res.status}: ${text}`);
    }

    if (!res.body) throw new Error("Ollama chat stream: no response body");

    const decoder = new TextDecoder();
    let buffer = "";

    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          const token: string = parsed?.message?.content ?? "";
          if (token) yield token;
          if (parsed?.done) return;
        } catch {
          // skip malformed lines
        }
      }
    }

    // flush remainder
    if (buffer.trim()) {
      try {
        const parsed = JSON.parse(buffer.trim());
        const token: string = parsed?.message?.content ?? "";
        if (token) yield token;
      } catch {
        // ignore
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
    // Ollama does not have a standard speech-to-text endpoint.
    throw new Error("Speech-to-text is not supported by the Ollama provider.");
  }

  /**
   * Lists all non-embedding models available on the Ollama server.
   * Uses /admin/api/models which merges /api/tags + /api/ps in one request,
   * giving us both availability and loaded-in-VRAM status.
   *
   * Implements ModelListingProvider.
   */
  async listModels(): Promise<ModelInfo[]> {
    try {
      const url = `${this.baseUrl}/admin/api/models`;
      const res = await fetch(url, { headers: this.headers() });
      if (!res.ok) return [];

      const data = await res.json();
      const raw: Array<{
        name: string;
        loaded?: boolean;
        size_vram?: number | null;
        expires_at?: string | null;
        details?: { family?: string; families?: string[] };
      }> = data?.models ?? [];

      return raw
        .filter((m) => {
          const name = (m.name ?? "").toLowerCase();
          const family = (m.details?.family ?? "").toLowerCase();
          const families = (m.details?.families ?? []).map((f: string) => f.toLowerCase());
          return (
            !name.includes("embed") &&
            !family.includes("embed") &&
            !families.some((f: string) => f.includes("embed"))
          );
        })
        .map((m) => ({
          name: m.name,
          loaded: m.loaded ?? false,
          sizeVram: m.size_vram ?? null,
          expiresAt: m.expires_at ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }
}
