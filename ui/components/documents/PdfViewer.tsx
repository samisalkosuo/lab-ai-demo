"use client";

/**
 * PdfViewer — single-page PDF viewer built on react-pdf (pdf.js).
 *
 *  - Loads the file from the `/api/documents/{id}/file` proxy.
 *  - Page and zoom are persisted per document in sessionStorage.
 *  - `target` (set by the Chunks tab, RAG sources or the `?chunk=` URL parameter)
 *    jumps to a page and highlights the chunk text (best-effort fuzzy match on the
 *    pdf.js text layer; there are no bounding boxes in the backend).
 *  - Search is client-side: a per-page text index is built lazily on first search.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  InProgress,
  Maximize,
  Search,
  Close,
  ZoomIn,
  ZoomOut,
} from "@carbon/icons-react";
import { Document, Page, pdfjs } from "react-pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextContent } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import { Button, TextInput, SkeletonPlaceholder } from "@carbon/react";
import { usePersistentState } from "@/lib/usePersistentState";
import {
  createChunkMatcher,
  escapeHtml,
  fold,
  renderItemHtml,
  type ItemHit,
} from "@/lib/pdf/highlight";
import {
  MIN_QUERY_LENGTH,
  buildPageTextIndex,
  findHits,
  type PageTextIndex,
} from "@/lib/pdf/search";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

/** Where to go in the PDF. `nonce` makes repeated requests for the same page re-trigger. */
export interface PdfTarget {
  /** 1-based page number */
  page: number;
  /** Pages the chunk spans; the text highlight is only drawn on these pages. */
  pages?: number[];
  chunkId?: string;
  /** Chunk text to highlight */
  text?: string;
  nonce: number;
}

interface PdfViewerProps {
  documentId: string;
  target: PdfTarget | null;
  onClearHighlight: () => void;
  fileUrl?: string;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const PAGE_PADDING = 32;
const SEARCH_DEBOUNCE_MS = 250;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export default function PdfViewer({
  documentId,
  target,
  onClearHighlight,
  fileUrl: customFileUrl,
}: PdfViewerProps) {
  const t = useTranslations("documents.pdf");
  const format = useFormatter();

  const fileUrl = customFileUrl ?? `/api/documents/${documentId}/file`;

  const [persistedPage, setPersistedPage] = usePersistentState<number>(
    `doc:${documentId}:pdfPage`,
    1,
    (raw) => (typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : undefined)
  );
  const [zoom, setZoom] = usePersistentState<number>(
    `doc:${documentId}:pdfZoom`,
    1,
    (raw) =>
      typeof raw === "number" && raw >= MIN_ZOOM && raw <= MAX_ZOOM ? raw : undefined
  );
  // Navigation always sets both. `jumpPage` is not touched by the sessionStorage
  // hydration, so a jump made on mount (e.g. from `?chunk=`) is not overwritten.
  const [jumpPage, setJumpPage] = useState<number | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const rawPage = jumpPage ?? persistedPage;
  const page = numPages > 0 ? clamp(rawPage, 1, numPages) : rawPage;

  const showPage = useCallback(
    (p: number) => {
      const next = Math.max(1, Math.round(p));
      setJumpPage(next);
      setPersistedPage(next);
    },
    [setPersistedPage]
  );

  // ── Container width (zoom 100% = fit width) ───────────────────────────────

  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pageWidth = Math.max(containerWidth - PAGE_PADDING, 200) * zoom;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [page]);

  // ── Jump to the target page ───────────────────────────────────────────────

  const [seenNonce, setSeenNonce] = useState<number | null>(null);
  if (target && target.nonce !== seenNonce) {
    setSeenNonce(target.nonce);
    showPage(target.page);
  }

  // ── Page number input ─────────────────────────────────────────────────────

  const [pageDraft, setPageDraft] = useState<string | null>(null);
  const commitPageDraft = () => {
    if (pageDraft !== null) {
      const n = parseInt(pageDraft, 10);
      if (Number.isFinite(n)) showPage(numPages > 0 ? clamp(n, 1, numPages) : n);
    }
    setPageDraft(null);
  };

  // ── Search ────────────────────────────────────────────────────────────────

  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const buildingRef = useRef(false);
  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [index, setIndex] = useState<PageTextIndex | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [hitPos, setHitPos] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query]);

  const ensureIndex = useCallback(() => {
    const pdf = pdfRef.current;
    if (!pdf || buildingRef.current) return;
    buildingRef.current = true;
    setProgress({ done: 0, total: pdf.numPages });
    void buildPageTextIndex(
      pdf,
      () => unmountedRef.current,
      (done, total) => setProgress({ done, total })
    )
      .then((idx) => {
        if (idx) setIndex(idx);
      })
      .catch(() => {
        buildingRef.current = false;
      })
      .finally(() => setProgress(null));
  }, []);

  const hits = useMemo(
    () => (index ? findHits(index, debouncedQuery) : []),
    [index, debouncedQuery]
  );
  const foldedQuery = useMemo(() => fold(debouncedQuery.trim()), [debouncedQuery]);

  // New query or index → restart at the first hit and show its page.
  const searchKey = `${debouncedQuery}|${index ? 1 : 0}`;
  const [seenSearchKey, setSeenSearchKey] = useState(searchKey);
  if (searchKey !== seenSearchKey) {
    setSeenSearchKey(searchKey);
    setHitPos(0);
    if (hits.length > 0) showPage(hits[0].page);
  }

  const activeHit = hits.length > 0 ? hits[clamp(hitPos, 0, hits.length - 1)] : null;

  const stepHit = (delta: number) => {
    if (hits.length === 0) return;
    const next = (hitPos + delta + hits.length) % hits.length;
    setHitPos(next);
    showPage(hits[next].page);
  };

  const clearSearch = () => {
    setQuery("");
    setDebouncedQuery("");
  };

  const hitsByItem = useMemo(() => {
    const map = new Map<number, ItemHit[]>();
    for (const h of hits) {
      if (h.page !== page) continue;
      const list = map.get(h.item) ?? [];
      list.push({
        start: h.start,
        active:
          activeHit !== null &&
          h.page === activeHit.page &&
          h.item === activeHit.item &&
          h.start === activeHit.start,
      });
      map.set(h.item, list);
    }
    return map;
  }, [hits, page, activeHit]);

  // ── Chunk highlight ───────────────────────────────────────────────────────

  const highlightText = target?.text?.trim() ? target.text : null;
  const highlightOnPage =
    highlightText !== null &&
    (!target?.pages || target.pages.length === 0 || target.pages.includes(page));
  const matcher = useMemo(
    () => (highlightText ? createChunkMatcher(highlightText) : null),
    [highlightText]
  );

  const [pageText, setPageText] = useState<{ page: number; items: string[] } | null>(null);
  const onGetTextSuccess = useCallback(
    (content: TextContent) => {
      setPageText({
        page,
        items: content.items.map((it) => ("str" in it ? it.str : "")),
      });
    },
    [page]
  );
  const chunkNotFound =
    highlightOnPage &&
    matcher !== null &&
    pageText !== null &&
    pageText.page === page &&
    !pageText.items.some((s) => matcher(s));

  const customTextRenderer = useCallback(
    ({ str, itemIndex }: { str: string; itemIndex: number }) => {
      const itemHits = hitsByItem.get(itemIndex) ?? [];
      const chunk = highlightOnPage && matcher !== null && matcher(str);
      if (!chunk && itemHits.length === 0) return escapeHtml(str);
      return renderItemHtml(str, { chunk, hits: itemHits, hitLength: foldedQuery.length });
    },
    [hitsByItem, highlightOnPage, matcher, foldedQuery]
  );

  // ── Render ────────────────────────────────────────────────────────────────

  const skeleton = <SkeletonPlaceholder style={{ height: "60vh", width: "100%" }} />;
  const queryReady = debouncedQuery.trim().length >= MIN_QUERY_LENGTH;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem 0.75rem", borderRadius: "0.25rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-layer-01)", padding: "0.5rem" }}>
        {/* Page navigation */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ChevronLeft}
            onClick={() => showPage(page - 1)} disabled={page <= 1}
            iconDescription={t("previousPage")} />
          <TextInput
            id="pdf-page-input"
            labelText=""
            hideLabel
            type="text"
            inputMode="numeric"
            size="sm"
            style={{ width: "3rem", textAlign: "center" }}
            value={pageDraft ?? String(page)}
            onChange={(e) => setPageDraft(e.target.value)}
            onFocus={(e) => (e.target as HTMLInputElement).select()}
            onBlur={commitPageDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitPageDraft();
              if (e.key === "Escape") setPageDraft(null);
            }}
            aria-label={t("goToPage")}
          />
          <span style={{ fontSize: "0.75rem", fontVariantNumeric: "tabular-nums", color: "var(--cds-text-secondary)" }}>
            {t("pageTotal", { total: numPages })}
          </span>
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ChevronRight}
            onClick={() => showPage(page + 1)} disabled={numPages === 0 || page >= numPages}
            iconDescription={t("nextPage")} />
        </div>

        {/* Zoom */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ZoomOut}
            onClick={() => setZoom(clamp(zoom - ZOOM_STEP, MIN_ZOOM, MAX_ZOOM))} disabled={zoom <= MIN_ZOOM}
            iconDescription={t("zoomOut")} />
          <span style={{ width: "2.5rem", textAlign: "center", fontSize: "0.75rem", fontVariantNumeric: "tabular-nums", color: "var(--cds-text-secondary)" }}>
            {format.number(zoom, { style: "percent" })}
          </span>
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ZoomIn}
            onClick={() => setZoom(clamp(zoom + ZOOM_STEP, MIN_ZOOM, MAX_ZOOM))} disabled={zoom >= MAX_ZOOM}
            iconDescription={t("zoomIn")} />
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={Maximize}
            onClick={() => setZoom(1)}
            iconDescription={t("fitWidth")} />
        </div>

        {/* Search */}
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "0.25rem" }}>
          <div style={{ position: "relative" }}>
            <Search style={{ position: "absolute", left: "0.5rem", top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} size={14} aria-hidden="true" />
            <TextInput
              id="pdf-search-input"
              labelText=""
              hideLabel
              type="text"
              size="sm"
              style={{ paddingLeft: "1.75rem", width: "11rem" }}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (e.target.value.trim().length >= MIN_QUERY_LENGTH) ensureIndex();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  stepHit(e.shiftKey ? -1 : 1);
                } else if (e.key === "Escape") {
                  clearSearch();
                }
              }}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
            />
          </div>
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ChevronUp}
            onClick={() => stepHit(-1)} disabled={hits.length === 0}
            iconDescription={t("searchPrevious")} />
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ChevronDown}
            onClick={() => stepHit(1)} disabled={hits.length === 0}
            iconDescription={t("searchNext")} />
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={Close}
            onClick={clearSearch} disabled={query === ""}
            iconDescription={t("searchClear")} />
        </div>
      </div>

      {/* Status line: search progress/result, chunk highlight */}
      {(progress || (queryReady && index) || highlightText) && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem 1rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
          {progress && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              <InProgress size={12} />
              {t("searchIndexing", { done: progress.done, total: progress.total })}
            </span>
          )}
          {!progress && queryReady && index && (
            <span aria-live="polite">
              {hits.length === 0
                ? t("searchNoResults")
                : t("searchResultCount", { current: hitPos + 1, total: hits.length })}
            </span>
          )}
          {highlightText && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              {chunkNotFound && <span>{t("highlightNotFound")}</span>}
              <Button kind="ghost" size="sm" renderIcon={Close}
                onClick={onClearHighlight}
              >
                {t("clearHighlight")}
              </Button>
            </span>
          )}
        </div>
      )}

      {/* Page */}
      <div
        ref={scrollRef}
        style={{ height: "60vh", overflowY: "auto", borderRadius: "0.25rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-layer-01)", padding: "1rem" }}
      >
        {loadError ? (
          <p style={{ fontSize: "0.875rem", color: "var(--cds-support-error)" }}>{t("failedToLoadPdf", { error: loadError })}</p>
        ) : (
          <div style={{ display: "flex", justifyContent: "center" }}>
          <Document
            file={fileUrl}
            loading={skeleton}
            error={null}
            noData={null}
            onLoadSuccess={(pdf) => {
              pdfRef.current = pdf;
              setNumPages(pdf.numPages);
            }}
            onLoadError={(err) => setLoadError(err.message)}
          >
            {containerWidth > 0 && (
              <Page
                pageNumber={page}
                width={pageWidth}
                renderAnnotationLayer
                renderTextLayer
                customTextRenderer={customTextRenderer}
                onGetTextSuccess={onGetTextSuccess}
                loading={skeleton}
              />
            )}
          </Document>
          </div>
        )}
      </div>
    </div>
  );
}
