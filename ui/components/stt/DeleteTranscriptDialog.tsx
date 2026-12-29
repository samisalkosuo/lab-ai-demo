"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Modal } from "@carbon/react";
import type { TranscriptRecord } from "@/lib/ingestion/client";

interface DeleteTranscriptDialogProps {
  transcript: TranscriptRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (transcriptId: string) => void;
}

export function DeleteTranscriptDialog({
  transcript,
  open,
  onOpenChange,
  onDeleted,
}: DeleteTranscriptDialogProps) {
  const t = useTranslations("stt");
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState("");

  if (!transcript) return null;

  async function handleDelete() {
    if (!transcript) return;
    setLoading(true);
    setApiError("");

    try {
      const res = await fetch(`/api/explore/transcripts/${encodeURIComponent(transcript.transcript_id)}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setApiError(body?.error ?? `HTTP ${res.status}`);
        return;
      }

      onDeleted(transcript.transcript_id);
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
      modalHeading={t("deleteDialogHeading")}
      primaryButtonText={loading ? t("deleting") : t("deleteButton")}
      primaryButtonDisabled={loading}
      secondaryButtonText={t("cancelButton")}
      danger
    >
      <p>
        {t("deleteDialogBody", { filename: transcript.filename })}
      </p>
      {apiError && (
        <p style={{ color: "var(--cds-support-error)", marginBlockStart: "0.5rem" }}>
          {apiError}
        </p>
      )}
    </Modal>
  );
}
