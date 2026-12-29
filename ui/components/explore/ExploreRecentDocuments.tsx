"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Button, SkeletonText, Tag } from "@carbon/react";
import { Time, TrashCan, Document, DocumentPdf } from "@carbon/icons-react";
import type { ExploreDocument } from "@/lib/explore/types";
import styles from "./ExplorePage.module.scss";

interface ExploreRecentDocumentsProps {
  documents: ExploreDocument[];
  loading?: boolean;
  onOpenDocument: (doc: ExploreDocument) => void;
  onDeleteDocument: (doc: ExploreDocument) => void;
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

export function ExploreRecentDocuments({
  documents,
  loading = false,
  onOpenDocument,
  onDeleteDocument,
}: ExploreRecentDocumentsProps) {
  const t = useTranslations("explore");
  const format = useFormatter();

  return (
    <section className={styles.recent} aria-labelledby="explore-recent-heading">
      <h2
        id="explore-recent-heading"
        className={`cds--productive-heading-03 ${styles.sectionHeading}`}
      >
        {t("recentTitle")}
      </h2>

      {loading && documents.length === 0 ? (
        <div className={styles.recentLoading}>
          <SkeletonText paragraph lineCount={3} />
        </div>
      ) : documents.length === 0 ? (
        <div className={styles.emptyBox}>
          <Time size={32} aria-hidden="true" />
          <p className="cds--body-short-01">{t("recentEmpty")}</p>
        </div>
      ) : (
        <ul className={styles.recentList} aria-label={t("recentTitle")}>
          {documents.map((doc) => {
            const pdf = isPdf(doc);
            const md = isMarkdown(doc);
            const docTypeLabel = pdf ? "PDF" : md ? "MD" : "TXT";
            const tagType = pdf ? "blue" : md ? "teal" : "cool-gray";
            const openedDate = new Date(doc.last_opened_at);

            return (
              <li key={doc.document_id} className={styles.recentItem}>
                <div
                  className={styles.recentItemMain}
                  onClick={() => onOpenDocument(doc)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenDocument(doc);
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`${doc.filename} (${t("openDocument")})`}
                >
                  <div className={styles.recentItemIcon}>
                    {pdf ? (
                      <DocumentPdf size={20} aria-hidden="true" />
                    ) : (
                      <Document size={20} aria-hidden="true" />
                    )}
                  </div>

                  <div className={styles.recentItemDetails}>
                    <div className={styles.recentItemHeader}>
                      <span className={styles.recentItemTitle}>{doc.filename}</span>
                    </div>

                    <div className={styles.recentItemMeta}>
                      <Tag type={tagType} size="sm">
                        {docTypeLabel}
                      </Tag>
                      <span className={styles.recentMetaText}>{formatBytes(doc.file_size, format)}</span>
                      {pdf && doc.page_count != null && (
                        <span className={styles.recentMetaText}>
                          {t("pages", { count: doc.page_count })}
                        </span>
                      )}
                      <span className={styles.recentMetaText}>
                        {t("chunks", { count: doc.chunk_count })}
                      </span>
                      {!Number.isNaN(openedDate.getTime()) && (
                        <span className={styles.recentMetaDate}>
                          {format.dateTime(openedDate, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className={styles.recentItemActions}>
                  <Button
                    kind="ghost"
                    size="sm"
                    hasIconOnly
                    renderIcon={TrashCan}
                    iconDescription={t("deleteDocument")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteDocument(doc);
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
