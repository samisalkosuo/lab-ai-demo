"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Checkmark, Copy, InProgress, Chat, Close } from "@carbon/icons-react";
import { Tabs, TabList, Tab, TabPanels, TabPanel, Tag, SkeletonText, Button } from "@carbon/react";
import { DocumentDetailHeader } from "./DocumentDetailHeader";
import { MetadataTable } from "./MetadataTable";
import { ChunkViewer } from "./ChunkViewer";
import { PdfViewerLazy, type PdfTarget } from "./PdfViewerLazy";
import { RagChat, useRagChat } from "@/components/chat/RagChat";
import { RagMarkdown } from "@/components/chat/rag/RagMarkdown";
import { useModelSelector } from "@/lib/context/ModelContext";
import { usePersistentState } from "@/lib/usePersistentState";
import { useSessionUser } from "@/lib/session-user";
import { setActiveDocId } from "@/lib/session-store";
import { locales } from "@/i18n/config";
import type { RagSource } from "@/lib/rag/types";
import type { Document, Chunk, DocumentTypeConfig } from "@/lib/documents/types";
import styles from "./DocumentDetail.module.scss";

interface DocumentDetailProps {
  doc: Document;
  config: DocumentTypeConfig;
  fileUrl?: string;
  /** From the `?chunk=` URL parameter: jump to this chunk once the chunks have loaded (PDFs). */
  initialChunkId?: string;
}

function isPdfDocument(d: Document): boolean {
  return d.mime_type === "application/pdf" || (d.filename ?? "").toLowerCase().endsWith(".pdf");
}

export function DocumentDetail({ doc, config, fileUrl, initialChunkId }: DocumentDetailProps) {
  const t = useTranslations("documents");
  const tCommon = useTranslations("common");
  const { selectedModel } = useModelSelector();
  const username = useSessionUser();

  // Remember active document in sessionStorage so returning to the KB restores this view
  useEffect(() => {
    if (username && config.slug && doc.document_id) {
      setActiveDocId(username, config.slug, doc.document_id);
    }
  }, [username, config.slug, doc.document_id]);

  // If user uses browser back/forward history navigation, clear activeDocId
  // so returning to the list view doesn't immediately bounce back into the document.
  useEffect(() => {
    const handlePopState = () => {
      if (username && config.slug) {
        setActiveDocId(username, config.slug, null);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [username, config.slug]);

  // Persistent chat panel open state
  const [chatOpen, setChatOpen] = usePersistentState<boolean>(
    `doc:${doc.document_id}:chatPanel`,
    false,
    (raw) => (typeof raw === "boolean" ? raw : undefined)
  );

  // Hoist chat state so the conversation survives toggling chat panel
  const chat = useRagChat(`rag:doc:${doc.document_id}`);

  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(true);
  const [chunkError, setChunkError] = useState<string | null>(null);

  const [fullDoc, setFullDoc] = useState<Document>(doc);
  const [loadingMeta, setLoadingMeta] = useState(true);

  // PDFs are rendered by the PDF viewer (it fetches the file itself), so no text fetch.
  const docIsPdf = isPdfDocument(doc);
  const isPdf = isPdfDocument(fullDoc);

  // File content state
  const [fileText, setFileText] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(!docIsPdf);
  const [fileError, setFileError] = useState<string | null>(null);

  // PDF viewer target (page + chunk text to highlight). Written by the Chunks tab,
  // the document's Chat panel and the `?chunk=` URL parameter.
  const [pdfTarget, setPdfTarget] = useState<PdfTarget | null>(null);

  // Main tabs state — persisted in sessionStorage for the session
  const [selectedTab, setSelectedTab] = usePersistentState<string>(
    `doc:${doc.document_id}:tab`,
    "content",
    (raw) => (typeof raw === "string" && raw.trim().length > 0 && raw !== "chat" ? raw : undefined)
  );

  // viewMode: "raw" | "rendered" | <locale code> — persisted in sessionStorage for the session
  const [viewMode, setViewMode] = usePersistentState<string>(
    `doc:${doc.document_id}:viewMode`,
    "raw",
    (raw) => (typeof raw === "string" && raw.trim().length > 0 ? raw : undefined)
  );

  // Translations cache — persisted in sessionStorage for the session
  const [translations, setTranslations] = usePersistentState<Record<string, string>>(
    `doc:${doc.document_id}:translations`,
    {},
    (raw) => {
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        return raw as Record<string, string>;
      }
      return undefined;
    }
  );
  const [translating, setTranslating] = useState<string | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);

  // Clear translation cache ONLY when the selected model actually changes
  // (ignoring initial hydration when prevModelRef was null).
  const prevModelRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedModel) return;
    if (prevModelRef.current !== null && prevModelRef.current !== selectedModel) {
      setTranslations({});
      setViewMode((prev) => (prev !== "raw" && prev !== "rendered" ? "raw" : prev));
      setTranslateError(null);
    }
    prevModelRef.current = selectedModel;
  }, [selectedModel, setTranslations, setViewMode]);

  // Copy button state
  const [copied, setCopied] = useState(false);

  // Fetch enriched single-document metadata
  useEffect(() => {
    fetch(`/api/documents/${doc.document_id}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: Document) => setFullDoc(data))
      .catch(() => {
        // fallback to the already-loaded doc if the endpoint fails
        setFullDoc(doc);
      })
      .finally(() => setLoadingMeta(false));
  }, [doc.document_id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetch(`/api/documents/${doc.document_id}/chunks`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: Chunk[]) => setChunks(data))
      .catch((e) => setChunkError(String(e)))
      .finally(() => setLoadingChunks(false));
  }, [doc.document_id]);

  // Fetch the original file for the Content tab
  useEffect(() => {
    if (docIsPdf) return;
    fetch(`/api/documents/${doc.document_id}/file`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((text) => setFileText(text))
      .catch((e) => setFileError(String(e)))
      .finally(() => setLoadingFile(false));
  }, [doc.document_id, docIsPdf]);

  // ── PDF navigation ────────────────────────────────────────────────────────

  const showInPdf = useCallback(
    (pages: number[] | undefined, chunkId: string | undefined, text: string | undefined) => {
      if (!pages || pages.length === 0) return;
      setPdfTarget((prev) => ({
        page: Math.min(...pages),
        pages,
        chunkId,
        text,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      setSelectedTab("content");
    },
    [setSelectedTab]
  );

  const goToChunk = useCallback(
    (chunk: Chunk) => showInPdf(chunk.pages, chunk.chunk_id ?? chunk.id, chunk.content),
    [showInPdf]
  );

  // Source clicked in this document's Chat panel: jump in place (no navigation).
  const goToSource = useCallback(
    (source: RagSource) => {
      const chunk = chunks.find((c) => (c.chunk_id ?? c.id) === source.chunk_id);
      if (chunk) goToChunk(chunk);
      else showInPdf(source.pages, source.chunk_id, source.snippet);
    },
    [chunks, goToChunk, showInPdf]
  );

  // `?chunk=<id>` deep link: handled once, as soon as the chunks are available.
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);
  if (!deepLinkHandled && initialChunkId && !loadingChunks) {
    setDeepLinkHandled(true);
    const chunk = chunks.find((c) => (c.chunk_id ?? c.id) === initialChunkId);
    if (chunk && docIsPdf) goToChunk(chunk);
  }

  // ── Translation handler ───────────────────────────────────────────────────

  const handleTranslate = useCallback(
    async (localeCode: string) => {
      // If already cached, just switch the view
      if (translations[localeCode]) {
        setTranslateError(null);
        setViewMode(localeCode);
        return;
      }

      setTranslating(localeCode);
      setTranslateError(null);
      setViewMode(localeCode);

      try {
        const res = await fetch(`/api/documents/${doc.document_id}/translate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetLanguage: localeCode,
            ...(selectedModel ? { model: selectedModel } : {}),
          }),
        });

        const data = await res.json();

        if (!res.ok) {
          setTranslateError(data?.error ?? t("translationError", { error: String(res.status) }));
          setViewMode("raw");
        } else {
          setTranslations((prev) => ({ ...prev, [localeCode]: data.content as string }));
        }
      } catch (err) {
        setTranslateError(t("translationError", { error: String(err) }));
        setViewMode("raw");
      } finally {
        setTranslating(null);
      }
    },
    [doc.document_id, selectedModel, translations, setTranslations, setViewMode, t]
  );

  // ── Copy handler ──────────────────────────────────────────────────────────

  const handleCopy = useCallback(() => {
    let text: string | null = null;
    if (viewMode === "raw") {
      text = fileText;
    } else if (viewMode === "rendered") {
      text = fileText;
    } else {
      text = translations[viewMode] ?? null;
    }
    if (text == null) return;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [viewMode, fileText, translations]);

  // ── Metadata groups ──────────────────────────────────────────────────────────

  // 1. System / chunk fields
  const systemMeta: Record<string, unknown> = {
    document_id: fullDoc.document_id,
    filename: fullDoc.filename,
    category: fullDoc.category,
    chunk_count: fullDoc.chunk_count,
    created_at: fullDoc.created_at,
  };

  // 2. File metadata (DOCUMENT_FILES)
  const fileMeta: Record<string, unknown> = {};
  if (fullDoc.mime_type)         fileMeta.mime_type        = fullDoc.mime_type;
  if (fullDoc.file_size != null) fileMeta.file_size        = fullDoc.file_size;
  if (fullDoc.file_created_at)   fileMeta.file_created_at  = fullDoc.file_created_at;

  // 3. Typed document metadata (DOC_* table)
  const typedMeta = (fullDoc.typed_metadata ?? {}) as Record<string, unknown>;

  const hasFileMeta  = Object.keys(fileMeta).length > 0;
  const hasTypedMeta = Object.keys(typedMeta).length > 0;

  // Map tab string to Carbon Tabs index
  const TAB_KEYS = ["content", "metadata", "chunks"];
  const tabIndex = TAB_KEYS.indexOf(selectedTab ?? "content");

  const resolvedFileUrl = fileUrl ?? `/api/documents/${doc.document_id}/file`;

  return (
    <div className={styles.container}>
      <DocumentDetailHeader
        doc={fullDoc}
        config={config}
        fileUrl={resolvedFileUrl}
        chatOpen={chatOpen}
        onToggleChat={() => setChatOpen(!chatOpen)}
      />

      <div className={styles.detailAndPanel}>
        <div className={styles.mainContent}>
          {/* Summary strip */}
          <div className={styles.summaryStrip}>
            <Tag type="blue">{fullDoc.category}</Tag>
            <Tag type="cool-gray">
              {t("chunks", { count: fullDoc.chunk_count ?? chunks.length })}
            </Tag>
            {fullDoc.filename && (
              <span className={styles.filename}>{fullDoc.filename}</span>
            )}
          </div>

          {fullDoc.summary && (
            <p className={styles.summaryText}>
              {fullDoc.summary}
            </p>
          )}

          <Tabs
            selectedIndex={tabIndex >= 0 ? tabIndex : 0}
            onChange={({ selectedIndex }: { selectedIndex: number }) =>
              setSelectedTab(TAB_KEYS[selectedIndex] ?? "content")
            }
          >
            <TabList aria-label={t("tabContent")}>
              <Tab>{t("tabContent")}</Tab>
              <Tab>{t("tabMetadata")}</Tab>
              <Tab>
                {chunks.length > 0
                  ? t("tabChunksCount", { count: chunks.length })
                  : t("tabChunks")}
              </Tab>
            </TabList>
            <TabPanels>
              {/* ── Content ── */}
              <TabPanel style={{ marginTop: "1rem" }}>
                {loadingFile ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                    {Array.from({ length: 4 }).map((_, i) => (
                      <SkeletonText key={i} />
                    ))}
                  </div>
                ) : fileError ? (
                  <p style={{ fontSize: "0.875rem", color: "var(--cds-support-error)" }}>
                    {t("failedToLoadFile", { error: fileError })}
                  </p>
                ) : (() => {
                  if (isPdf) {
                    return (
                      <PdfViewerLazy
                        documentId={doc.document_id}
                        target={pdfTarget}
                        onClearHighlight={() =>
                          setPdfTarget((prev) =>
                            prev ? { ...prev, chunkId: undefined, text: undefined } : prev
                          )
                        }
                      />
                    );
                  }

                  const mime = fullDoc.mime_type ?? "";
                  const isText = !mime || mime.startsWith("text/");
                  const filename = fullDoc.filename ?? "";
                  const isMarkdown =
                    mime === "text/markdown" ||
                    mime === "text/x-markdown" ||
                    filename.endsWith(".md") ||
                    filename.endsWith(".markdown");

                  if (!isText && !isMarkdown) {
                    return (
                      <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
                        {t("cannotViewMimeType", { mimeType: mime || "unknown" })}
                      </p>
                    );
                  }

                  const isLocaleView = viewMode !== "raw" && viewMode !== "rendered";
                  const canCopy =
                    (viewMode === "raw" || viewMode === "rendered") && fileText
                      ? true
                      : isLocaleView && !!translations[viewMode];

                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                      {/* ── View mode toggle bar ── */}
                      <div className={styles.viewModeBar}>
                        {/* Raw button */}
                        <button
                          type="button"
                          onClick={() => setViewMode("raw")}
                          className={`${styles.modeButton} ${viewMode === "raw" ? styles.active : ""}`}
                        >
                          {t("viewRaw")}
                        </button>

                        {/* Rendered button (Markdown only) */}
                        {isMarkdown && (
                          <button
                            type="button"
                            onClick={() => setViewMode("rendered")}
                            className={`${styles.modeButton} ${viewMode === "rendered" ? styles.active : ""}`}
                          >
                            {t("viewRendered")}
                          </button>
                        )}

                        {/* Translations label + language buttons */}
                        <span className={styles.translationsLabel}>
                          {t("translations")}
                        </span>
                        {locales.map((locale) => {
                          const isActive = viewMode === locale.code;
                          const isLoading = translating === locale.code;
                          return (
                            <button
                              type="button"
                              key={locale.code}
                              onClick={() => handleTranslate(locale.code)}
                              disabled={isLoading}
                              aria-label={t("viewTranslation", { language: locale.nativeName })}
                              className={`${styles.modeButton} ${isActive ? styles.active : ""}`}
                              style={{ opacity: isLoading ? 0.6 : 1 }}
                            >
                              {isLoading && <InProgress size={12} />}
                              {locale.nativeName}
                            </button>
                          );
                        })}
                      </div>

                      {/* ── Content area ── */}
                      <div style={{ position: "relative" }}>
                        <div className={styles.contentScrollArea}>
                          {/* Translation loading skeleton */}
                          {isLocaleView && translating === viewMode ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                              {Array.from({ length: 6 }).map((_, i) => (
                                <SkeletonText key={i} />
                              ))}
                            </div>
                          ) : isLocaleView && translateError ? (
                            <p style={{ fontSize: "0.875rem", color: "var(--cds-support-error)" }}>{translateError}</p>
                          ) : isLocaleView && translations[viewMode] ? (
                            isMarkdown ? (
                              <RagMarkdown text={translations[viewMode]} />
                            ) : (
                              <pre style={{ fontSize: "0.875rem", whiteSpace: "pre-wrap", fontFamily: "inherit", lineHeight: 1.6 }}>
                                {translations[viewMode]}
                              </pre>
                            )
                          ) : isMarkdown && viewMode === "rendered" ? (
                            <RagMarkdown text={fileText ?? ""} />
                          ) : (
                            <pre style={{ fontSize: "0.875rem", whiteSpace: "pre-wrap", fontFamily: "inherit", lineHeight: 1.6 }}>
                              {fileText}
                            </pre>
                          )}
                        </div>

                        {/* Copy button — top-right */}
                        {canCopy && (
                          <div style={{ position: "absolute", top: "0.5rem", right: "1rem" }}>
                            <Button
                              kind="ghost"
                              size="sm"
                              hasIconOnly
                              renderIcon={copied ? Checkmark : Copy}
                              iconDescription={copied ? tCommon("copied") : tCommon("copy")}
                              onClick={handleCopy}
                            />
                          </div>
                        )}
                      </div>

                      {/* Translation error banner (shown outside scroll area) */}
                      {translateError && !isLocaleView && (
                        <p style={{ fontSize: "0.75rem", color: "var(--cds-support-error)" }}>{translateError}</p>
                      )}
                    </div>
                  );
                })()}
              </TabPanel>

              {/* ── Metadata ── */}
              <TabPanel style={{ marginTop: "1rem" }}>
                {loadingMeta ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                    {Array.from({ length: 3 }).map((_, i) => (
                      <SkeletonText key={i} paragraph lineCount={4} />
                    ))}
                  </div>
                ) : (
                  <div className={styles.metadataSections}>
                    {/* Content metadata — from the typed DOC_* table */}
                    {hasTypedMeta && (
                      <div>
                        <h4 className={`cds--productive-heading-02 ${styles.metadataHeading}`}>{t("contentMetadata")}</h4>
                        <MetadataTable
                          metadata={typedMeta}
                          priorityKeys={config.summaryFields.map((f) => f.key)}
                        />
                      </div>
                    )}

                    {/* File metadata — from DOCUMENT_FILES */}
                    {hasFileMeta && (
                      <div>
                        <h4 className={`cds--productive-heading-02 ${styles.metadataHeading}`}>{t("fileMetadata")}</h4>
                        <MetadataTable metadata={fileMeta} />
                      </div>
                    )}

                    {/* System fields — from DOCUMENT_CHUNKS */}
                    <div>
                      <h4 className={`cds--productive-heading-02 ${styles.metadataHeading}`}>{t("systemFields")}</h4>
                      <MetadataTable metadata={systemMeta} />
                    </div>
                  </div>
                )}
              </TabPanel>

              {/* ── Chunks ── */}
              <TabPanel style={{ marginTop: "1rem" }}>
                {loadingChunks ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                    {Array.from({ length: 3 }).map((_, i) => (
                      <SkeletonText key={i} paragraph lineCount={4} />
                    ))}
                  </div>
                ) : chunkError ? (
                  <p style={{ fontSize: "0.875rem", color: "var(--cds-support-error)" }}>
                    {t("failedToLoadChunks", { error: chunkError })}
                  </p>
                ) : (
                  <div style={{ height: "60vh", overflowY: "auto" }}>
                    <ChunkViewer chunks={chunks} onShowInPdf={isPdf ? goToChunk : undefined} />
                  </div>
                )}
              </TabPanel>
            </TabPanels>
          </Tabs>
        </div>

        {/* ── Side-by-side Chat panel ── */}
        {chatOpen && (
          <aside className={styles.sidePanelContainer} aria-label={t("tabChat")}>
            <div className={styles.panelCard}>
              <div className={styles.panelHeader}>
                <div className={styles.panelTitle}>
                  <Chat size={16} />
                  <span>{t("tabChat")}</span>
                </div>
                <Button
                  kind="ghost"
                  size="sm"
                  hasIconOnly
                  renderIcon={Close}
                  iconDescription={t("closeChatPanel")}
                  onClick={() => setChatOpen(false)}
                />
              </div>
              <div className={styles.panelBody}>
                <RagChat
                  chat={chat}
                  scope={{ documentId: doc.document_id, category: config.storedCategory }}
                  scopeLabel={t("thisDocument")}
                  documentTypeSlug={config.slug}
                  onSourceClick={isPdf ? goToSource : undefined}
                />
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
