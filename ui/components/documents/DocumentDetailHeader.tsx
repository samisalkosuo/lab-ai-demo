"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChevronLeft, Download, Chat } from "@carbon/icons-react";
import { Button } from "@carbon/react";
import { useSessionUser } from "@/lib/session-user";
import { setActiveDocId } from "@/lib/session-store";
import type { Document, DocumentTypeConfig } from "@/lib/documents/types";

interface DocumentDetailHeaderProps {
  doc: Document;
  config: DocumentTypeConfig;
  fileUrl: string;
  chatOpen?: boolean;
  onToggleChat?: () => void;
}

export function DocumentDetailHeader({
  doc,
  config,
  fileUrl,
  chatOpen,
  onToggleChat,
}: DocumentDetailHeaderProps) {
  const t = useTranslations("documents");
  const tc = useTranslations("common");
  const username = useSessionUser();

  const handleClearActiveDoc = () => {
    if (username) {
      setActiveDocId(username, config.slug, null);
    }
  };

  const title = doc.title ?? doc.filename ?? doc.document_id;

  return (
    <>
      {/* Breadcrumb */}
      <nav aria-label={t("breadcrumbLabel")} style={{ fontSize: "0.875rem", marginBottom: "0.75rem" }}>
        <ol style={{ display: "flex", alignItems: "center", gap: "0.25rem", listStyle: "none", padding: 0, margin: 0 }}>
          <li>
            <Link href="/stats" style={{ color: "var(--cds-link-primary)", textDecoration: "none" }}>{t("breadcrumbHome")}</Link>
          </li>
          <li style={{ color: "var(--cds-text-secondary)" }}>/</li>
          <li>
            <Link href={`/knowledge-bases/${config.slug}`} onClick={handleClearActiveDoc} style={{ color: "var(--cds-link-primary)", textDecoration: "none" }}>
              {tc(`knowledgeBases.${config.slug}` as Parameters<typeof tc>[0])}
            </Link>
          </li>
          <li style={{ color: "var(--cds-text-secondary)" }}>/</li>
          <li style={{ maxWidth: "20rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--cds-text-primary)" }}>{title}</li>
        </ol>
      </nav>

      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem", minWidth: 0 }}>
          <Link
            href={`/knowledge-bases/${config.slug}`}
            onClick={handleClearActiveDoc}
            style={{ textDecoration: "none", flexShrink: 0 }}
          >
            <Button kind="ghost" size="sm" hasIconOnly renderIcon={ChevronLeft} iconDescription={t("breadcrumbBack")} />
          </Link>
          <div style={{ minWidth: 0 }}>
            <h2 className="cds--productive-heading-03" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</h2>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexShrink: 0 }}>
          <a
            href={fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ textDecoration: "none" }}
          >
            <Button kind="secondary" size="sm" renderIcon={Download}>
              {t("download")}
            </Button>
          </a>
          {onToggleChat && (
            <Button
              kind={chatOpen ? "primary" : "secondary"}
              size="sm"
              renderIcon={Chat}
              onClick={onToggleChat}
              aria-pressed={chatOpen}
            >
              {t("tabChat")}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
