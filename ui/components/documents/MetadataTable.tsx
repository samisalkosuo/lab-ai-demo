"use client";

import { useFormatter, useTranslations } from "next-intl";
import styles from "./MetadataTable.module.scss";

interface MetadataTableProps {
  metadata: Record<string, unknown>;
  /** Optional list of keys to show first (in order), rest appear after */
  priorityKeys?: string[];
}

/** Keys whose values are shown in a monospace font (identifiers and technical values). */
const MONOSPACE_KEYS = new Set(["document_id", "filename", "mime_type"]);

/** Keys whose text value is a comma- or newline-separated list, shown as bullets. */
const LIST_KEYS = new Set(["primary_materials"]);

/** Fallback label for keys without a translation: snake_case → Sentence case. */
function labelFromKey(key: string): string {
  const text = key.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Splits a list-like text value into items. Returns null when it is not a list
 * (fewer than two items), so the value is shown as plain text.
 */
function toListItems(val: unknown): string[] | null {
  if (typeof val !== "string") return null;
  const items = val
    .split(/\n|,/)
    .map((s) => s.trim().replace(/^and\s+/i, "").replace(/\.$/, "").trim())
    .filter(Boolean);
  return items.length > 1 ? items : null;
}

export function MetadataTable({ metadata, priorityKeys = [] }: MetadataTableProps) {
  const t = useTranslations("documents");
  const tc = useTranslations("common");
  const format = useFormatter();

  function formatValue(val: unknown): string {
    if (val === null || val === undefined) return "—";
    if (typeof val === "boolean") return val ? tc("yes") : tc("no");
    if (typeof val === "object") return JSON.stringify(val);
    return String(val);
  }

  /** Formats a byte count with a unit, e.g. 3364 → "3.3 KB". */
  function formatFileSize(bytes: number): string {
    const units = ["B", "KB", "MB", "GB"];
    let size = bytes;
    let unit = 0;
    while (size >= 1024 && unit < units.length - 1) {
      size /= 1024;
      unit += 1;
    }
    const digits = unit === 0 ? 0 : size >= 10 ? 0 : 1;
    return `${format.number(size, { maximumFractionDigits: digits })} ${units[unit]}`;
  }

  function labelFor(key: string): string {
    const msgKey = `metadataKeys.${key}` as Parameters<typeof t>[0];
    return t.has(msgKey) ? t(msgKey) : labelFromKey(key);
  }

  function renderValue(key: string, val: unknown) {
    if (key === "file_size" && typeof val === "number") {
      return formatFileSize(val);
    }
    if (LIST_KEYS.has(key)) {
      const items = toListItems(val);
      if (items) {
        return (
          <ul className={styles.list}>
            {items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        );
      }
    }
    return formatValue(val);
  }

  const entries = Object.entries(metadata).filter(([, v]) => v !== null && v !== undefined);

  const priority = priorityKeys
    .map((k) => entries.find(([key]) => key === k))
    .filter(Boolean) as [string, unknown][];

  const rest = entries.filter(([k]) => !priorityKeys.includes(k));
  const ordered = [...priority, ...rest];

  if (ordered.length === 0) {
    return <p className={styles.empty}>{t("noMetadata")}</p>;
  }

  return (
    <dl className={styles.card}>
      {ordered.map(([key, val]) => (
        <div key={key} className={styles.row}>
          <dt className={styles.label}>{labelFor(key)}</dt>
          <dd className={MONOSPACE_KEYS.has(key) ? `${styles.value} ${styles.mono}` : styles.value}>
            {renderValue(key, val)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
