"use client";

import { useTranslations } from "next-intl";
import { Search } from "@carbon/icons-react";
import { Button } from "@carbon/react";
import type { Chunk } from "@/lib/documents/types";

interface ChunkViewerProps {
  chunks: Chunk[];
  /** When set, chunks with page data get a "Show in PDF" button. */
  onShowInPdf?: (chunk: Chunk) => void;
}

export function ChunkViewer({ chunks, onShowInPdf }: ChunkViewerProps) {
  const t = useTranslations("documents");

  if (chunks.length === 0) {
    return (
      <p className="cds--body-short-01" style={{ color: "var(--cds-text-secondary)", padding: "1rem 0" }}>{t("noChunks")}</p>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      {chunks.map((chunk, i) => {
        const chunkId = chunk.chunk_id ?? chunk.id;
        const pages = chunk.pages ?? [];
        return (
        <div key={chunkId ?? i} style={{ borderRadius: "0.25rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-layer-01)", padding: "0.75rem" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", marginBottom: "0.5rem" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
              <span style={{ fontSize: "0.75rem", fontWeight: 500, color: "var(--cds-text-secondary)" }}>
                {t("chunk", { index: chunk.chunk_index ?? i + 1 })}
              </span>
              {pages.length > 0 && (
                <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
                  {t("chunkPages", { count: pages.length, pages: pages.join(", ") })}
                </span>
              )}
              {onShowInPdf && pages.length > 0 && (
                <Button
                  kind="ghost"
                  size="sm"
                  renderIcon={Search}
                  onClick={() => onShowInPdf(chunk)}
                >
                  {t("showInPdf")}
                </Button>
              )}
            </div>
            <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", opacity: 0.6 }}>{chunkId?.slice(0, 8)}</span>
          </div>
          {chunk.headings && chunk.headings.length > 0 && (
            <p style={{ marginBottom: "0.25rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>{chunk.headings.join(" › ")}</p>
          )}
          <p style={{ fontSize: "0.875rem", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{chunk.content}</p>
        </div>
        );
      })}
    </div>
  );
}
