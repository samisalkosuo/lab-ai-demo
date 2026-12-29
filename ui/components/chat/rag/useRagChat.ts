"use client";

/**
 * useRagChat — owns the conversation state of a RAG chat.
 *
 * The hook is deliberately separate from the <RagChat> view so that a parent
 * (e.g. the document list page) can call it once and pass the returned
 * controller to <RagChat chat={…}>. Closing/unmounting the view then does NOT
 * lose the conversation, because the state lives in the parent.
 *
 * Streaming protocol: POST /api/chat/rag returns NDJSON (one RagStreamEvent per
 * line): step → sources → token… → done | error. See ui/lib/rag/types.ts.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { usePersistentState } from "@/lib/usePersistentState";
import { useModelSelector } from "@/lib/context/ModelContext";
import type {
  AnalyzeDetail,
  AnalyzeMode,
  RagAnalysisInfo,
  RagChatRequest,
  RagScope,
  RagSource,
  RagStreamEvent,
} from "@/lib/rag/types";
import type {
  ExploreChatRequest,
  ExploreSource,
  ExploreStreamEvent,
} from "@/lib/explore/types";

export const DEFAULT_TOP_K = 10;
export const MIN_TOP_K = 1;
export const MAX_TOP_K = 20;

export const DEFAULT_ANALYZE_MAX_DOCS = 50;
export const MIN_ANALYZE_MAX_DOCS = 1;
export const MAX_ANALYZE_MAX_DOCS = 100;
export const DEFAULT_FULL_TEXT_LIMIT = 40;

/** User-adjustable "Analyze scope" settings (all-documents chat). */
export interface AnalyzeSettings {
  mode: AnalyzeMode;
  maxDocs: number;
  detail: AnalyzeDetail;
  fullTextLimit: number;
}

export const DEFAULT_ANALYZE_SETTINGS: AnalyzeSettings = {
  mode: "off",
  maxDocs: DEFAULT_ANALYZE_MAX_DOCS,
  detail: "auto",
  fullTextLimit: DEFAULT_FULL_TEXT_LIMIT,
};

export type RagStepName = "rewriting" | "searching" | "reading" | "generating";

export type RagMessageStatus = "streaming" | "done" | "error" | "stopped";

export interface RagChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  /** Assistant only: retrieved sources (undefined until the sources event arrives). */
  sources?: RagSource[];
  /** Assistant only: coverage info when the answer was produced in analyze mode. */
  analysis?: RagAnalysisInfo;
  /** Assistant only: pipeline steps seen so far (last = current). */
  steps?: Array<{ step: RagStepName; detail?: string }>;
  /** Assistant only. */
  status?: RagMessageStatus;
  /** Assistant only: error text when status === "error". */
  error?: string;
  /** Assistant only: human-readable scope used for this answer. */
  scopeLabel?: string;
  /** Assistant only: model/provider from the done event. */
  model?: string;
  provider?: string;
}

export interface RagModelInfo {
  provider: string;
  model: string;
}

export interface RagChatController {
  messages: RagChatMessage[];
  isStreaming: boolean;
  topK: number;
  setTopK: (k: number) => void;
  analyzeSettings: AnalyzeSettings;
  setAnalyzeSettings: (patch: Partial<AnalyzeSettings>) => void;
  /** Provider/model: from the `done` event of the last completed request. */
  modelInfo: RagModelInfo | null | "error";
  /** Unsent text in the input box (persisted together with the conversation). */
  draft: string;
  setDraft: (text: string) => void;
  /**
   * Ask a question. `scope` is read at call time, so it can change between questions.
   * `scopeCount` = documents in the current scope (all-docs chat), used by "Auto" analyze.
   */
  send: (
    question: string,
    scope: RagScope,
    scopeLabel: string,
    scopeCount?: number
  ) => Promise<void>;
  /** Abort the running request (keeps the partial answer). */
  stop: () => void;
  /** Abort and drop the whole conversation. */
  clear: () => void;
}

function clampTopK(k: number): number {
  if (!Number.isFinite(k)) return DEFAULT_TOP_K;
  return Math.max(MIN_TOP_K, Math.min(MAX_TOP_K, Math.round(k)));
}

function clampInt(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v)));
}

/** Validate messages restored from sessionStorage. A stored "streaming" answer was cut off by navigation → "stopped". */
function parseMessages(raw: unknown): RagChatMessage[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const valid = raw.filter(
    (m): m is RagChatMessage =>
      !!m &&
      typeof m === "object" &&
      typeof m.id === "number" &&
      (m.role === "user" || m.role === "assistant") &&
      typeof m.content === "string"
  );
  return valid.map((m) => (m.status === "streaming" ? { ...m, status: "stopped" as const } : m));
}

function parseTopK(raw: unknown): number | undefined {
  return typeof raw === "number" ? clampTopK(raw) : undefined;
}

function parseAnalyzeSettings(raw: unknown): AnalyzeSettings | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<AnalyzeSettings>;
  const modes: AnalyzeMode[] = ["off", "on", "auto"];
  const details: AnalyzeDetail[] = ["summary", "full", "auto"];
  if (!modes.includes(r.mode as AnalyzeMode) || !details.includes(r.detail as AnalyzeDetail)) {
    return undefined;
  }
  return {
    mode: r.mode as AnalyzeMode,
    detail: r.detail as AnalyzeDetail,
    maxDocs: clampInt(Number(r.maxDocs), MIN_ANALYZE_MAX_DOCS, MAX_ANALYZE_MAX_DOCS, DEFAULT_ANALYZE_MAX_DOCS),
    fullTextLimit: clampInt(Number(r.fullTextLimit), 0, MAX_ANALYZE_MAX_DOCS, DEFAULT_FULL_TEXT_LIMIT),
  };
}

function parseString(raw: unknown): string | undefined {
  return typeof raw === "string" ? raw : undefined;
}

/**
 * Explore chat: a failed answer's error text comes from the server already translated,
 * so it is not written to sessionStorage. After a restore the view shows a translated generic message.
 */
function withoutErrorText(msgs: RagChatMessage[]): RagChatMessage[] {
  return msgs.map((m) => (m.status === "error" ? { ...m, error: undefined } : m));
}

/** Where the conversation is sent: the knowledge-base RAG route or the Explore Document route. */
export type RagChatEndpoint = "rag" | "explore";

/** Explore sources carry no knowledge-base metadata; fill the RagSource fields the shared views expect. */
function toRagSource(s: RagSource | ExploreSource): RagSource {
  if ("typed_metadata" in s) return s;
  return {
    chunk_id: s.chunk_id,
    document_id: s.document_id,
    title: s.title,
    score: s.score,
    snippet: s.snippet,
    typed_metadata: {},
    category: "",
    slug: "",
    pages: s.pages,
    headings: s.headings,
    chunk_index: s.chunk_index,
  };
}

/**
 * @param persistKey When given (and a user is logged in), the conversation, settings
 *   and unsent draft are kept in per-tab sessionStorage under this key so they
 *   survive navigating to another page and back. Omit for a non-persistent chat.
 * @param endpoint `"explore"` talks to POST /api/explore/chat (the scope passed to `send`
 *   must then be `{ documentId }`); the default `"rag"` talks to POST /api/chat/rag.
 */
export function useRagChat(persistKey?: string, endpoint: RagChatEndpoint = "rag"): RagChatController {
  const t = useTranslations("rag");
  const [messages, setMessages] = usePersistentState<RagChatMessage[]>(
    persistKey ? `${persistKey}:messages` : null,
    [],
    parseMessages,
    endpoint === "explore" ? withoutErrorText : undefined
  );
  const [draft, setDraft] = usePersistentState<string>(
    persistKey ? `${persistKey}:draft` : null,
    "",
    parseString
  );
  const [isStreaming, setIsStreaming] = useState(false);
  const [topK, setTopKState] = usePersistentState<number>(
    persistKey ? `${persistKey}:topK` : null,
    DEFAULT_TOP_K,
    parseTopK
  );
  const [analyzeSettings, setAnalyzeState] = usePersistentState<AnalyzeSettings>(
    persistKey ? `${persistKey}:analyze` : null,
    DEFAULT_ANALYZE_SETTINGS,
    parseAnalyzeSettings
  );
  const [modelInfo, setModelInfo] = useState<RagModelInfo | null | "error">(null);
  const abortRef = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const { selectedModel } = useModelSelector();

  // Abort an in-flight request when the owner of the hook unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  const setTopK = useCallback((k: number) => setTopKState(clampTopK(k)), [setTopKState]);

  const setAnalyzeSettings = useCallback((patch: Partial<AnalyzeSettings>) => {
    setAnalyzeState((prev) => {
      const next = { ...prev, ...patch };
      return {
        ...next,
        maxDocs: clampInt(next.maxDocs, MIN_ANALYZE_MAX_DOCS, MAX_ANALYZE_MAX_DOCS, DEFAULT_ANALYZE_MAX_DOCS),
        fullTextLimit: clampInt(next.fullTextLimit, 0, MAX_ANALYZE_MAX_DOCS, DEFAULT_FULL_TEXT_LIMIT),
      };
    });
  }, [setAnalyzeState]);

  const send = useCallback(
    async (question: string, scope: RagScope, scopeLabel: string, scopeCount?: number) => {
      const trimmed = question.trim();
      if (!trimmed || isStreaming) return;

      // History for the server: finished turns only; drop failed/empty answers.
      const history = messages
        .filter((m) => m.role === "user" || (m.content.trim() && m.status !== "error"))
        .map((m) => ({ role: m.role, content: m.content }));
      const messagesForRequest = [...history, { role: "user" as const, content: trimmed }];
      const request: RagChatRequest | ExploreChatRequest =
        endpoint === "explore" && "documentId" in scope
          ? {
              documentId: scope.documentId,
              messages: messagesForRequest,
              top_k: topK,
              ...(selectedModel ? { model: selectedModel } : {}),
            }
          : {
              messages: messagesForRequest,
              scope,
              top_k: topK,
              ...(selectedModel ? { model: selectedModel } : {}),
              ...(analyzeSettings.mode !== "off" && !("documentId" in scope)
                ? {
                    analyze: {
                      mode: analyzeSettings.mode,
                      max_docs: analyzeSettings.maxDocs,
                      detail: analyzeSettings.detail,
                      full_text_limit: analyzeSettings.fullTextLimit,
                      ...(scopeCount !== undefined ? { scope_count: scopeCount } : {}),
                    },
                  }
                : {}),
            };

      // Restored messages keep their ids; never reuse one.
      nextId.current = Math.max(nextId.current, ...messages.map((m) => m.id + 1));
      const assistantId = nextId.current++;
      const userId = nextId.current++;
      setMessages((prev) => [
        ...prev,
        { id: userId, role: "user", content: trimmed },
        {
          id: assistantId,
          role: "assistant",
          content: "",
          status: "streaming",
          steps: [],
          scopeLabel,
        },
      ]);
      setIsStreaming(true);

      const patch = (fn: (m: RagChatMessage) => RagChatMessage) =>
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? fn(m) : m)));

      const controller = new AbortController();
      abortRef.current = controller;
      let finished = false; // received done or error

      const handleEvent = (evt: RagStreamEvent | ExploreStreamEvent) => {
        switch (evt.event) {
          case "step":
            patch((m) => ({
              ...m,
              steps: [...(m.steps ?? []), { step: evt.step, detail: evt.detail }],
            }));
            break;
          case "sources":
            patch((m) => ({
              ...m,
              sources: evt.sources.map(toRagSource),
              analysis: "analysis" in evt ? evt.analysis : undefined,
            }));
            break;
          case "token":
            patch((m) => ({ ...m, content: m.content + evt.token }));
            break;
          case "done":
            finished = true;
            setModelInfo({ provider: evt.provider, model: evt.model });
            patch((m) => ({
              ...m,
              status: "done",
              model: evt.model,
              provider: evt.provider,
            }));
            break;
          case "error":
            finished = true;
            patch((m) => ({ ...m, status: "error", error: evt.message }));
            break;
        }
      };

      try {
        const res = await fetch(endpoint === "explore" ? "/api/explore/chat" : "/api/chat/rag", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          let msg = t("requestFailed", { status: res.status });
          try {
            const data = await res.json();
            if (data?.error) msg = String(data.error);
          } catch {
            /* keep generic message */
          }
          throw new Error(msg);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? ""; // keep the incomplete trailing line
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              handleEvent(JSON.parse(line) as RagStreamEvent | ExploreStreamEvent);
            } catch {
              /* ignore a malformed line */
            }
          }
        }
        if (buf.trim()) {
          try {
            handleEvent(JSON.parse(buf) as RagStreamEvent | ExploreStreamEvent);
          } catch {
            /* ignore */
          }
        }

        if (!finished) {
          patch((m) =>
            m.content
              ? { ...m, status: "done" }
              : { ...m, status: "error", error: t("responseEndedUnexpectedly") }
          );
        }
      } catch (err) {
        if (controller.signal.aborted) {
          patch((m) => ({ ...m, status: "stopped" }));
        } else {
          patch((m) => ({
            ...m,
            status: "error",
            error: err instanceof Error ? err.message : String(err),
          }));
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setIsStreaming(false);
      }
    },
    [messages, isStreaming, topK, analyzeSettings, selectedModel, setMessages, t, endpoint]
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const clear = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
  }, [setMessages]);

  return {
    messages,
    isStreaming,
    topK,
    setTopK,
    analyzeSettings,
    setAnalyzeSettings,
    modelInfo,
    draft,
    setDraft,
    send,
    stop,
    clear,
  };
}
