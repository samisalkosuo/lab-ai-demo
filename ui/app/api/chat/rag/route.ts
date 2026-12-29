/**
 * POST /api/chat/rag
 *
 * Streaming RAG chat endpoint.  Performs:
 *   1. (optional) Query rewrite when conversation history is present.
 *   2. Semantic search against the ingestion API.
 *   3. Context assembly + grounded system prompt.
 *   4. Streaming LLM answer via chatStream.
 *
 * Response: Content-Type application/x-ndjson
 * Each line is a JSON object (RagStreamEvent).
 * Events in order: step → step → sources → step → token… → done | error
 *
 * Request body: RagChatRequest (see ui/lib/rag/types.ts)
 */

import { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import {
  getLLMConfig,
  LLM_PROVIDER,
  LLM_RAG_TOP_K_DEFAULT,
  LLM_RAG_TOP_K_MAX,
  LLM_RAG_ANALYZE_MAX_DOCS,
  LLM_RAG_ANSWER_MAX_TOKENS,
  LLM_RAG_ANALYZE_MAX_TOKENS,
} from "@/lib/config";
import { semanticSearch } from "@/lib/ingestion/client";
import { categoryToSlug } from "@/lib/knowledge-bases/types";
import {
  isSingleDocumentScope,
  type AnalyzeOptions,
  type RagChatRequest,
  type RagScope,
  type RagSource,
  type RagStreamEvent,
  encodeEvent,
} from "@/lib/rag/types";
import {
  buildRewriteMessages,
  buildGroundedMessages,
  buildAnalyzeMessages,
  estimateTokens,
} from "@/lib/rag/prompts";

// ─── Config ────────────────────────────────────────────────────────────────────

const MIN_TOP_K = 1;
const MAX_ANALYZE_MAX_DOCS = 100; // = ingestion semantic search cap
const DEFAULT_FULL_TEXT_LIMIT = 40;

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Translator for the `errors` namespace, resolved from the NEXT_LOCALE cookie. */
type ErrorsT = Awaited<ReturnType<typeof getTranslations<"errors">>>;


/**
 * Create a ReadableStream that writes NDJSON events.
 * The controller callback receives a typed `emit` helper and must return a
 * resolved/rejected promise.  `t` is resolved by the caller before the stream
 * starts (the request context is not reliable inside the stream).
 */
function makeNdjsonStream(
  t: ErrorsT,
  handler: (emit: (event: RagStreamEvent) => void) => Promise<void>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: RagStreamEvent) => {
        controller.enqueue(encoder.encode(encodeEvent(event)));
      };
      try {
        await handler(emit);
      } catch (err) {
        emit({ event: "error", message: t("unexpected", { error: String(err) }) });
      } finally {
        controller.close();
      }
    },
  });
}

// ─── Request validation ───────────────────────────────────────────────────────

function validateRequest(
  body: unknown,
  t: ErrorsT
): RagChatRequest | { error: string; status: number } {
  if (!body || typeof body !== "object") {
    return { error: t("bodyNotObject"), status: 400 };
  }
  const b = body as Record<string, unknown>;

  // messages
  if (!Array.isArray(b.messages) || b.messages.length === 0) {
    return { error: t("messagesNonEmpty"), status: 400 };
  }
  for (const m of b.messages as unknown[]) {
    if (
      !m ||
      typeof m !== "object" ||
      !["system", "user", "assistant"].includes((m as Record<string, unknown>).role as string) ||
      typeof (m as Record<string, unknown>).content !== "string"
    ) {
      return {
        error: t("messageShape"),
        status: 400,
      };
    }
  }

  // scope
  if (!b.scope || typeof b.scope !== "object") {
    return { error: t("scopeRequired"), status: 400 };
  }
  const scope = b.scope as Record<string, unknown>;
  if (!("documentId" in scope) && !("category" in scope)) {
    return {
      error: t("scopeKind"),
      status: 400,
    };
  }
  if ("documentId" in scope && typeof scope.documentId !== "string") {
    return { error: t("scopeDocumentIdString"), status: 400 };
  }
  if ("category" in scope && typeof scope.category !== "string") {
    return { error: t("scopeCategoryString"), status: 400 };
  }
  if (
    "filters" in scope &&
    scope.filters !== undefined &&
    (typeof scope.filters !== "object" || Array.isArray(scope.filters))
  ) {
    return { error: t("scopeFiltersObject"), status: 400 };
  }

  // top_k
  let top_k = LLM_RAG_TOP_K_DEFAULT;
  if (b.top_k !== undefined) {
    const parsed = Number(b.top_k);
    if (!Number.isInteger(parsed)) {
      return { error: t("topKInteger"), status: 400 };
    }
    top_k = Math.max(MIN_TOP_K, Math.min(LLM_RAG_TOP_K_MAX, parsed));
  }

  // analyze (optional)
  let analyze: AnalyzeOptions | undefined;
  if (b.analyze !== undefined && b.analyze !== null) {
    if (typeof b.analyze !== "object" || Array.isArray(b.analyze)) {
      return { error: t("analyzeObject"), status: 400 };
    }
    const a = b.analyze as Record<string, unknown>;
    if (!["off", "on", "auto"].includes(a.mode as string)) {
      return { error: t("analyzeMode"), status: 400 };
    }
    if (a.detail !== undefined && !["summary", "full", "auto"].includes(a.detail as string)) {
      return { error: t("analyzeDetail"), status: 400 };
    }
    for (const key of ["max_docs", "full_text_limit", "scope_count"] as const) {
      if (a[key] !== undefined && !Number.isInteger(Number(a[key]))) {
        return { error: t("analyzeInteger", { field: key }), status: 400 };
      }
    }
    analyze = {
      mode: a.mode as AnalyzeOptions["mode"],
      detail: (a.detail as AnalyzeOptions["detail"]) ?? "auto",
      max_docs: Math.max(
        1,
        Math.min(MAX_ANALYZE_MAX_DOCS, a.max_docs === undefined ? LLM_RAG_ANALYZE_MAX_DOCS : Number(a.max_docs))
      ),
      full_text_limit: Math.max(
        0,
        a.full_text_limit === undefined ? DEFAULT_FULL_TEXT_LIMIT : Number(a.full_text_limit)
      ),
      scope_count: a.scope_count === undefined ? undefined : Math.max(0, Number(a.scope_count)),
    };
  }

  return {
    messages: b.messages as RagChatRequest["messages"],
    scope: b.scope as RagScope,
    top_k,
    analyze,
    model: typeof b.model === "string" ? b.model : undefined,
  };
}

/**
 * Decide whether this question runs in analyze (overview) mode.
 *  - single document scope: never
 *  - off:  never
 *  - on:   always
 *  - auto: only when the whole scope is known to fit in max_docs (complete coverage)
 */
function shouldAnalyze(scope: RagScope, analyze: AnalyzeOptions | undefined): boolean {
  if (!analyze || isSingleDocumentScope(scope)) return false;
  if (analyze.mode === "on") return true;
  if (analyze.mode === "auto") {
    return (
      analyze.scope_count !== undefined &&
      analyze.scope_count > 0 &&
      analyze.scope_count <= (analyze.max_docs ?? LLM_RAG_ANALYZE_MAX_DOCS)
    );
  }
  return false;
}

// ─── Route handler ─────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // Resolve the translator once (locale from the NEXT_LOCALE cookie) before
  // anything else; it is reused by validation and by the NDJSON stream below.
  const t = await getTranslations("errors");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ error: t("invalidJson") }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const validated = validateRequest(body, t);
  if ("error" in validated) {
    return new Response(
      JSON.stringify({ error: validated.error }),
      { status: validated.status, headers: { "Content-Type": "application/json" } }
    );
  }

  const { messages, scope, top_k = LLM_RAG_TOP_K_DEFAULT, analyze, model: modelOverride } = validated;
  const analyzing = shouldAnalyze(scope, analyze);
  const maxDocs = analyze?.max_docs ?? LLM_RAG_ANALYZE_MAX_DOCS;

  // Determine provider name and resolved model for the done event
  const llmConfig = getLLMConfig();
  const providerName = LLM_PROVIDER;

  const stream = makeNdjsonStream(t, async (emit) => {
    const provider = modelOverride ? getLLMProviderForModel(modelOverride) : getLLMProvider();

    // ── 1. Follow-up query rewriting ─────────────────────────────────────────
    // Skip rewrite on the very first question (only one user message in history).
    const userMessages = messages.filter((m) => m.role === "user");
    const lastUserMessage = userMessages[userMessages.length - 1];
    let searchQuery = lastUserMessage.content;

    if (userMessages.length > 1) {
      emit({ event: "step", step: "rewriting", detail: "Rewriting follow-up question…" });
      try {
        const historyBeforeLast = messages.slice(0, -1);
        const rewriteMessages = buildRewriteMessages(historyBeforeLast, lastUserMessage.content);
        const rewriteResponse = await provider.chat(rewriteMessages, {
          temperature: 0,
          maxTokens: 128,
        });
        const rewritten = rewriteResponse.content.trim();
        if (rewritten.length > 0) {
          searchQuery = rewritten;
        }
      } catch {
        // Fall back to raw question — non-fatal
      }
    }

    // ── 2. Semantic search ────────────────────────────────────────────────────
    emit({
      event: "step",
      step: "searching",
      detail: isSingleDocumentScope(scope)
        ? "Searching within this document…"
        : "Searching across documents…",
    });

    let rawResults;
    try {
      const searchTopK = analyzing ? maxDocs : top_k;
      const searchReq = isSingleDocumentScope(scope)
        ? {
            query: searchQuery,
            top_k: searchTopK,
            document_id: scope.documentId,
            // Pass category only if present so the server can enrich with title/metadata
            ...(scope.category ? { category: scope.category } : {}),
          }
        : {
            query: searchQuery,
            top_k: searchTopK,
            category: scope.category,
            ...(scope.filters && Object.keys(scope.filters).length > 0
              ? { filters: scope.filters }
              : {}),
            ...(scope.text ? { text: scope.text } : {}),
          };
      rawResults = await semanticSearch(searchReq);
    } catch (err) {
      emit({
        event: "error",
        message: t("searchFailed", { error: String(err) }),
        status: 502,
      });
      return;
    }

    // Map search results to RagSource objects.  In analyze mode keep one entry
    // per document (best-matching chunk first) so counts are per document.
    const seenDocs = new Set<string>();
    const uniqueResults = analyzing
      ? rawResults.filter((item) => {
          if (seenDocs.has(item.document_id)) return false;
          seenDocs.add(item.document_id);
          return true;
        })
      : rawResults;
    const sources: RagSource[] = uniqueResults.map((item) => {
      const storedCategory =
        (item.metadata?.category as string | undefined) ??
        (!isSingleDocumentScope(scope) ? scope.category : "");
      const slug = categoryToSlug(storedCategory);
      const rawPages = item.metadata?.pages;
      const pages = Array.isArray(rawPages)
        ? rawPages.filter((p): p is number => typeof p === "number")
        : [];
      return {
        chunk_id: item.chunk_id ?? item.id,
        document_id: item.document_id,
        title: item.title ?? (item.metadata?.filename as string) ?? item.document_id,
        score: item.score,
        snippet: item.content,
        typed_metadata: item.typed_metadata ?? (item.metadata as Record<string, unknown>) ?? {},
        category: storedCategory,
        slug,
        ...(pages.length > 0 ? { pages } : {}),
      };
    });

    // ── 3. Prompt assembly ────────────────────────────────────────────────────
    let groundedMessages;
    let emittedSources = sources;
    if (analyzing) {
      const prompt = buildAnalyzeMessages(
        sources,
        messages.slice(0, -1),
        lastUserMessage.content,
        {
          total: analyze?.scope_count ?? null,
          detail: analyze?.detail ?? "auto",
          fullTextLimit: analyze?.full_text_limit ?? DEFAULT_FULL_TEXT_LIMIT,
        }
      );
      groundedMessages = prompt.messages;
      emittedSources = prompt.includedSources;
      const total = analyze?.scope_count ?? null;
      emit({
        event: "step",
        step: "reading",
        detail: `Reading ${emittedSources.length} documents (${
          prompt.detail === "full" ? "full text" : "summaries"
        })…`,
      });
      emit({
        event: "sources",
        sources: emittedSources,
        analysis: {
          read: emittedSources.length,
          total,
          sampled: total === null || emittedSources.length < total,
          detail: prompt.detail,
          approx_tokens: estimateTokens(prompt.contextChars),
        },
      });
    } else {
      emit({ event: "sources", sources });
      groundedMessages = buildGroundedMessages(
        sources,
        messages.slice(0, -1), // history before last user message
        lastUserMessage.content // raw original question (not rewritten)
      );
    }

    // ── 4. Grounded answer generation ─────────────────────────────────────────
    emit({ event: "step", step: "generating", detail: "Generating answer…" });

    let modelName: string = providerName;
    try {
      for await (const chunk of provider.chatStream(groundedMessages, {
        temperature: 0.3,
        maxTokens: analyzing ? LLM_RAG_ANALYZE_MAX_TOKENS : LLM_RAG_ANSWER_MAX_TOKENS,
      })) {
        emit({ event: "token", token: chunk });
      }
      // Use per-request model override if supplied, else fall back to config.
      if (modelOverride) {
        modelName = modelOverride;
      } else if (providerName === "watsonx") {
        modelName = llmConfig.watsonxModelId || providerName;
      } else if (providerName === "ollama") {
        modelName = llmConfig.ollamaModel || providerName;
      } else if (providerName === "openai") {
        modelName = llmConfig.openAiModel || providerName;
      }
    } catch (err) {
      emit({
        event: "error",
        message: t("llmFailed", { error: String(err) }),
        status: 502,
      });
      return;
    }

    emit({ event: "done", model: modelName, provider: providerName, scope });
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
