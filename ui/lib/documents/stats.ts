/**
 * Utility functions for computing document statistics from a flat list.
 * Used by the stats dashboard pages.
 */

import type { Document } from "@/lib/documents/types";
import type { KnowledgeBase } from "@/lib/ingestion/client";

/**
 * Count documents grouped by a metadata field key.
 * `unknownLabel` is the (translated) name for documents with no value.
 */
export function countByField(
  docs: Document[],
  fieldKey: string,
  unknownLabel = "Unknown"
): Array<{ name: string; value: number }> {
  const counts: Record<string, number> = {};
  for (const doc of docs) {
    const meta = (doc.typed_metadata ?? {}) as Record<string, unknown>;
    const raw = meta[fieldKey];
    const val = raw ? String(raw) : unknownLabel;
    counts[val] = (counts[val] ?? 0) + 1;
  }
  return Object.entries(counts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 15); // cap at 15 slices for readability
}

/**
 * Count documents grouped by stored category value.
 * Pass labelMap to convert stored category names to display labels.
 */
export function countByCategory(
  docs: Document[],
  labelMap?: Record<string, string>
): Array<{ name: string; value: number }> {
  const counts: Record<string, number> = {};
  for (const doc of docs) {
    const cat = doc.category ?? "general";
    counts[cat] = (counts[cat] ?? 0) + 1;
  }
  return Object.entries(counts).map(([storedName, value]) => ({
    name: labelMap?.[storedName] ?? storedName,
    value,
  }));
}

/** Group documents by ISO date (YYYY-MM-DD) from created_at */
export function countByDate(docs: Document[]): Array<{ date: string; count: number }> {
  const counts: Record<string, number> = {};
  for (const doc of docs) {
    if (!doc.created_at) continue;
    const day = doc.created_at.slice(0, 10); // YYYY-MM-DD
    counts[day] = (counts[day] ?? 0) + 1;
  }
  return Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));
}

/** Total chunk count across all documents */
export function totalChunks(docs: Document[]): number {
  return docs.reduce((sum, d) => sum + (d.chunk_count ?? 0), 0);
}

/** Most recently ingested date */
export function lastIngestedDate(docs: Document[]): string | null {
  const dates = docs
    .map((d) => d.created_at)
    .filter(Boolean)
    .sort()
    .reverse();
  return dates[0] ?? null;
}

// ─── Knowledge-base-aware helpers (Overview page) ────────────────────────────

const BYTES_PER_MB = 1024 * 1024;

/** Documents whose category matches one of the given (visible) knowledge bases. */
export function docsInKnowledgeBases(docs: Document[], kbs: KnowledgeBase[]): Document[] {
  const categories = new Set(kbs.map((kb) => kb.stored_category));
  return docs.filter((d) => categories.has(d.category));
}

/**
 * Count documents per knowledge base (name = `kb.name`).
 * Documents outside `kbs` are ignored; KBs with 0 documents are omitted.
 */
export function countByKnowledgeBase(
  docs: Document[],
  kbs: KnowledgeBase[]
): Array<{ name: string; value: number }> {
  const counts: Record<string, number> = {};
  for (const doc of docs) {
    counts[doc.category] = (counts[doc.category] ?? 0) + 1;
  }
  return kbs
    .map((kb) => ({ name: kb.name, value: counts[kb.stored_category] ?? 0 }))
    .filter((e) => e.value > 0);
}

/**
 * Storage per knowledge base in megabytes (MB, 1 MB = 1024*1024 bytes),
 * rounded to 2 decimals. Missing `file_size` counts as 0.
 * Documents outside `kbs` are ignored; KBs with 0 storage are omitted.
 */
export function storageByKnowledgeBase(
  docs: Document[],
  kbs: KnowledgeBase[]
): Array<{ name: string; value: number }> {
  const bytes: Record<string, number> = {};
  for (const doc of docs) {
    bytes[doc.category] = (bytes[doc.category] ?? 0) + (doc.file_size ?? 0);
  }
  return kbs
    .map((kb) => ({
      name: kb.name,
      value: Math.round(((bytes[kb.stored_category] ?? 0) / BYTES_PER_MB) * 100) / 100,
    }))
    .filter((e) => e.value > 0);
}

/**
 * Count documents (within `kbs`) grouped by their stored `mime_type`
 * (shown as-is, e.g. "text/markdown"). Missing values use `unknownLabel`
 * (should be translated). Capped at 15 slices like `countByField`.
 */
export function countByFileType(
  docs: Document[],
  kbs: KnowledgeBase[],
  unknownLabel = "Unknown"
): Array<{ name: string; value: number }> {
  const counts: Record<string, number> = {};
  for (const doc of docsInKnowledgeBases(docs, kbs)) {
    const name = doc.mime_type?.trim().toLowerCase() || unknownLabel;
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return Object.entries(counts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 15);
}

/** Total file size in bytes across the given documents (missing size = 0). */
export function totalFileSize(docs: Document[]): number {
  return docs.reduce((sum, d) => sum + (d.file_size ?? 0), 0);
}
