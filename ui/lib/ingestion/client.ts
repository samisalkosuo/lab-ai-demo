/**
 * Typed client for the Ingestion API.
 * All calls are made server-side (from Next.js API routes or Server Components).
 */

import { INGESTION_API_URL } from "@/lib/config";
import type { Document, Chunk, SearchResultItem } from "@/lib/documents/types";

// ─── Health ────────────────────────────────────────────────────────────────────

export interface HealthResponse {
  status: string;
  db: string;
  embedding_provider: string;
  llm_provider: string;
}

export async function getHealth(): Promise<HealthResponse> {
  const res = await fetch(`${INGESTION_API_URL}/health`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Health check failed: ${res.status}`);
  return res.json();
}

// ─── Documents ────────────────────────────────────────────────────────────────

export async function listDocuments(params?: {
  category?: string;
  limit?: number;
  offset?: number;
}): Promise<Document[]> {
  const url = new URL(`${INGESTION_API_URL}/documents`);
  if (params?.category) url.searchParams.set("category", params.category);
  if (params?.limit) url.searchParams.set("limit", String(params.limit));
  if (params?.offset) url.searchParams.set("offset", String(params.offset));

  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to list documents: ${res.status}`);
  const data = await res.json();
  // The API may return an array directly or wrapped in { documents: [] }
  return Array.isArray(data) ? data : (data.documents ?? []);
}

export async function getDocumentChunks(documentId: string): Promise<Chunk[]> {
  const res = await fetch(`${INGESTION_API_URL}/documents/${documentId}/chunks`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to get chunks: ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : (data.chunks ?? []);
}

export async function getDocument(documentId: string): Promise<Document | null> {
  const res = await fetch(`${INGESTION_API_URL}/documents/${documentId}`, {
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to get document: ${res.status}`);
  return res.json();
}

export async function deleteDocument(documentId: string): Promise<void> {
  const res = await fetch(`${INGESTION_API_URL}/documents/${documentId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Failed to delete document: ${res.status}`);
}

export function getDocumentFileUrl(documentId: string): string {
  return `/api/documents/${documentId}/file`;
}

// ─── Search ───────────────────────────────────────────────────────────────────

export interface SemanticSearchRequest {
  query: string;
  top_k?: number;
  category?: string;
  /** Restrict search to a single document by its UUID. */
  document_id?: string;
  /**
   * Typed metadata filters (key→value, contains, case-insensitive).
   * Requires `category` — the server returns 400 otherwise.
   */
  filters?: Record<string, string>;
  /**
   * Full-text scope filter: searches title, summary and filename.
   * Requires `category` — the server returns 400 otherwise.
   */
  text?: string;
}

export async function semanticSearch(
  request: SemanticSearchRequest
): Promise<SearchResultItem[]> {
  const res = await fetch(`${INGESTION_API_URL}/search/semantic`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Semantic search failed: ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : (data.results ?? []);
}

// ─── Knowledge Bases ──────────────────────────────────────────────────────────

export interface KnowledgeBase {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  stored_category: string;
  icon: string;
  is_seeded: boolean;
  created_at: string | null;
  document_count?: number;
  is_shared?: boolean;
  created_by?: string | null;
}

export async function listKnowledgeBases(params?: {
  user?: string;
}): Promise<KnowledgeBase[]> {
  const url = new URL(`${INGESTION_API_URL}/knowledge-bases`);
  if (params?.user) url.searchParams.set("user", params.user);
  const res = await fetch(url.toString(), {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to list knowledge bases: ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : (data.knowledgeBases ?? []);
}

export async function createKnowledgeBase(body: {
  name: string;
  slug: string;
  description?: string;
  icon?: string;
  is_shared?: boolean;
  created_by?: string | null;
}): Promise<KnowledgeBase> {
  const res = await fetch(`${INGESTION_API_URL}/knowledge-bases`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    const err = new Error(`Failed to create knowledge base: ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function deleteKnowledgeBase(id: string): Promise<void> {
  const res = await fetch(`${INGESTION_API_URL}/knowledge-bases/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!res.ok) {
    const err = new Error(`Failed to delete knowledge base: ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
}

export async function ingestIntoKnowledgeBase(
  id: string,
  formData: FormData
): Promise<IngestResponse> {
  const res = await fetch(`${INGESTION_API_URL}/knowledge-bases/${id}/ingest`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!res.ok) {
    const err = new Error(`Ingest into knowledge base failed: ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// ─── Ingest ───────────────────────────────────────────────────────────────────

export interface IngestResponse {
  document_id: string;
  filename: string;
  category: string;
  chunk_count: number;
}

export type TypedIngestEndpoint =
  | "building-inspection"
  | "doctor-visit"
  | "project-update"
  | "social-services-visit"
  | "traffic-incident";

export async function ingestTypedDocument(
  endpoint: TypedIngestEndpoint,
  formData: FormData
): Promise<IngestResponse> {
  const res = await fetch(`${INGESTION_API_URL}/documents/ingest/${endpoint}`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!res.ok) {
    const err = new Error(`Typed ingest failed: ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// ─── Extract Text ──────────────────────────────────────────────────────────────

export async function extractDocumentText(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${INGESTION_API_URL}/documents/extract-text`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(`extract-text failed: ${res.status}`);
  const data = await res.json();
  return typeof data.text === "string" ? data.text : "";
}

export async function ingestFile(
  file: File,
  classification?: string
): Promise<IngestResponse> {
  const form = new FormData();
  form.append("file", file);

  const url = new URL(`${INGESTION_API_URL}/documents/ingest`);
  if (classification) url.searchParams.set("classification", classification);

  const res = await fetch(url.toString(), { method: "POST", body: form });
  if (!res.ok) throw new Error(`Ingest failed: ${res.status}`);
  return res.json();
}

// ─── Explore Document ─────────────────────────────────────────────────────────
//
// Single-document workspace backed by /explore/* on the Ingestion API.
// Every call takes the `owner` explicitly; the BFF routes always pass the
// logged-in user and never a value from the browser.

/** Metadata of one explore document (no BLOB or markdown). */
export interface ExploreDocument {
  document_id: string;
  owner: string;
  content_hash: string;
  filename: string;
  mime_type: string;
  file_size: number;
  page_count: number | null;
  language: string | null;
  chunk_count: number;
  embedding_model: string | null;
  embedding_dim: number | null;
  /** ISO-8601 */
  created_at: string;
  /** ISO-8601 */
  last_opened_at: string;
  needs_reembedding: boolean;
}

/** A chunk returned by a vector search restricted to one explore document. */
export interface ExploreChunkResult {
  chunk_id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  headings: string[];
  /** 1-based page numbers (PDF only). */
  pages: number[];
  /** Cosine distance, lower is closer. */
  score: number;
}

/** Error thrown for a non-2xx answer of an explore endpoint. */
export class ExploreApiError extends Error {
  /** HTTP status returned by the Ingestion API. */
  readonly status: number;
  /** Untranslated `error` text from the Ingestion API, when present. */
  readonly detail: string | null;

  constructor(status: number, detail: string | null) {
    super(`Explore request failed: ${status}${detail ? ` ${detail}` : ""}`);
    this.name = "ExploreApiError";
    this.status = status;
    this.detail = detail;
  }
}

async function exploreError(res: Response): Promise<ExploreApiError> {
  let detail: string | null = null;
  try {
    const data = await res.json();
    if (data && typeof data.error === "string") detail = data.error;
  } catch {
    // body is not JSON
  }
  return new ExploreApiError(res.status, detail);
}

function exploreUrl(path: string, owner: string, extra?: Record<string, string>): string {
  const url = new URL(`${INGESTION_API_URL}/explore${path}`);
  url.searchParams.set("owner", owner);
  for (const [k, v] of Object.entries(extra ?? {})) url.searchParams.set(k, v);
  return url.toString();
}

/**
 * Upload a file. The backend returns 201 for a new document and 200 when the
 * owner already has the same content (no re-processing); `created` tells which.
 */
export async function uploadExploreDocument(
  owner: string,
  file: File
): Promise<{ document: ExploreDocument; created: boolean }> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("owner", owner);
  const res = await fetch(`${INGESTION_API_URL}/explore/documents`, {
    method: "POST",
    body: form,
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
  return { document: await res.json(), created: res.status === 201 };
}

/** Recent documents of the owner, most recently opened first. */
export async function listExploreDocuments(
  owner: string,
  limit?: number
): Promise<ExploreDocument[]> {
  const res = await fetch(
    exploreUrl("/documents", owner, limit ? { limit: String(limit) } : undefined),
    { cache: "no-store" }
  );
  if (!res.ok) throw await exploreError(res);
  return res.json();
}

/** Metadata of one document; also updates its last-opened time. */
export async function getExploreDocument(
  documentId: string,
  owner: string
): Promise<ExploreDocument> {
  const res = await fetch(exploreUrl(`/documents/${encodeURIComponent(documentId)}`, owner), {
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
  return res.json();
}

/** Markdown of the document (converted PDF, or the stored .md/.txt text). */
export async function getExploreMarkdown(documentId: string, owner: string): Promise<string> {
  const res = await fetch(
    exploreUrl(`/documents/${encodeURIComponent(documentId)}/markdown`, owner),
    { cache: "no-store" }
  );
  if (!res.ok) throw await exploreError(res);
  const data = await res.json();
  return typeof data.markdown === "string" ? data.markdown : "";
}

/** Raw upstream response (original file with its content type) so callers can proxy it. */
export async function getExploreFile(documentId: string, owner: string): Promise<Response> {
  const res = await fetch(exploreUrl(`/documents/${encodeURIComponent(documentId)}/file`, owner), {
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
  return res;
}

/** Vector search restricted to one document's chunks. */
export async function searchExploreChunks(
  documentId: string,
  owner: string,
  query: string,
  topK?: number
): Promise<ExploreChunkResult[]> {
  const res = await fetch(`${INGESTION_API_URL}/explore/documents/${encodeURIComponent(documentId)}/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, owner, ...(topK ? { top_k: topK } : {}) }),
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
  return res.json();
}

/** Delete a document and its chunks. */
export async function deleteExploreDocument(documentId: string, owner: string): Promise<void> {
  const res = await fetch(exploreUrl(`/documents/${encodeURIComponent(documentId)}`, owner), {
    method: "DELETE",
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
}

// ─── Explore Transcripts (Speech to Text) ───────────────────────────────────

export interface TranscriptSegment {
  id?: number;
  start: number;
  end: number;
  text: string;
  [key: string]: unknown;
}

export interface TranscriptRecord {
  transcript_id: string;
  owner: string;
  content_hash: string;
  filename: string;
  mime_type: string;
  file_size: number;
  duration_seconds: number | null;
  language: string | null;
  has_media_file: boolean;
  text: string | null;
  srt: string | null;
  vtt: string | null;
  raw_json: string | null;
  model: string | null;
  /** ISO-8601 */
  created_at: string;
  /** ISO-8601 */
  last_opened_at: string;
}

export interface TranscriptTranslation {
  translation_id: string;
  transcript_id: string;
  owner: string;
  target_language: string;
  format: "text" | "srt" | "vtt" | "json" | string;
  content: string;
  /** ISO-8601 */
  created_at: string;
  /** ISO-8601 */
  updated_at: string;
}

/**
 * Upload an audio/video file to transcribe.
 */
export async function uploadTranscript(
  owner: string,
  file: File,
  language?: string
): Promise<{ transcript: TranscriptRecord; created: boolean }> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("owner", owner);
  if (language && language !== "auto") {
    form.append("language", language);
  }
  const res = await fetch(`${INGESTION_API_URL}/explore/transcripts`, {
    method: "POST",
    body: form,
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
  return { transcript: await res.json(), created: res.status === 201 };
}

/** Recent transcripts of the owner. */
export async function listTranscripts(
  owner: string,
  limit?: number
): Promise<TranscriptRecord[]> {
  const res = await fetch(
    exploreUrl("/transcripts", owner, limit ? { limit: String(limit) } : undefined),
    { cache: "no-store" }
  );
  if (!res.ok) throw await exploreError(res);
  return res.json();
}

/** Full detail of one transcript. */
export async function getTranscript(
  transcriptId: string,
  owner: string
): Promise<TranscriptRecord> {
  const res = await fetch(exploreUrl(`/transcripts/${encodeURIComponent(transcriptId)}`, owner), {
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
  return res.json();
}

/** Delete a transcript. */
export async function deleteTranscript(transcriptId: string, owner: string): Promise<void> {
  const res = await fetch(exploreUrl(`/transcripts/${encodeURIComponent(transcriptId)}`, owner), {
    method: "DELETE",
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
}

/** Raw media file proxy. */
export async function getTranscriptFile(transcriptId: string, owner: string): Promise<Response> {
  const res = await fetch(exploreUrl(`/transcripts/${encodeURIComponent(transcriptId)}/file`, owner), {
    cache: "no-store",
  });
  if (!res.ok) throw await exploreError(res);
  return res;
}

/** List translations of a transcript. */
export async function listTranscriptTranslations(
  transcriptId: string,
  owner: string
): Promise<TranscriptTranslation[]> {
  const res = await fetch(
    exploreUrl(`/transcripts/${encodeURIComponent(transcriptId)}/translations`, owner),
    { cache: "no-store" }
  );
  if (!res.ok) throw await exploreError(res);
  return res.json();
}

/** Save or update a transcript translation. */
export async function saveTranscriptTranslation(
  transcriptId: string,
  owner: string,
  targetLanguage: string,
  format: string,
  content: string
): Promise<TranscriptTranslation> {
  const res = await fetch(
    exploreUrl(`/transcripts/${encodeURIComponent(transcriptId)}/translations`, owner),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_language: targetLanguage,
        format,
        content,
      }),
      cache: "no-store",
    }
  );
  if (!res.ok) throw await exploreError(res);
  return res.json();
}

