/**
 * LLM provider interface and shared types.
 * All LLM providers must implement this interface.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface ChatResponse {
  content: string;
  /** Provider-specific model name used */
  model?: string;
}

export interface LLMProvider {
  /**
   * Send a chat conversation and get a response.
   */
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse>;

  /**
   * Stream a chat conversation as an async iterable of text chunks.
   * Each yielded string is a partial token/word from the model.
   */
  chatStream(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string>;

  /**
   * Translate text from one language to another.
   * sourceLang: ISO 639-1 code, or "auto" for auto-detect.
   */
  translate(text: string, sourceLang: string, targetLang: string): Promise<string>;

  /**
   * Transcribe audio/video bytes to text.
   * Returns the transcript string.
   */
  transcribe(audioBuffer: Buffer, mimeType: string, filename: string): Promise<string>;
}

// ─── Model Listing ─────────────────────────────────────────────────────────────

/**
 * A single model entry returned by a provider's model-listing capability.
 */
export interface ModelInfo {
  name: string;
  /** VRAM bytes currently used; null when not loaded or not applicable. */
  sizeVram: number | null;
  /** ISO 8601 datetime when the model will be evicted from VRAM; null when not loaded or not applicable. */
  expiresAt: string | null;
  /**
   * Whether the model is currently loaded in VRAM.
   * - true  — loaded (Ollama)
   * - false — available but not loaded (Ollama)
   * - null  — concept not applicable for this provider (e.g. watsonx serverless)
   */
  loaded: boolean | null;
}

/**
 * Optional capability interface for LLM providers that support runtime model listing.
 * Providers that implement this surface their available (non-embedding) models to the UI.
 *
 * To add this to a new provider, implement `listModels()` on the provider class.
 * The `isModelListingProvider` type-guard is used at runtime to check for support.
 */
export interface ModelListingProvider {
  listModels(): Promise<ModelInfo[]>;
}

/**
 * Runtime type-guard: returns true when `p` implements `ModelListingProvider`.
 * Use this anywhere you want to conditionally call `listModels()`.
 */
export function isModelListingProvider(p: unknown): p is ModelListingProvider {
  return (
    typeof p === "object" &&
    p !== null &&
    "listModels" in p &&
    typeof (p as Record<string, unknown>).listModels === "function"
  );
}
