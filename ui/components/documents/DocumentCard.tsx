"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { Tag } from "@carbon/react";
import { Document, Calendar, Location, Building, User, ArrowRight, Time } from "@carbon/icons-react";
import type { Document as DocType, DocumentTypeConfig } from "@/lib/documents/types";
import styles from "./DocumentCard.module.scss";

interface DocumentCardProps {
  doc: DocType;
  config: DocumentTypeConfig;
}

function getFieldIcon(key: string) {
  if (key.includes("date")) return Calendar;
  if (key.includes("location") || key.includes("municipality") || key.includes("address")) return Location;
  if (key.includes("building") || key.includes("company")) return Building;
  if (key.includes("name") || key.includes("inspector") || key.includes("manager") || key.includes("officer")) return User;
  return null;
}

export function DocumentCard({ doc, config }: DocumentCardProps) {
  const t = useTranslations("documents");
  const format = useFormatter();
  const meta = (doc.typed_metadata ?? {}) as Record<string, unknown>;
  const href = `/knowledge-bases/${config.slug}/${doc.document_id}`;

  function formatDate(value: unknown): string {
    if (!value || typeof value !== "string") return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return format.dateTime(date, { year: "numeric", month: "short", day: "numeric" });
  }

  // Display top 3 key summary fields to keep tiles clean and uncluttered.
  const displayFields = config.summaryFields
    .filter(({ key }) => Boolean(meta[key]))
    .slice(0, 3);

  return (
    <Link href={href} className={styles.cardLink}>
      <div className={styles.cardTile}>
        <div className={styles.cardHeader}>
          <div className={styles.titleArea}>
            <div className={styles.iconBox}>
              <Document size={16} aria-hidden="true" />
            </div>
            <h3 className={styles.cardTitle}>
              {doc.title ?? doc.filename ?? doc.document_id}
            </h3>
          </div>
          <Tag type="cool-gray" size="sm" className={styles.chunkTag}>
            {t("chunks", { count: doc.chunk_count ?? 0 })}
          </Tag>
        </div>

        {doc.summary && (
          <p className={styles.cardSummary}>
            {doc.summary}
          </p>
        )}

        {displayFields.length > 0 && (
          <div className={styles.metaRow}>
            {displayFields.map(({ key }) => {
              const val = meta[key];
              const isDate = key.includes("date");
              const Icon = getFieldIcon(key);
              const label = t(`summaryFieldLabels.${config.slug}.${key}` as Parameters<typeof t>[0]);
              const formattedVal = isDate ? formatDate(val) : String(val);

              return (
                <div key={key} className={styles.metaChip} title={`${label}: ${formattedVal}`}>
                  {Icon && <Icon size={12} className={styles.metaIcon} aria-hidden="true" />}
                  <span className={styles.metaChipValue}>{formattedVal}</span>
                </div>
              );
            })}
          </div>
        )}

        <div className={styles.cardFooter}>
          <span className={styles.ingestedDate}>
            <Time size={12} aria-hidden="true" />
            <span>{doc.created_at ? t("ingested", { date: formatDate(doc.created_at) }) : "—"}</span>
          </span>
          <ArrowRight size={14} className={styles.arrowIcon} aria-hidden="true" />
        </div>
      </div>
    </Link>
  );
}
