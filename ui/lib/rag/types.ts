/**
 * Shared types for the RAG chat pipeline.
 * Used by:
 *   - ui/app/api/chat/rag/route.ts  (writes events)
 *   - UI components (sub-tasks 4–6)  (reads events)
 */

import type { TypedMetadata } from "@/lib/documents/types";

// ─── Request ───────────────────────────────────────────────────────────────────

/**
 * Scope targeting a single document by its UUID.
 * category is optional — supply it when known for richer filter display.
 */
export interface SingleDocumentScope {
  documentId: string;
  category?: string;
}

/**
 * Scope across all documents of a given type, narrowed by metadata filters.
 * category is the stored Db2 value (e.g. "building_inspection").
 * filters: arbitrary key→value map matching the server whitelist.
 * text: optional full-text scope filter (title / summary / filename contains).
 */
export interface AllDocsScope {
  category: string;
  filters?: Record<string, string>;
  text?: string;
}

export type RagScope = SingleDocumentScope | AllDocsScope;

/** Narrow type guard: scope targets a single document. */
export function isSingleDocumentScope(s: RagScope): s is SingleDocumentScope {
  return "documentId" in s;
}

/**
 * "Analyze scope" overview mode (all-documents chat only).
 *  - off:  normal focused chat (top_k most relevant documents).
 *  - on:   always read up to max_docs documents (labelled as a sample if the scope is larger).
 *  - auto: analyze only when the whole scope fits in max_docs, else focused chat.
 */
export type AnalyzeMode = "off" | "on" | "auto";
export type AnalyzeDetail = "summary" | "full" | "auto";

export interface AnalyzeOptions {
  mode: AnalyzeMode;
  /** Max documents to read.  Default 50, clamped 1-100. */
  max_docs?: number;
  /** summary | full | auto (auto = full text up to full_text_limit documents). */
  detail?: AnalyzeDetail;
  /** Auto detail: send full text when at most this many documents are sent.  Default 40. */
  full_text_limit?: number;
  /** Number of documents in the current scope, if the client knows it (needed by "auto"). */
  scope_count?: number;
}

export interface RagChatRequest {
  /** Conversation history.  Last message is the new user question. */
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  scope: RagScope;
  /** Number of chunks to retrieve.  Default 15, clamped 1-15. */
  top_k?: number;
  /** Overview mode; ignored for single-document scope. */
  analyze?: AnalyzeOptions;
  /** Per-request model override (from client cookie).  Uses OLLAMA_DEFAULT_MODEL if absent. */
  model?: string;
}

/** Coverage information for an answer produced in analyze mode. */
export interface RagAnalysisInfo {
  /** Documents actually placed in the prompt. */
  read: number;
  /** Documents in scope, when known. */
  total: number | null;
  /** True when read < total or the total is unknown (answer is based on a sample). */
  sampled: boolean;
  /** What was sent per document. */
  detail: "summary" | "full";
  /** Rough prompt size estimate (about 4 characters per token). */
  approx_tokens: number;
}

// ─── Source (retrieved chunk, enriched for citation) ─────────────────────────

export interface RagSource {
  /** Chunk primary key */
  chunk_id: string;
  document_id: string;
  /** Human-readable title from the typed table (e.g. "Industrial - Kruunupyy - 2024-12-23") */
  title: string;
  /** Cosine distance score from Db2 (lower is more similar) */
  score: number;
  /** Verbatim chunk content (possibly truncated for display) */
  snippet: string;
  /** Full typed metadata object from the DOC_* table */
  typed_metadata: TypedMetadata;
  /** Stored category string (e.g. "building_inspection") */
  category: string;
  /** URL slug for the document type (e.g. "building-inspection") */
  slug: string;
  /** Page numbers (1-based) the chunk was extracted from, when known (PDF documents) */
  pages?: number[];
  /** Heading path of the chunk, when known (Explore Document chat). */
  headings?: string[];
  /** Position of the chunk in its document, when known (Explore Document chat). */
  chunk_index?: number;
}

/** Deep link to the source document; `?chunk=` makes the document view jump to the chunk. */
export function sourceHref(s: Pick<RagSource, "slug" | "document_id" | "chunk_id">): string {
  const base = `/knowledge-bases/${s.slug}/${s.document_id}`;
  return s.chunk_id ? `${base}?chunk=${encodeURIComponent(s.chunk_id)}` : base;
}

// ─── Stream events ─────────────────────────────────────────────────────────────

/** Emitted to communicate progress during the pipeline. */
export interface StepEvent {
  event: "step";
  step: "rewriting" | "searching" | "reading" | "generating";
  detail?: string;
}

/** Emitted once, after search, with all retrieved sources. */
export interface SourcesEvent {
  event: "sources";
  sources: RagSource[];
  /** Present only when the answer is produced in analyze mode. */
  analysis?: RagAnalysisInfo;
}

/** Emitted repeatedly as the model streams its answer. */
export interface TokenEvent {
  event: "token";
  token: string;
}

/** Emitted once at the end of a successful generation. */
export interface DoneEvent {
  event: "done";
  model: string;
  provider: string;
  scope: RagScope;
}

/** Emitted when an unrecoverable error occurs. */
export interface ErrorEvent {
  event: "error";
  message: string;
  /** Optional HTTP status hint for the UI to display. */
  status?: number;
}

export type RagStreamEvent =
  | StepEvent
  | SourcesEvent
  | TokenEvent
  | DoneEvent
  | ErrorEvent;

// ─── NDJSON helpers ────────────────────────────────────────────────────────────

/**
 * Serialize one RAG event as an NDJSON line (JSON + newline).
 * Used by the route handler.
 */
export function encodeEvent(event: RagStreamEvent): string {
  return JSON.stringify(event) + "\n";
}
