"use client";

import { useTranslations } from "next-intl";
import { Search } from "@carbon/icons-react";
import { Button } from "@carbon/react";
import type { DocumentTypeConfig } from "@/lib/documents/types";

export interface FilterState {
  text: string;
  fields: Record<string, string>;
  sortBy: "date_desc" | "date_asc" | "title_asc";
}

interface FilterBarProps {
  config: DocumentTypeConfig;
  value: FilterState;
  onChange: (next: FilterState) => void;
}

const SORT_OPTIONS = [
  { value: "date_desc", labelKey: "sortNewest" },
  { value: "date_asc", labelKey: "sortOldest" },
  { value: "title_asc", labelKey: "sortTitleAsc" },
] as const;

/** Converts a snake_case field key to a human-readable label, e.g. "content_date" → "Content date". */
function fieldKeyToLabel(key: string): string {
  return key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function FilterBar({ config, value, onChange }: FilterBarProps) {
  const t = useTranslations("documents");

  function setField(key: string, val: string) {
    onChange({ ...value, fields: { ...value.fields, [key]: val } });
  }

  function clear() {
    onChange({ text: "", fields: {}, sortBy: "date_desc" });
  }

  const hasFilters =
    value.text !== "" || Object.values(value.fields).some((v) => v !== "");

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
      {/* Full-text search */}
      <div style={{ position: "relative", flex: 1, minWidth: "12.5rem" }}>
        <Search style={{ position: "absolute", left: "0.625rem", top: "0.625rem", pointerEvents: "none" }} size={16} aria-hidden="true" />
        <input
          type="text"
          placeholder={t("searchPlaceholder")}
          value={value.text}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          style={{ width: "100%", height: "2.5rem", paddingLeft: "2rem", paddingRight: "0.75rem", border: "1px solid var(--cds-border-strong)", borderRadius: 0, background: "var(--cds-field-01)", color: "var(--cds-text-primary)", fontSize: "0.875rem", boxSizing: "border-box" }}
        />
      </div>

      {/* Type-specific text filters */}
      {config.filterFields
        .filter((f) => f.type === "text")
        .map((f) => (
          <input
            key={f.key}
            type="text"
            placeholder={(() => {
              const key = `filterFieldLabels.${config.slug}.${f.key}` as Parameters<typeof t>[0];
              return t.has(key) ? t(key) : fieldKeyToLabel(f.key);
            })()}
            value={value.fields[f.key] ?? ""}
            onChange={(e) => setField(f.key, e.target.value)}
            style={{ width: "9rem", height: "2.5rem", padding: "0 0.75rem", border: "1px solid var(--cds-border-strong)", borderRadius: 0, background: "var(--cds-field-01)", color: "var(--cds-text-primary)", fontSize: "0.875rem" }}
          />
        ))}

      {/* Sort */}
      <select
        value={value.sortBy}
        onChange={(e) =>
          onChange({ ...value, sortBy: e.target.value as FilterState["sortBy"] })
        }
        style={{ height: "2.5rem", border: "1px solid var(--cds-border-strong)", background: "var(--cds-field-01)", color: "var(--cds-text-primary)", padding: "0 0.75rem", fontSize: "0.875rem" }}
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {t(o.labelKey)}
          </option>
        ))}
      </select>

      {/* Clear */}
      {hasFilters && (
        <Button kind="ghost" size="sm" onClick={clear}>
          {t("clearFilters")}
        </Button>
      )}
    </div>
  );
}
