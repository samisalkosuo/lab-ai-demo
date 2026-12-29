/**
 * POST /api/explore/chat
 *
 * Streaming chat with ONE explore document. Modelled on /api/chat/rag:
 *   1. (optional) rewrite a follow-up question into a standalone query,
 *   2. vector search restricted to this document (backend /explore/documents/{id}/search),
 *   3. grounded prompt from the retrieved chunks (ui/lib/rag/prompts.ts),
 *   4. streaming LLM answer.
 *
 * Request body: ExploreChatRequest (see ui/lib/explore/types.ts). The owner is the
 * logged-in user, never taken from the body.
 *
 * Response: Content-Type application/x-ndjson, one ExploreStreamEvent per line.
 * Events in order: step(rewriting)? → step(searching) → sources → step(generating)
 *                  → token… → done | error
 * `step` events carry only the step code; the UI translates it.
 */

import { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import {
  getLLMConfig,
  LLM_PROVIDER,
  LLM_RAG_TOP_K_DEFAULT,
  LLM_RAG_TOP_K_MAX,
  LLM_RAG_ANSWER_MAX_TOKENS,
} from "@/lib/config";
import { searchExploreChunks, getExploreDocument } from "@/lib/ingestion/client";
import type { RagSource } from "@/lib/rag/types";
import { buildRewriteMessages, buildGroundedMessages } from "@/lib/rag/prompts";
import {
  encodeExploreEvent,
  type ExploreChatRequest,
  type ExploreSource,
  type ExploreStreamEvent,
} from "@/lib/explore/types";
import {
  exploreErrorMessage,
  getSessionOwner,
  type ErrorsT,
} from "@/lib/explore/route-helpers";

function jsonError(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function validateRequest(body: unknown, t: ErrorsT): ExploreChatRequest | { error: string } {
  if (!body || typeof body !== "object") return { error: t("bodyNotObject") };
  const b = body as Record<string, unknown>;

  if (typeof b.documentId !== "string" || !b.documentId.trim()) {
    return { error: t("exploreDocumentIdRequired") };
  }

  if (!Array.isArray(b.messages) || b.messages.length === 0) {
    return { error: t("messagesNonEmpty") };
  }
  for (const m of b.messages as unknown[]) {
    const msg = m as Record<string, unknown> | null;
    if (
      !msg ||
      typeof msg !== "object" ||
      !["system", "user", "assistant"].includes(msg.role as string) ||
      typeof msg.content !== "string"
    ) {
      return { error: t("messageShape") };
    }
  }
  const last = (b.messages as Array<{ role: string }>)[b.messages.length - 1];
  if (last.role !== "user") return { error: t("exploreLastMessageUser") };

  let top_k = LLM_RAG_TOP_K_DEFAULT;
  if (b.top_k !== undefined) {
    const parsed = Number(b.top_k);
    if (!Number.isInteger(parsed)) return { error: t("topKInteger") };
    top_k = Math.max(1, Math.min(LLM_RAG_TOP_K_MAX, parsed));
  }

  return {
    documentId: b.documentId.trim(),
    messages: b.messages as ExploreChatRequest["messages"],
    top_k,
    model: typeof b.model === "string" && b.model ? b.model : undefined,
  };
}

export async function POST(req: NextRequest) {
  const t = await getTranslations("errors");

  const owner = await getSessionOwner();
  if (!owner) return jsonError(t("unauthorized"), 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(t("invalidJson"), 400);
  }

  const validated = validateRequest(body, t);
  if ("error" in validated) return jsonError(validated.error, 400);

  const { documentId, messages, top_k = LLM_RAG_TOP_K_DEFAULT, model: modelOverride } = validated;

  // Fail with a proper HTTP status (404/403/…) before streaming when the
  // document is missing or belongs to someone else.
  let filename: string;
  try {
    filename = (await getExploreDocument(documentId, owner)).filename;
  } catch (err) {
    const { message, status } = exploreErrorMessage(t, err);
    return jsonError(message, status);
  }

  const llmConfig = getLLMConfig();
  const providerName = LLM_PROVIDER;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: ExploreStreamEvent) => {
        controller.enqueue(encoder.encode(encodeExploreEvent(event)));
      };
      try {
        const provider = modelOverride ? getLLMProviderForModel(modelOverride) : getLLMProvider();

        // ── 1. Follow-up query rewriting ──────────────────────────────────────
        const userMessages = messages.filter((m) => m.role === "user");
        const lastUserMessage = userMessages[userMessages.length - 1];
        let searchQuery = lastUserMessage.content;

        if (userMessages.length > 1) {
          emit({ event: "step", step: "rewriting" });
          try {
            const rewriteResponse = await provider.chat(
              buildRewriteMessages(messages.slice(0, -1), lastUserMessage.content),
              { temperature: 0, maxTokens: 128 }
            );
            const rewritten = rewriteResponse.content.trim();
            if (rewritten.length > 0) searchQuery = rewritten;
          } catch {
            // Fall back to the raw question — non-fatal
          }
        }

        // ── 2. Vector search restricted to this document ──────────────────────
        emit({ event: "step", step: "searching" });
        let sources: ExploreSource[];
        try {
          const results = await searchExploreChunks(documentId, owner, searchQuery, top_k);
          sources = results.map((r) => ({
            chunk_id: r.chunk_id,
            document_id: r.document_id,
            chunk_index: r.chunk_index,
            title: filename,
            score: r.score,
            snippet: r.content,
            headings: r.headings ?? [],
            pages: r.pages ?? [],
          }));
        } catch (err) {
          const { message, status } = exploreErrorMessage(t, err);
          emit({ event: "error", message: t("searchFailed", { error: message }), status });
          return;
        }
        emit({ event: "sources", sources });

        // ── 3. Grounded prompt (reuses the RAG prompt builder) ────────────────
        const ragSources: RagSource[] = sources.map((s) => ({
          chunk_id: s.chunk_id,
          document_id: s.document_id,
          title: s.title,
          score: s.score,
          snippet: s.snippet,
          typed_metadata: {},
          category: "explore",
          slug: "",
          ...(s.pages.length > 0 ? { pages: s.pages } : {}),
        }));
        const groundedMessages = buildGroundedMessages(
          ragSources,
          messages.slice(0, -1),
          lastUserMessage.content
        );

        // ── 4. Streaming answer ───────────────────────────────────────────────
        emit({ event: "step", step: "generating" });
        try {
          for await (const chunk of provider.chatStream(groundedMessages, {
            temperature: 0.3,
            maxTokens: LLM_RAG_ANSWER_MAX_TOKENS,
          })) {
            emit({ event: "token", token: chunk });
          }
        } catch (err) {
          emit({ event: "error", message: t("llmFailed", { error: String(err) }), status: 502 });
          return;
        }

        let modelName: string = providerName;
        if (modelOverride) modelName = modelOverride;
        else if (providerName === "watsonx") modelName = llmConfig.watsonxModelId || providerName;
        else if (providerName === "ollama") modelName = llmConfig.ollamaModel || providerName;
        else if (providerName === "openai") modelName = llmConfig.openAiModel || providerName;

        emit({ event: "done", model: modelName, provider: providerName, documentId });
      } catch (err) {
        emit({ event: "error", message: t("unexpected", { error: String(err) }) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson",
      "Transfer-Encoding": "chunked",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
