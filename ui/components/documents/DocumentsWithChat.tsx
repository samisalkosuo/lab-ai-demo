"use client";

/**
 * DocumentsWithChat — client wrapper for the /documents/[type] list page.
 */

import { useState, useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { usePersistentState } from "@/lib/usePersistentState";
import { useSessionUser } from "@/lib/session-user";
import { getActiveDocId } from "@/lib/session-store";
import Link from "next/link";
import { ChartBar, InProgress, Chat, Upload, Close, DocumentAdd } from "@carbon/icons-react";
import { Button } from "@carbon/react";
import { DocumentList, DEFAULT_FILTER } from "./DocumentList";
import type { FilterState } from "./FilterBar";
import type { DocumentTypeConfig } from "@/lib/documents/types";
import { RagChat, useRagChat } from "@/components/chat/RagChat";
import type { RagScope } from "@/lib/rag/types";
import { UploadToKnowledgeBaseDialog } from "@/components/knowledge-bases/UploadToKnowledgeBaseDialog";
import { useIngestion } from "@/lib/context/IngestionContext";

interface DocumentsWithChatProps {
  config: DocumentTypeConfig;
}

const SORT_VALUES = ["date_desc", "date_asc", "title_asc"];

/** Validate a filter restored from sessionStorage; reject anything malformed. */
function parseFilter(raw: unknown): FilterState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.text !== "string" || !SORT_VALUES.includes(r.sortBy as string)) return undefined;
  if (!r.fields || typeof r.fields !== "object") return undefined;
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.fields as Record<string, unknown>)) {
    if (typeof v === "string") fields[k] = v;
  }
  return { text: r.text, fields, sortBy: r.sortBy as FilterState["sortBy"] };
}

function parseBoolean(raw: unknown): boolean | undefined {
  return typeof raw === "boolean" ? raw : undefined;
}

export function DocumentsWithChat({ config }: DocumentsWithChatProps) {
  const t = useTranslations("documents");
  const tc = useTranslations("common");
  const tkb = useTranslations("knowledgeBases");
  const te = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const username = useSessionUser();
  const { isProcessing, onIngestionComplete, notifyUploadStarted } = useIngestion();
  // Custom KBs (loaded from the DB) carry their own name; seeded KBs use the i18n key.
  const typeLabel =
    config.name ?? tc(`knowledgeBases.${config.slug}` as Parameters<typeof tc>[0]);

  // If a single document was active in this knowledge base, restore it upon returning.
  useEffect(() => {
    if (!username) return;
    const activeDocId = getActiveDocId(username, config.slug);
    if (activeDocId) {
      router.replace(`/knowledge-bases/${config.slug}/${activeDocId}`);
    }
  }, [username, config.slug, router]);

  const [panelOpen, setPanelOpen] = usePersistentState<boolean>(
    `docs:${config.slug}:panel`,
    false,
    parseBoolean
  );
  const [filter, setFilter] = usePersistentState<FilterState>(
    `docs:${config.slug}:filter`,
    DEFAULT_FILTER,
    parseFilter
  );
  const [filteredCount, setFilteredCount] = useState<number>(0);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const chat = useRagChat(`rag:list:${config.slug}`);

  // Refresh the document list when a background ingestion job completes for this KB.
  useEffect(() => {
    return onIngestionComplete((job) => {
      if (job.kbId === config.id) {
        router.refresh();
      }
    });
  }, [onIngestionComplete, config.id, router]);

  const handleFilteredCountChange = useCallback((count: number) => {
    setFilteredCount(count);
  }, []);

  // Start a background job that generates one synthetic document (seeded KBs only).
  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setGenerateError("");
    try {
      const res = await fetch(`/api/knowledge-bases/${config.id}/generate`, { method: "POST" });
      if (res.status === 202) {
        await notifyUploadStarted("generationStarted");
        return;
      }
      const body = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setGenerateError(te("documentAlreadyProcessing"));
        return;
      }
      setGenerateError(body?.error ?? `HTTP ${res.status}`);
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  }

  // ── Derive scope from current filter state ───────────────────────────────
  const nonEmptyFilters = Object.fromEntries(
    Object.entries(filter.fields ?? {}).filter(([, v]) => v.trim() !== "")
  );
  const scope: RagScope = {
    category: config.storedCategory,
    ...(Object.keys(nonEmptyFilters).length > 0 ? { filters: nonEmptyFilters } : {}),
    ...(filter.text?.trim() ? { text: filter.text.trim() } : {}),
  };

  const filterParts = config.filterFields
    .filter((f) => nonEmptyFilters[f.key])
    .map((f) => {
      const labelKey = `filterFieldLabels.${config.slug}.${f.key}` as Parameters<typeof t>[0];
      const label = t.has(labelKey)
        ? t(labelKey)
        : f.key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
      return t("scopeFilterPart", { label, value: nonEmptyFilters[f.key] });
    });
  const scopeLabel = [
    typeLabel,
    ...filterParts,
    filter.text?.trim() ? t("scopeText", { text: filter.text.trim() }) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");

  const noDocsMatch = filteredCount === 0;

  return (
    <div style={{ padding: "1.5rem" }}>
      {/* Page header */}
      <div style={{ marginBottom: "1.5rem", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem" }}>
        <div>
          <h2 className="cds--productive-heading-04">{typeLabel}</h2>
          <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.25rem" }}>
            {t("browseDescription", { label: typeLabel.toLocaleLowerCase(locale) })}
          </p>
        </div>
        <div style={{ display: "flex", flexShrink: 0, alignItems: "center", gap: "0.5rem" }}>
          <Link
            href={`/knowledge-bases/${config.slug}/stats`}
            style={{ textDecoration: "none" }}
          >
            <Button kind="secondary" size="sm" renderIcon={ChartBar}>
              {t("statsLink")}
            </Button>
          </Link>
          {config.isSeeded && (
            isProcessing || generating ? (
              <Button
                disabled
                kind="secondary"
                size="sm"
                renderIcon={InProgress}
                title={tkb("documentInProcessTooltip")}
              >
                {tkb("documentInProcess")}
              </Button>
            ) : (
              <Button
                kind="secondary"
                size="sm"
                renderIcon={DocumentAdd}
                onClick={handleGenerate}
              >
                {tkb("generateDocument")}
              </Button>
            )
          )}
          {!config.isSeeded && (
            isProcessing ? (
              <Button
                disabled
                kind="secondary"
                size="sm"
                renderIcon={InProgress}
                title={tkb("documentInProcessTooltip")}
              >
                {tkb("documentInProcess")}
              </Button>
            ) : (
              <Button
                kind="secondary"
                size="sm"
                renderIcon={Upload}
                onClick={() => setUploadOpen(true)}
              >
                {tkb("uploadDocument")}
              </Button>
            )
          )}
          <Button
            kind={panelOpen ? "primary" : "secondary"}
            size="sm"
            renderIcon={Chat}
            onClick={() => setPanelOpen((v) => !v)}
            aria-pressed={panelOpen}
          >
            {t("chatButton")}
          </Button>
        </div>
      </div>

      {generateError && (
        <p
          role="alert"
          style={{ marginBottom: "1rem", fontSize: "0.75rem", color: "var(--cds-support-error)" }}
        >
          {generateError}
        </p>
      )}

      {/* Body: filter bar on top, then grid (+ optional chat side panel below the filters) */}
      <DocumentList
        config={config}
        filter={filter}
        onFilterChange={setFilter}
        onFilteredCountChange={handleFilteredCountChange}
        sidePanel={
          panelOpen ? (
          <div style={{ width: "380px", maxWidth: "38%", minWidth: "320px", flexShrink: 0, position: "sticky", top: "4rem", display: "flex", flexDirection: "column" }}>
            {/* Panel header */}
            <div style={{ marginBottom: "0.5rem", display: "flex", alignItems: "center", gap: "0.5rem", borderRadius: "0.25rem 0.25rem 0 0", border: "1px solid var(--cds-border-subtle)", borderBottom: "none", background: "var(--cds-layer-01)", padding: "0.5rem 0.75rem" }}>
              <Chat size={16} style={{ flexShrink: 0, color: "var(--cds-text-secondary)" }} />
              <span style={{ fontSize: "0.875rem", fontWeight: 500 }}>{t("chatButton")}</span>
              <span style={{ margin: "0 0.25rem", color: "var(--cds-text-secondary)", opacity: 0.4 }}>·</span>
              <span
                style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}
                title={scopeLabel}
              >
                {scopeLabel}
              </span>
              <span style={{ marginLeft: "auto", flexShrink: 0, fontSize: "0.75rem", color: "var(--cds-text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                {t("docCountShort", { count: filteredCount })}
              </span>
              <Button
                kind="ghost"
                size="sm"
                hasIconOnly
                renderIcon={Close}
                iconDescription={t("closeChatPanel")}
                onClick={() => setPanelOpen(false)}
              />
            </div>

            {/* RagChat view */}
            <div
              style={{
                borderRadius: "0 0 0.25rem 0.25rem",
                border: "1px solid var(--cds-border-subtle)",
                background: "var(--cds-background)",
                height: "calc(100vh - 12rem)",
              }}
            >
              {noDocsMatch ? (
                <div style={{ display: "flex", height: "100%", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "0.5rem", padding: "1.5rem", textAlign: "center", fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
                  <Chat size={32} style={{ opacity: 0.2 }} />
                  <p>{t("noMatchFilters")}</p>
                  <p style={{ fontSize: "0.75rem" }}>{t("adjustFilters")}</p>
                </div>
              ) : (
                <RagChat
                  chat={chat}
                  scope={scope}
                  scopeLabel={scopeLabel}
                  scopeCount={filteredCount}
                  documentTypeSlug={config.slug}
                  className="h-full"
                />
              )}
            </div>
          </div>
          ) : undefined
        }
      />

      {!config.isSeeded && (
        <UploadToKnowledgeBaseDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          kbId={config.id}
          kbName={config.name ?? config.slug}
        />
      )}
    </div>
  );
}
