"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { DocumentCard } from "./DocumentCard";
import { FilterBar, type FilterState } from "./FilterBar";
import { SkeletonPlaceholder } from "@carbon/react";
import { Button } from "@carbon/react";
import { ChevronLeft, ChevronRight, DocumentBlank } from "@carbon/icons-react";
import type { Document, DocumentTypeConfig } from "@/lib/documents/types";
import styles from "./DocumentList.module.scss";

const PAGE_SIZE = 20;

export const DEFAULT_FILTER: FilterState = {
  text: "",
  fields: {},
  sortBy: "date_desc",
};

export interface DocumentListProps {
  config: DocumentTypeConfig;
  /** Controlled filter state. When omitted, DocumentList manages its own state. */
  filter?: FilterState;
  /** Called when the filter changes (controlled mode). */
  onFilterChange?: (next: FilterState) => void;
  /** Called whenever the filtered document count changes (e.g. for the chat panel header). */
  onFilteredCountChange?: (count: number) => void;
  /** Optional panel rendered beside the document grid, below the filter bar. */
  sidePanel?: ReactNode;
}

function applyFilters(docs: Document[], filter: FilterState): Document[] {
  let result = [...docs];

  // Text search across title, summary, filename
  if (filter.text.trim()) {
    const q = filter.text.toLowerCase();
    result = result.filter(
      (d) =>
        d.title?.toLowerCase().includes(q) ||
        d.summary?.toLowerCase().includes(q) ||
        d.filename?.toLowerCase().includes(q)
    );
  }

  // Field filters
  for (const [key, val] of Object.entries(filter.fields)) {
    if (!val.trim()) continue;
    const q = val.toLowerCase();
    result = result.filter((d) => {
      const meta = (d.typed_metadata ?? {}) as Record<string, unknown>;
      return String(meta[key] ?? "").toLowerCase().includes(q);
    });
  }

  // Sort
  if (filter.sortBy === "date_desc") {
    result.sort(
      (a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime()
    );
  } else if (filter.sortBy === "date_asc") {
    result.sort(
      (a, b) => new Date(a.created_at ?? 0).getTime() - new Date(b.created_at ?? 0).getTime()
    );
  } else if (filter.sortBy === "title_asc") {
    result.sort((a, b) => (a.title ?? a.filename ?? "").localeCompare(b.title ?? b.filename ?? ""));
  }

  return result;
}

export function DocumentList({
  config,
  filter: filterProp,
  onFilterChange,
  onFilteredCountChange,
  sidePanel,
}: DocumentListProps) {
  const t = useTranslations("documents");
  const [allDocs, setAllDocs] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Support both controlled and uncontrolled modes.
  const [filterOwned, setFilterOwned] = useState<FilterState>(DEFAULT_FILTER);
  const filter = filterProp ?? filterOwned;
  const setFilter = onFilterChange ?? setFilterOwned;

  const [page, setPage] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch(`/api/documents?category=${encodeURIComponent(config.storedCategory)}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: Document[]) => setAllDocs(data))
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [config.storedCategory]);

  // Reset to page 0 when filter changes
  useEffect(() => setPage(0), [filter]);

  const filtered = applyFilters(allDocs, filter);

  // Notify parent of the current filtered count whenever it changes.
  useEffect(() => {
    onFilteredCountChange?.(filtered.length);
  }, [filtered.length, onFilteredCountChange]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  if (loading) {
    return (
      <div className={styles.listContainer}>
        <SkeletonPlaceholder style={{ height: "2.5rem", width: "100%" }} />
        <div className={styles.grid}>
          {Array.from({ length: 6 }).map((_, i) => (
            <SkeletonPlaceholder key={i} style={{ height: "14rem", width: "100%" }} />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.errorState}>
        {t("failedToLoad", { error })}
      </div>
    );
  }

  return (
    <div className={styles.listContainer}>
      <div className={styles.filterHeader}>
        <FilterBar config={config} value={filter} onChange={setFilter} />
        <span className={styles.countText}>
          {t("documentCount", { count: filtered.length })}
        </span>
      </div>

      <div className={styles.gridAndPanel}>
        <div className={styles.gridContainer}>
          {paginated.length === 0 ? (
            <div className={styles.emptyState}>
              <DocumentBlank size={32} style={{ color: "var(--cds-text-secondary)", opacity: 0.4 }} />
              <p className={styles.emptyTitle}>{t("noMatch")}</p>
              {allDocs.length === 0 && (
                <p className={styles.emptySubtext}>{t("noIngested")}</p>
              )}
            </div>
          ) : (
            <div className={styles.grid}>
              {paginated.map((doc) => (
                <DocumentCard key={doc.document_id} doc={doc} config={config} />
              ))}
            </div>
          )}

          {totalPages > 1 && (
            <div className={styles.pagination}>
              <Button
                kind="secondary"
                size="sm"
                renderIcon={ChevronLeft}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
              >
                {t("previous")}
              </Button>
              <span className={styles.countText}>
                {t("page", { current: page + 1, total: totalPages })}
              </span>
              <Button
                kind="secondary"
                size="sm"
                renderIcon={ChevronRight}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                disabled={page >= totalPages - 1}
              >
                {t("next")}
              </Button>
            </div>
          )}
        </div>

        {sidePanel}
      </div>
    </div>
  );
}
