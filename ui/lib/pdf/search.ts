/**
 * Client-side full-text search over a pdf.js document.
 *
 * The index holds, per page, the same `items[].str` strings that react-pdf's
 * text layer renders, so a hit's (page, item) maps straight onto `customTextRenderer`.
 * Matches that span two text items are not found.
 */

import type { PDFDocumentProxy } from "pdfjs-dist";
import { findAll, fold } from "./highlight";

/** `index[pageNumber - 1][itemIndex]` = text of that item. */
export type PageTextIndex = string[][];

export interface SearchHit {
  page: number;
  item: number;
  start: number;
}

export const MIN_QUERY_LENGTH = 2;
const MAX_HITS = 5000;

/** Reads the text of every page. Returns null if cancelled. */
export async function buildPageTextIndex(
  pdf: PDFDocumentProxy,
  isCancelled: () => boolean,
  onProgress: (done: number, total: number) => void
): Promise<PageTextIndex | null> {
  const index: PageTextIndex = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    if (isCancelled()) return null;
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    index.push(content.items.map((it) => ("str" in it ? it.str : "")));
    page.cleanup();
    onProgress(p, pdf.numPages);
  }
  return isCancelled() ? null : index;
}

/** All hits in document order. */
export function findHits(index: PageTextIndex, query: string): SearchHit[] {
  const folded = fold(query.trim());
  if (folded.length < MIN_QUERY_LENGTH) return [];
  const hits: SearchHit[] = [];
  for (let p = 0; p < index.length; p++) {
    const items = index[p];
    for (let i = 0; i < items.length; i++) {
      for (const start of findAll(items[i], folded)) {
        hits.push({ page: p + 1, item: i, start });
        if (hits.length >= MAX_HITS) return hits;
      }
    }
  }
  return hits;
}
