"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { SttDropZone } from "./SttDropZone";
import { SttRecentTranscripts } from "./SttRecentTranscripts";
import { TranscriptView } from "./TranscriptView";
import { DeleteTranscriptDialog } from "./DeleteTranscriptDialog";
import type { TranscriptRecord } from "@/lib/ingestion/client";
import styles from "./SpeechToTextPage.module.scss";

export function SpeechToTextPage() {
  const t = useTranslations("stt");
  const router = useRouter();
  const searchParams = useSearchParams();
  const transcriptIdParam = searchParams.get("transcript");

  const [currentTranscript, setCurrentTranscript] = useState<TranscriptRecord | null>(null);
  const [activeMediaBlobUrl, setActiveMediaBlobUrl] = useState<string | null>(null);
  const [recentTranscripts, setRecentTranscripts] = useState<TranscriptRecord[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<TranscriptRecord | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const fetchRecent = useCallback(async () => {
    try {
      const res = await fetch("/api/explore/transcripts");
      if (res.ok) {
        const data: TranscriptRecord[] = await res.json();
        setRecentTranscripts(data);
      }
    } catch {
      // Ignore background load errors
    } finally {
      setLoadingRecent(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/explore/transcripts");
        if (res.ok && !cancelled) {
          const data: TranscriptRecord[] = await res.json();
          setRecentTranscripts(data);
        }
      } catch {
        // Ignore background load errors
      } finally {
        if (!cancelled) setLoadingRecent(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync state with ?transcript=<id> in URL
  useEffect(() => {
    let cancelled = false;

    async function syncUrlTranscript() {
      if (!transcriptIdParam) {
        if (!cancelled) {
          setCurrentTranscript(null);
        }
        return;
      }
      try {
        const res = await fetch(`/api/explore/transcripts/${encodeURIComponent(transcriptIdParam)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: TranscriptRecord = await res.json();
        if (!cancelled) {
          setCurrentTranscript(data);
        }
      } catch {
        if (!cancelled) {
          setCurrentTranscript(null);
          router.replace("/tools/speech-to-text");
        }
      }
    }

    void syncUrlTranscript();
    return () => {
      cancelled = true;
    };
  }, [transcriptIdParam, router]);

  async function handleFileSelected(file: File, language?: string) {
    setUploading(true);
    setUploadError(null);

    // Create object URL for audio/video playback during active session
    const objectUrl = URL.createObjectURL(file);
    setActiveMediaBlobUrl(objectUrl);

    try {
      const formData = new FormData();
      formData.append("file", file, file.name);
      if (language && language !== "auto") {
        formData.append("language", language);
      }

      const res = await fetch("/api/explore/transcripts", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }

      const transcript: TranscriptRecord = await res.json();
      setCurrentTranscript(transcript);
      router.push(`/tools/speech-to-text?transcript=${encodeURIComponent(transcript.transcript_id)}`);
      void fetchRecent();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
      URL.revokeObjectURL(objectUrl);
      setActiveMediaBlobUrl(null);
    } finally {
      setUploading(false);
    }
  }

  function handleOpenTranscript(transcript: TranscriptRecord) {
    if (activeMediaBlobUrl) {
      URL.revokeObjectURL(activeMediaBlobUrl);
      setActiveMediaBlobUrl(null);
    }
    setCurrentTranscript(transcript);
    router.push(`/tools/speech-to-text?transcript=${encodeURIComponent(transcript.transcript_id)}`);
  }

  function handleCloseTranscript() {
    if (activeMediaBlobUrl) {
      URL.revokeObjectURL(activeMediaBlobUrl);
      setActiveMediaBlobUrl(null);
    }
    setCurrentTranscript(null);
    router.push("/tools/speech-to-text");
  }

  function handleDeletePrompt(transcript: TranscriptRecord) {
    setDeleteTarget(transcript);
    setDeleteDialogOpen(true);
  }

  function handleDeleted(deletedId: string) {
    setRecentTranscripts((prev) => prev.filter((t) => t.transcript_id !== deletedId));
    if (currentTranscript?.transcript_id === deletedId) {
      handleCloseTranscript();
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t("pageTitle")}</h1>
        <p className={styles.description}>{t("pageDescription")}</p>
      </header>

      <main className={styles.body}>
        {currentTranscript ? (
          <TranscriptView
            transcript={currentTranscript}
            mediaBlobUrl={activeMediaBlobUrl}
            onClose={handleCloseTranscript}
            onDelete={() => handleDeletePrompt(currentTranscript)}
          />
        ) : (
          <>
            <SttDropZone
              onFileSelected={handleFileSelected}
              uploading={uploading}
              error={uploadError}
              onClearError={() => setUploadError(null)}
            />

            <SttRecentTranscripts
              transcripts={recentTranscripts}
              loading={loadingRecent}
              onOpenTranscript={handleOpenTranscript}
              onDeleteTranscript={handleDeletePrompt}
            />
          </>
        )}
      </main>

      <DeleteTranscriptDialog
        transcript={deleteTarget}
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
