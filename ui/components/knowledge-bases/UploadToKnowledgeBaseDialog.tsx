"use client";

import { useState, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Modal } from "@carbon/react";
import { useModelSelector } from "@/lib/context/ModelContext";
import { useIngestion } from "@/lib/context/IngestionContext";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kbId: string;
  kbName: string;
  onUploaded?: () => void;
}

export function UploadToKnowledgeBaseDialog({ open, onOpenChange, kbId, kbName, onUploaded }: Props) {
  const t = useTranslations("knowledgeBases");
  const te = useTranslations("errors");
  const { selectedModel } = useModelSelector();
  const { notifyUploadStarted } = useIngestion();

  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  // Reset state when dialog opens
  useEffect(() => {
    if (open) {
      setUploading(false);
      setError("");
      if (fileRef.current) fileRef.current.value = "";
    }
  }, [open]);

  async function handleSubmit() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;

    setUploading(true);
    setError("");

    try {
      const formData = new FormData();
      formData.append("file", file);
      if (selectedModel) {
        formData.append("model", selectedModel);
      }

      const res = await fetch(`/api/knowledge-bases/${kbId}/ingest`, {
        method: "POST",
        body: formData,
      });

      if (res.status === 202) {
        onOpenChange(false);
        onUploaded?.();
        await notifyUploadStarted();
        return;
      }

      const body = await res.json().catch(() => ({}));

      if (res.status === 409) {
        setError(te("documentAlreadyProcessing"));
        return;
      }

      setError(body?.error ?? `HTTP ${res.status}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <Modal
      open={open}
      onRequestClose={() => onOpenChange(false)}
      onRequestSubmit={handleSubmit}
      modalHeading={kbName}
      primaryButtonText={uploading ? t("uploading") : t("uploadDocument")}
      primaryButtonDisabled={uploading}
      secondaryButtonText={t("cancel")}
    >
      <p style={{ marginBottom: "1rem" }}>{t("uploadDescription")}</p>
      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.doc,.docx,.md,.txt"
        disabled={uploading}
        style={{ display: "block", width: "100%", fontSize: "0.875rem", color: "var(--cds-text-primary)", cursor: "pointer" }}
      />
      {error && <p style={{ marginTop: "0.5rem", fontSize: "0.75rem", color: "var(--cds-support-error)" }}>{error}</p>}
    </Modal>
  );
}
