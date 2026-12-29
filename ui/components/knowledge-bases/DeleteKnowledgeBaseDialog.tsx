"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Modal } from "@carbon/react";
import type { KnowledgeBase } from "@/lib/ingestion/client";

interface DeleteKnowledgeBaseDialogProps {
  kb: KnowledgeBase | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}

export function DeleteKnowledgeBaseDialog({
  kb,
  open,
  onOpenChange,
  onDeleted,
}: DeleteKnowledgeBaseDialogProps) {
  const t = useTranslations("knowledgeBases");
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState("");

  if (!kb) return null;

  async function handleDelete() {
    if (!kb) return;
    setLoading(true);
    setApiError("");

    try {
      const res = await fetch(`/api/knowledge-bases/${encodeURIComponent(kb.id)}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setApiError(body?.error ?? `HTTP ${res.status}`);
        return;
      }

      onDeleted();
      onOpenChange(false);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      open={open}
      onRequestClose={() => onOpenChange(false)}
      onRequestSubmit={handleDelete}
      modalHeading={t("deleteTitle")}
      primaryButtonText={loading ? t("deleting") : t("deleteSubmit")}
      primaryButtonDisabled={loading}
      secondaryButtonText={t("cancel")}
      danger
    >
      <p>
        {t("deleteDescription", {
          name: kb.name,
          count: kb.document_count ?? 0,
        })}
      </p>
      {apiError && (
        <p style={{ marginTop: "0.5rem", fontSize: "0.75rem", color: "var(--cds-support-error)" }}>{apiError}</p>
      )}
    </Modal>
  );
}
