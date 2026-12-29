"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Modal } from "@carbon/react";
import type { ExploreDocument } from "@/lib/explore/types";

interface DeleteExploreDocumentDialogProps {
  doc: ExploreDocument | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (docId: string) => void;
}

export function DeleteExploreDocumentDialog({
  doc,
  open,
  onOpenChange,
  onDeleted,
}: DeleteExploreDocumentDialogProps) {
  const t = useTranslations("explore");
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState("");

  if (!doc) return null;

  async function handleDelete() {
    if (!doc) return;
    setLoading(true);
    setApiError("");

    try {
      const res = await fetch(`/api/explore/documents/${encodeURIComponent(doc.document_id)}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setApiError(body?.error ?? `HTTP ${res.status}`);
        return;
      }

      onDeleted(doc.document_id);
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
      onRequestClose={() => {
        if (!loading) {
          setApiError("");
          onOpenChange(false);
        }
      }}
      onRequestSubmit={handleDelete}
      modalHeading={t("deleteTitle")}
      primaryButtonText={loading ? t("deleting") : t("deleteSubmit")}
      primaryButtonDisabled={loading}
      secondaryButtonText={t("cancel")}
      danger
    >
      <p>{t("deleteDescription", { name: doc.filename })}</p>
      {apiError && (
        <p style={{ marginTop: "0.5rem", fontSize: "0.75rem", color: "var(--cds-support-error)" }}>
          {apiError}
        </p>
      )}
    </Modal>
  );
}
