/**
 * Types shared by the explore chat route (writes) and the explore UI (reads).
 *
 * The stream mirrors the RAG chat NDJSON stream (ui/lib/rag/types.ts): `step`,
 * `token` and `error` events are the same; `sources` and `done` are specific to
 * a single explore document. Events carry codes, never translated text: the UI
 * translates `step` by key.
 */

import type { ErrorEvent, StepEvent, TokenEvent } from "@/lib/rag/types";
export type { ExploreDocument, ExploreChunkResult } from "@/lib/ingestion/client";

export interface ExploreChatRequest {
  /** Explore document to chat with (must belong to the logged-in user). */
  documentId: string;
  /** Conversation history. The last message is the new user question. */
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  /** Chunks to retrieve. Default LLM_RAG_TOP_K_DEFAULT, clamped to 1..LLM_RAG_TOP_K_MAX. */
  top_k?: number;
  /** Per-request model override. */
  model?: string;
}

/** A retrieved chunk of the open document, as cited by the answer ([1], [2], …). */
export interface ExploreSource {
  chunk_id: string;
  document_id: string;
  chunk_index: number;
  /** Document filename. */
  title: string;
  /** Cosine distance, lower is closer. */
  score: number;
  /** Chunk text. */
  snippet: string;
  /** Heading path of the chunk (may be empty). */
  headings: string[];
  /** 1-based page numbers (PDF only, may be empty). */
  pages: number[];
}

/**
 * Where the document view should go when the user clicks a source in the chat.
 * `nonce` makes repeated clicks on the same source re-trigger the navigation.
 */
export interface ExploreNavTarget {
  documentId: string;
  nonce: number;
  chunkId: string;
  /** 1-based pages of the chunk (PDF only, may be empty). */
  pages: number[];
  /** Heading path of the chunk (may be empty). */
  headings: string[];
  /** Chunk text, used to highlight it in the PDF and as a fallback to find it in the Content tab. */
  text: string;
}

export interface ExploreSourcesEvent {
  event: "sources";
  sources: ExploreSource[];
}

export interface ExploreDoneEvent {
  event: "done";
  model: string;
  provider: string;
  documentId: string;
}

export type ExploreStreamEvent =
  | StepEvent
  | ExploreSourcesEvent
  | TokenEvent
  | ExploreDoneEvent
  | ErrorEvent;

export function encodeExploreEvent(event: ExploreStreamEvent): string {
  return JSON.stringify(event) + "\n";
}
