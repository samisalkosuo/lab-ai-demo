/**
 * OpenAI LLM provider.
 *
 * Uses the OpenAI chat completions and audio transcription APIs.
 * Required env vars: OPENAI_API_KEY
 * Optional: OPENAI_MODEL (default: gpt-4o-mini)
 */

import { OPENAI_API_KEY, OPENAI_MODEL } from "@/lib/config";
import { getLocaleEnglishName } from "@/i18n/config";
import type { ChatMessage, ChatOptions, ChatResponse, LLMProvider } from "./types";

export interface OpenAIConfig {
  model?: string;
}

export class OpenAIProvider implements LLMProvider {
  private readonly apiKey: string;
  private readonly model: string;

  constructor(config?: OpenAIConfig) {
    this.apiKey = OPENAI_API_KEY;
    this.model = config?.model ?? OPENAI_MODEL;
  }

  private assertConfigured() {
    if (!this.apiKey) {
      throw new Error("OpenAI is not configured. Set OPENAI_API_KEY.");
    }
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse> {
    this.assertConfigured();

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: options?.temperature ?? 0.7,
        max_tokens: options?.maxTokens ?? 1024,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OpenAI chat error ${res.status}: ${text}`);
    }

    const data = await res.json();
    const content: string = data?.choices?.[0]?.message?.content ?? "";
    return { content, model: this.model };
  }

  async *chatStream(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string> {
    this.assertConfigured();

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: options?.temperature ?? 0.7,
        max_tokens: options?.maxTokens ?? 1024,
        stream: true,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OpenAI chat stream error ${res.status}: ${text}`);
    }

    if (!res.body) throw new Error("OpenAI chat stream: no response body");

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

  async transcribe(audioBuffer: Buffer, mimeType: string, filename: string): Promise<string> {
    this.assertConfigured();

    const formData = new FormData();
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType });
    formData.append("file", blob, filename);
    formData.append("model", "whisper-1");

    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: formData,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OpenAI transcription error ${res.status}: ${text}`);
    }

    const data = await res.json();
    return data?.text ?? "";
  }
}
