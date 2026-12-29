"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronRight, Document, Catalog } from "@carbon/icons-react";
import { sourceHref, type RagSource } from "@/lib/rag/types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SKIP_META_KEYS = new Set(["title", "summary", "filename", "category", "document_id"]);

/**
 * Pick up to `max` short, non-empty scalar values from typed_metadata, in the
 * order the API returns them. Generic: works for every document type.
 */
export function keyMetadata(
  meta: Record<string, unknown> | undefined,
  max = 3
): Array<{ key: string; value: string }> {
  if (!meta) return [];
  const out: Array<{ key: string; value: string }> = [];
  for (const [key, v] of Object.entries(meta)) {
    if (out.length >= max) break;
    if (SKIP_META_KEYS.has(key)) continue;
    if (v === null || v === undefined || typeof v === "object") continue;
    const value = String(v).trim();
    if (!value || value.length > 40) continue;
    out.push({ key, value });
  }
  return out;
}

/**
 * The API `score` is a cosine DISTANCE (VECTOR_DISTANCE COSINE): lower = more
 * similar, 0 = identical. Relevance % = (1 - distance) clamped to 0..100.
 */
export function relevancePercent(distance: number): number {
  return Math.round(Math.max(0, Math.min(1, 1 - distance)) * 100);
}

/** Compact page label: "3" or "3–5". */
function pagesLabel(pages: number[]): string {
  return pages.length === 1 ? String(pages[0]) : `${Math.min(...pages)}–${Math.max(...pages)}`;
}

/**
 * How a source is named in chips and the retrieved-context list. Knowledge-base sources show
 * the document title. Explore Document sources (they carry `headings`) are all from the same
 * document, so they show the last heading and the page(s) instead.
 */
function useSourceLabel(): (s: RagSource) => { primary: string; secondary?: string; tooltip?: string } {
  const t = useTranslations("rag");
  return (s) => {
    if (!s.headings) return { primary: s.title };
    const primary =
      s.headings.length > 0
        ? s.headings[s.headings.length - 1]
        : t("sourceChunk", { n: (s.chunk_index ?? 0) + 1 });
    const secondary = s.pages && s.pages.length > 0 ? t("sourcePage", { pages: pagesLabel(s.pages) }) : undefined;
    return { primary, secondary, tooltip: s.headings.length > 0 ? s.headings.join(" › ") : s.title };
  };
}

/**
 * A source reference: a plain link (opens the document at the chunk in a new tab),
 * or, when `onSourceClick` is given (document's own chat), a button that jumps in place.
 */
export function SourceLink({
  source,
  onSourceClick,
  className,
  style,
  title,
  children,
}: {
  source: RagSource;
  onSourceClick?: (source: RagSource) => void;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
  children: React.ReactNode;
}) {
  if (onSourceClick) {
    return (
      <button
        type="button"
        onClick={() => onSourceClick(source)}
        title={title}
        className={className}
        style={style}
      >
        {children}
      </button>
    );
  }
  // Same-origin link. `rel="opener"` is deliberate: browsers copy the opener's
  // sessionStorage into the new tab only when it is not opened with noopener/noreferrer
  // (and target=_blank implies noopener unless rel="opener" is set). Without the copy,
  // the new tab starts with an empty session and the knowledge base's filter and chat
  // are lost when the user navigates back to the list from the document.
  return (
    <a
      href={sourceHref(source)}
      target="_blank"
      rel="opener"
      title={title}
      className={className}
      style={style}
    >
      {children}
    </a>
  );
}

// ─── Source chips ─────────────────────────────────────────────────────────────

/** Collapsed by default (like "Retrieved context"); analyze mode can return up to 100 sources. */
export function SourceChips({
  sources,
  onSourceClick,
}: {
  sources: RagSource[];
  onSourceClick?: (source: RagSource) => void;
}) {
  const t = useTranslations("rag");
  const label = useSourceLabel();
  const [open, setOpen] = useState(false);
  if (sources.length === 0) return null;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)", background: "none", border: "none", cursor: "pointer", padding: 0 }}
      >
        <Chevron size={14} />
        <Catalog size={14} />
        {t("sourcesCount", { count: sources.length })}
      </button>
      {open && (
        <div style={{ marginTop: "0.5rem", display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
          {sources.map((s, i) => {
            const meta = keyMetadata(s.typed_metadata as Record<string, unknown>, 2);
            const lbl = label(s);
            return (
              <SourceLink
                key={s.chunk_id}
                source={s}
                onSourceClick={onSourceClick}
                title={meta.map((m) => `${m.key}: ${m.value}`).join(" · ") || lbl.tooltip || s.title}
                style={{
                  display: "inline-flex",
                  maxWidth: "100%",
                  alignItems: "center",
                  gap: "0.375rem",
                  borderRadius: "0.375rem",
                  border: "1px solid var(--cds-border-subtle)",
                  background: "var(--cds-background)",
                  padding: "0.25rem 0.5rem",
                  fontSize: "0.75rem",
                  textDecoration: "none",
                  color: "var(--cds-text-primary)",
                }}
              >
                <span style={{ display: "inline-flex", height: "1rem", minWidth: "1rem", alignItems: "center", justifyContent: "center", borderRadius: "50%", border: "1px solid var(--cds-border-subtle)", padding: "0 0.25rem", fontSize: "0.625rem", fontWeight: 500 }}>
                  {i + 1}
                </span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>{lbl.primary}</span>
                {meta.length > 0 && (
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--cds-text-secondary)" }}>
                    {meta.map((m) => m.value).join(" · ")}
                  </span>
                )}
                {lbl.secondary && (
                  <span style={{ whiteSpace: "nowrap", color: "var(--cds-text-secondary)" }}>{lbl.secondary}</span>
                )}
              </SourceLink>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Retrieved context panel ──────────────────────────────────────────────────

const SNIPPET_PREVIEW_CHARS = 300;

function ChunkItem({
  source,
  index,
  onSourceClick,
}: {
  source: RagSource;
  index: number;
  onSourceClick?: (source: RagSource) => void;
}) {
  const t = useTranslations("rag");
  const label = useSourceLabel();
  const lbl = label(source);
  const [expanded, setExpanded] = useState(false);
  const long = source.snippet.length > SNIPPET_PREVIEW_CHARS;
  const text =
    expanded || !long ? source.snippet : source.snippet.slice(0, SNIPPET_PREVIEW_CHARS).trimEnd() + "…";
  const pct = relevancePercent(source.score);

  return (
    <li style={{ borderRadius: "0.375rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-background)", padding: "0.625rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.75rem" }}>
        <span style={{ display: "inline-flex", height: "1rem", minWidth: "1rem", alignItems: "center", justifyContent: "center", borderRadius: "50%", border: "1px solid var(--cds-border-subtle)", padding: "0 0.25rem", fontSize: "0.625rem", fontWeight: 500 }}>
          {index + 1}
        </span>
        <SourceLink
          source={source}
          onSourceClick={onSourceClick}
          style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500, textDecoration: "none", color: "var(--cds-link-primary)" }}
        >
          {lbl.primary}
        </SourceLink>
        {lbl.secondary && (
          <span style={{ flexShrink: 0, color: "var(--cds-text-secondary)" }}>{lbl.secondary}</span>
        )}
        <span
          style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums", color: "var(--cds-text-secondary)" }}
          title={t("cosineDistanceTooltip", { distance: source.score.toFixed(4) })}
        >
          {t("percentRelevant", { pct })}
        </span>
      </div>
      <div style={{ marginTop: "0.375rem", height: "0.25rem", overflow: "hidden", borderRadius: "9999px", background: "var(--cds-layer-02)" }}>
        <div style={{ height: "100%", borderRadius: "9999px", background: "var(--cds-interactive)", width: `${pct}%` }} />
      </div>
      <p style={{ marginTop: "0.5rem", whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: "0.75rem", lineHeight: 1.6, color: "var(--cds-text-secondary)" }}>
        {text}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{ marginTop: "0.25rem", fontSize: "0.75rem", color: "var(--cds-link-primary)", background: "none", border: "none", cursor: "pointer", padding: 0 }}
        >
          {expanded ? t("showLess") : t("showMore")}
        </button>
      )}
      <p style={{ marginTop: "0.25rem", fontSize: "0.625rem", color: "var(--cds-text-secondary)" }}>
        {t("distance", { distance: source.score.toFixed(4) })}
      </p>
    </li>
  );
}

/** Retrieved chunks rendered per page (analyze mode can return up to 100). */
const CONTEXT_PAGE_SIZE = 10;

export function RetrievedContextPanel({
  sources,
  onSourceClick,
}: {
  sources: RagSource[];
  onSourceClick?: (source: RagSource) => void;
}) {
  const t = useTranslations("rag");
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(CONTEXT_PAGE_SIZE);
  if (sources.length === 0) return null;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)", background: "none", border: "none", cursor: "pointer", padding: 0 }}
      >
        <Chevron size={14} />
        <Document size={14} />
        {t("retrievedContextCount", { count: sources.length })}
      </button>
      {open && (
        <>
          <ul style={{ marginTop: "0.5rem", listStyle: "none", padding: 0, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {sources.slice(0, shown).map((s, i) => (
              <ChunkItem key={s.chunk_id} source={s} index={i} onSourceClick={onSourceClick} />
            ))}
          </ul>
          {shown < sources.length && (
            <button
              type="button"
              onClick={() => setShown((n) => n + CONTEXT_PAGE_SIZE)}
              style={{ marginTop: "0.5rem", fontSize: "0.75rem", color: "var(--cds-link-primary)", background: "none", border: "none", cursor: "pointer", padding: 0 }}
            >
              {t("showMoreContext", {
                count: Math.min(CONTEXT_PAGE_SIZE, sources.length - shown),
                remaining: sources.length - shown,
              })}
            </button>
          )}
        </>
      )}
    </div>
  );
}
