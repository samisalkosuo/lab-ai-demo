"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  Button,
  InlineLoading,
  Select,
  SelectItem,
  SkeletonText,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Tag,
} from "@carbon/react";
import { Checkmark, Copy, Download, Close, Translate } from "@carbon/icons-react";
import { PdfViewerLazy, type PdfTarget } from "@/components/documents/PdfViewerLazy";
import { RagMarkdown } from "@/components/chat/rag/RagMarkdown";
import { locales } from "@/i18n/config";
import { useModelSelector } from "@/lib/context/ModelContext";
import { useSessionUser } from "@/lib/session-user";
import {
  getExploreCachedLanguages,
  getExploreTranslation,
  setExploreTranslation,
} from "@/lib/explore/translation-state";
import type { ExploreDocument, ExploreNavTarget } from "@/lib/explore/types";
import styles from "./ExplorePage.module.scss";

interface ExploreDocumentViewProps {
  doc: ExploreDocument;
  onClose: () => void;
  /**
   * Set when the user clicks a source in the chat. A PDF source with pages opens the Original
   * tab at that page; any other source opens the Content tab at its heading.
   */
  navTarget?: ExploreNavTarget | null;
  onMarkdownLoaded?: (markdown: string) => void;
}

function formatBytes(bytes: number, format: ReturnType<typeof useFormatter>): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    return `${format.number(Math.round(bytes / 102.4) / 10, { maximumFractionDigits: 1 })} KB`;
  }
  return `${format.number(Math.round(bytes / (102.4 * 1024)) / 10, { maximumFractionDigits: 1 })} MB`;
}

function isPdf(doc: ExploreDocument): boolean {
  return doc.mime_type === "application/pdf" || doc.filename.toLowerCase().endsWith(".pdf");
}

function isMarkdown(doc: ExploreDocument): boolean {
  const mime = doc.mime_type.toLowerCase();
  const name = doc.filename.toLowerCase();
  return mime === "text/markdown" || mime === "text/x-markdown" || name.endsWith(".md");
}

function isDocumentLanguage(docLang: string | null | undefined, localeCode: string): boolean {
  if (!docLang || !docLang.trim()) return false;
  const dl = docLang.trim().toLowerCase();
  const lc = localeCode.toLowerCase();
  return dl === lc || dl.startsWith(`${lc}-`) || dl.startsWith(`${lc}_`);
}

/** Compare headings and text regardless of markdown markers, case and spacing. */
function normalizeText(s: string): string {
  return s.replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Find the element in the rendered markdown that a source points to. The start of the chunk
 * text is matched first: it is exact for Markdown and text files, whose chunk headings list every
 * heading seen so far, not just the chunk's own. Otherwise (for example PDF text that was
 * reformatted when converted) the heading path is followed in order, so repeated titles resolve
 * to the right section, and the last heading found is used.
 */
function findContentElement(root: HTMLElement, target: ExploreNavTarget): HTMLElement | null {
  const firstLine = target.text.split(/\r?\n/).map(normalizeText).find(Boolean) ?? "";
  const start = firstLine.slice(0, 60);
  if (start) {
    const blocks = Array.from(root.querySelectorAll<HTMLElement>("p, li"));
    const block = blocks.find((el) => normalizeText(el.textContent ?? "").includes(start));
    if (block) return block;
  }

  const headingEls = Array.from(root.querySelectorAll<HTMLElement>("[data-md-heading]"));
  let found: HTMLElement | null = null;
  let from = 0;
  for (const heading of target.headings) {
    const wanted = normalizeText(heading);
    const idx = headingEls.findIndex(
      (el, i) => i >= from && normalizeText(el.textContent ?? "") === wanted
    );
    if (idx === -1) continue;
    found = headingEls[idx];
    from = idx + 1;
  }
  return found;
}

export function ExploreDocumentView({
  doc,
  onClose,
  navTarget = null,
  onMarkdownLoaded,
}: ExploreDocumentViewProps) {
  const t = useTranslations("explore");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const username = useSessionUser();
  const { selectedModel } = useModelSelector();

  const docIsPdf = isPdf(doc);
  const docIsMd = isMarkdown(doc);
  const docTypeLabel = docIsPdf ? "PDF" : docIsMd ? "MD" : "TXT";
  const tagType = docIsPdf ? "blue" : docIsMd ? "teal" : "cool-gray";

  const [selectedTabIndex, setSelectedTabIndex] = useState(0);
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [loadingMarkdown, setLoadingMarkdown] = useState(true);
  const [markdownError, setMarkdownError] = useState<string | null>(null);
  const [copiedTab, setCopiedTab] = useState<string | null>(null);

  // ── Translation tabs state ────────────────────────────────────────────────
  const [openTranslationLangs, setOpenTranslationLangs] = useState<string[]>([]);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translatingLangs, setTranslatingLangs] = useState<Record<string, boolean>>({});
  const [translationErrors, setTranslationErrors] = useState<Record<string, string | null>>({});
  const abortControllers = useRef<Record<string, AbortController>>({});

  // Restore cached translations from sessionStorage once username is available
  const restoredRef = useRef(false);
  useEffect(() => {
    if (!username || restoredRef.current) return;
    restoredRef.current = true;
    const cachedLangs = getExploreCachedLanguages(username, doc.document_id);
    if (cachedLangs.length > 0) {
      const loadedTranslations: Record<string, string> = {};
      for (const lang of cachedLangs) {
        const text = getExploreTranslation(username, doc.document_id, lang);
        if (text) loadedTranslations[lang] = text;
      }
      setTranslations((prev) => ({ ...loadedTranslations, ...prev }));
      setOpenTranslationLangs((prev) => {
        const combined = [...prev];
        for (const lang of cachedLangs) {
          if (!combined.includes(lang)) combined.push(lang);
        }
        return combined;
      });
    }
  }, [username, doc.document_id]);

  // Clean up running abort controllers on unmount
  useEffect(() => {
    const controllers = abortControllers.current;
    return () => {
      for (const ctrl of Object.values(controllers)) {
        ctrl.abort();
      }
    };
  }, []);

  // ── Navigation requested by a chat source ──────────────────────────────────
  const contentTabIndex = docIsPdf ? 1 : 0;
  const contentBodyRef = useRef<HTMLDivElement>(null);
  const scrolledNonce = useRef(0);
  const [seenNonce, setSeenNonce] = useState(0);
  const [pdfTarget, setPdfTarget] = useState<PdfTarget | null>(null);
  const [contentTarget, setContentTarget] = useState<ExploreNavTarget | null>(null);

  if (navTarget && navTarget.documentId === doc.document_id && navTarget.nonce !== seenNonce) {
    setSeenNonce(navTarget.nonce);
    if (docIsPdf && navTarget.pages.length > 0) {
      setPdfTarget({
        page: Math.min(...navTarget.pages),
        pages: navTarget.pages,
        chunkId: navTarget.chunkId,
        text: navTarget.text,
        nonce: navTarget.nonce,
      });
      setSelectedTabIndex(0);
    } else {
      setContentTarget(navTarget);
      setSelectedTabIndex(contentTabIndex);
    }
  }

  // Scroll once the Content tab is visible and its markdown rendered.
  useEffect(() => {
    if (!contentTarget || contentTarget.nonce === scrolledNonce.current) return;
    if (loadingMarkdown || markdownError || selectedTabIndex !== contentTabIndex) return;
    scrolledNonce.current = contentTarget.nonce;
    const el = contentBodyRef.current && findContentElement(contentBodyRef.current, contentTarget);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add(styles.sourceFlash);
    const timer = window.setTimeout(() => el.classList.remove(styles.sourceFlash), 2000);
    return () => window.clearTimeout(timer);
  }, [contentTarget, loadingMarkdown, markdownError, selectedTabIndex, contentTabIndex]);

  // Fetch markdown content whenever documentId changes
  useEffect(() => {
    let cancelled = false;

    async function fetchMarkdown() {
      setLoadingMarkdown(true);
      setMarkdownError(null);
      try {
        const res = await fetch(`/api/explore/documents/${encodeURIComponent(doc.document_id)}/markdown`);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        const data: { markdown: string } = await res.json();
        if (!cancelled) {
          setMarkdown(data.markdown);
          onMarkdownLoaded?.(data.markdown);
        }
      } catch (err) {
        if (!cancelled) {
          setMarkdownError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setLoadingMarkdown(false);
        }
      }
    }

    void fetchMarkdown();

    return () => {
      cancelled = true;
    };
  }, [doc.document_id, onMarkdownLoaded]);

  // ── Translation trigger ───────────────────────────────────────────────────
  const triggerTranslation = useCallback(
    async (targetLang: string) => {
      if (translations[targetLang]) return;
      if (username) {
        const cached = getExploreTranslation(username, doc.document_id, targetLang);
        if (cached) {
          setTranslations((prev) => ({ ...prev, [targetLang]: cached }));
          return;
        }
      }

      if (!markdown) return;

      abortControllers.current[targetLang]?.abort();
      const controller = new AbortController();
      abortControllers.current[targetLang] = controller;

      setTranslatingLangs((prev) => ({ ...prev, [targetLang]: true }));
      setTranslationErrors((prev) => ({ ...prev, [targetLang]: null }));

      try {
        const res = await fetch("/api/explore/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: markdown,
            targetLanguage: targetLang,
            sourceLanguage: "auto",
            ...(selectedModel ? { model: selectedModel } : {}),
          }),
          signal: controller.signal,
        });

        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          setTranslationErrors((prev) => ({
            ...prev,
            [targetLang]: data?.error ?? `HTTP ${res.status}`,
          }));
        } else if (typeof data.content === "string") {
          const content = data.content;
          setTranslations((prev) => ({ ...prev, [targetLang]: content }));
          if (username) {
            setExploreTranslation(username, doc.document_id, targetLang, content);
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          setTranslationErrors((prev) => ({
            ...prev,
            [targetLang]: t("translationCancelled"),
          }));
        } else {
          setTranslationErrors((prev) => ({
            ...prev,
            [targetLang]: err instanceof Error ? err.message : String(err),
          }));
        }
      } finally {
        delete abortControllers.current[targetLang];
        setTranslatingLangs((prev) => ({ ...prev, [targetLang]: false }));
      }
    },
    [translations, username, doc.document_id, markdown, selectedModel, t]
  );

  const handleAddTranslationTab = useCallback(
    (langCode: string) => {
      if (!openTranslationLangs.includes(langCode)) {
        const newLangs = [...openTranslationLangs, langCode];
        setOpenTranslationLangs(newLangs);
        const newTabIndex = (docIsPdf ? 2 : 1) + openTranslationLangs.length;
        setSelectedTabIndex(newTabIndex);
        void triggerTranslation(langCode);
      } else {
        const existingIdx = openTranslationLangs.indexOf(langCode);
        setSelectedTabIndex((docIsPdf ? 2 : 1) + existingIdx);
      }
    },
    [openTranslationLangs, docIsPdf, triggerTranslation]
  );

  const handleCancelTranslation = useCallback((langCode: string) => {
    abortControllers.current[langCode]?.abort();
  }, []);

  const handleCloseTranslationTab = useCallback(
    (langCode: string) => {
      abortControllers.current[langCode]?.abort();
      delete abortControllers.current[langCode];

      const closedIdx = openTranslationLangs.indexOf(langCode);
      if (closedIdx === -1) return;

      const tabPos = (docIsPdf ? 2 : 1) + closedIdx;
      const newLangs = openTranslationLangs.filter((l) => l !== langCode);
      setOpenTranslationLangs(newLangs);

      if (selectedTabIndex === tabPos) {
        setSelectedTabIndex(contentTabIndex);
      } else if (selectedTabIndex > tabPos) {
        setSelectedTabIndex((prev) => prev - 1);
      }
    },
    [openTranslationLangs, docIsPdf, selectedTabIndex, contentTabIndex]
  );

  const handleCopy = useCallback(
    (key: string, text: string | null) => {
      if (!text) return;
      navigator.clipboard.writeText(text);
      setCopiedTab(key);
      setTimeout(() => setCopiedTab((prev) => (prev === key ? null : prev)), 2000);
    },
    []
  );

  const handleDownload = useCallback(() => {
    if (!markdown) return;
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const baseName = doc.filename.replace(/\.[^/.]+$/, "");
    a.download = `${baseName || "document"}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [markdown, doc.filename]);

  const handleDownloadTranslation = useCallback(
    (langCode: string) => {
      const text = translations[langCode];
      if (!text) return;
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const baseName = doc.filename.replace(/\.[^/.]+$/, "");
      a.download = `${baseName || "document"}_${langCode}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },
    [translations, doc.filename]
  );

  const availableLocales = locales.filter(
    (locale) =>
      !isDocumentLanguage(doc.language, locale.code) &&
      !openTranslationLangs.includes(locale.code)
  );

  const fileUrl = `/api/explore/documents/${encodeURIComponent(doc.document_id)}/file`;

  // ── Build dynamic tabs & panels with no false children ─────────────────────
  const tabElements: React.ReactNode[] = [];
  const panelElements: React.ReactNode[] = [];

  if (docIsPdf) {
    tabElements.push(<Tab key="original">{t("tabOriginal")}</Tab>);
    panelElements.push(
      <TabPanel key="original" className={styles.tabPanel}>
        <PdfViewerLazy
          documentId={doc.document_id}
          fileUrl={fileUrl}
          target={pdfTarget}
          onClearHighlight={() =>
            setPdfTarget((prev) =>
              prev ? { ...prev, chunkId: undefined, text: undefined } : prev
            )
          }
        />
      </TabPanel>
    );
  }

  tabElements.push(<Tab key="content">{t("tabContent")}</Tab>);
  panelElements.push(
    <TabPanel key="content" className={styles.tabPanel}>
      <div className={styles.contentTabContainer}>
        <div className={styles.contentToolbar}>
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            renderIcon={copiedTab === "content" ? Checkmark : Copy}
            iconDescription={copiedTab === "content" ? tCommon("copied") : t("copyContent")}
            onClick={() => handleCopy("content", markdown)}
            disabled={loadingMarkdown || !markdown}
          />
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            renderIcon={Download}
            iconDescription={t("downloadContent")}
            onClick={handleDownload}
            disabled={loadingMarkdown || !markdown}
          />
        </div>

        <div className={styles.contentBody} ref={contentBodyRef}>
          {loadingMarkdown ? (
            <div className={styles.contentSkeleton}>
              <SkeletonText paragraph lineCount={8} />
            </div>
          ) : markdownError ? (
            <p className={styles.contentError}>
              {t("contentLoadError", { error: markdownError })}
            </p>
          ) : (
            <div className={styles.markdownRender}>
              <RagMarkdown text={markdown ?? ""} />
            </div>
          )}
        </div>
      </div>
    </TabPanel>
  );

  for (const langCode of openTranslationLangs) {
    const localeInfo = locales.find((l) => l.code === langCode);
    const nativeName = localeInfo?.nativeName ?? langCode;
    const translatedText = translations[langCode];
    const isTranslating = !!translatingLangs[langCode];
    const translateError = translationErrors[langCode];

    tabElements.push(
      <Tab key={`trans-tab-${langCode}`}>
        <span className={styles.translationTabHeader}>
          <span>{nativeName}</span>
          <button
            type="button"
            className={styles.tabCloseButton}
            onClick={(e) => {
              e.stopPropagation();
              handleCloseTranslationTab(langCode);
            }}
            aria-label={t("closeTranslationTab", { language: nativeName })}
            title={t("closeTranslationTab", { language: nativeName })}
          >
            <Close size={12} aria-hidden="true" />
          </button>
        </span>
      </Tab>
    );

    panelElements.push(
      <TabPanel key={`trans-panel-${langCode}`} className={styles.tabPanel}>
        <div className={styles.contentTabContainer}>
          <div className={styles.contentToolbar}>
            <Button
              kind="ghost"
              size="sm"
              hasIconOnly
              renderIcon={copiedTab === langCode ? Checkmark : Copy}
              iconDescription={copiedTab === langCode ? tCommon("copied") : t("copyTranslation")}
              onClick={() => handleCopy(langCode, translatedText ?? null)}
              disabled={!translatedText || isTranslating}
            />
            <Button
              kind="ghost"
              size="sm"
              hasIconOnly
              renderIcon={Download}
              iconDescription={t("downloadTranslation")}
              onClick={() => handleDownloadTranslation(langCode)}
              disabled={!translatedText || isTranslating}
            />
          </div>

          <div className={styles.contentBody}>
            {isTranslating ? (
              <div className={styles.translationProgressArea}>
                <div className={styles.translationProgressHeader}>
                  <InlineLoading
                    description={t("translating", { language: nativeName })}
                    status="active"
                  />
                  <Button
                    kind="ghost"
                    size="sm"
                    onClick={() => handleCancelTranslation(langCode)}
                  >
                    {t("cancelTranslation")}
                  </Button>
                </div>
                <div className={styles.contentSkeleton}>
                  <SkeletonText paragraph lineCount={8} />
                </div>
              </div>
            ) : translateError ? (
              <div className={styles.translationErrorArea}>
                <p className={styles.contentError}>{translateError}</p>
                <Button
                  kind="tertiary"
                  size="sm"
                  onClick={() => void triggerTranslation(langCode)}
                >
                  {t("retryTranslation")}
                </Button>
              </div>
            ) : translatedText ? (
              <div className={styles.markdownRender}>
                <RagMarkdown text={translatedText} />
              </div>
            ) : (
              <div className={styles.translationErrorArea}>
                <p className={styles.contentError}>{t("translationCancelled")}</p>
                <Button
                  kind="tertiary"
                  size="sm"
                  onClick={() => void triggerTranslation(langCode)}
                >
                  {t("retryTranslation")}
                </Button>
              </div>
            )}
          </div>
        </div>
      </TabPanel>
    );
  }

  return (
    <div className={styles.documentView}>
      {/* Document header banner */}
      <div className={styles.documentViewHeader}>
        <div className={styles.documentViewInfo}>
          <h2 className={`cds--productive-heading-03 ${styles.documentViewTitle}`}>
            {doc.filename}
          </h2>
          <div className={styles.documentViewMeta}>
            <Tag type={tagType} size="sm">
              {docTypeLabel}
            </Tag>
            <span className={styles.recentMetaText}>{formatBytes(doc.file_size, format)}</span>
            {docIsPdf && doc.page_count != null && (
              <span className={styles.recentMetaText}>
                {t("pages", { count: doc.page_count })}
              </span>
            )}
            <span className={styles.recentMetaText}>
              {t("chunks", { count: doc.chunk_count })}
            </span>
          </div>
        </div>

        <Button
          kind="ghost"
          size="sm"
          renderIcon={Close}
          onClick={onClose}
          iconDescription={t("closeDocument")}
        >
          {t("closeDocument")}
        </Button>
      </div>

      {/* Tabs */}
      <div className={styles.documentTabs}>
        <Tabs
          selectedIndex={selectedTabIndex}
          onChange={({ selectedIndex }: { selectedIndex: number }) =>
            setSelectedTabIndex(selectedIndex)
          }
        >
          <div className={styles.tabListRow}>
            <TabList aria-label={t("documentAriaLabel")}>{tabElements}</TabList>
            {availableLocales.length > 0 && (
              <div className={styles.addTranslationWrapper}>
                <Translate size={16} aria-hidden="true" className={styles.translateIcon} />
                <Select
                  id="explore-add-translation-select"
                  labelText={t("addTranslation")}
                  hideLabel
                  inline
                  size="sm"
                  value=""
                  disabled={loadingMarkdown || !markdown}
                  onChange={(e) => {
                    const lang = e.target.value;
                    if (lang) handleAddTranslationTab(lang);
                  }}
                >
                  <SelectItem value="" text={t("addTranslation")} disabled />
                  {availableLocales.map((loc) => (
                    <SelectItem key={loc.code} value={loc.code} text={loc.nativeName} />
                  ))}
                </Select>
              </div>
            )}
          </div>

          <TabPanels>{panelElements}</TabPanels>
        </Tabs>
      </div>
    </div>
  );
}
