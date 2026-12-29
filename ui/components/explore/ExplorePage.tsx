"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ExploreChatPanel } from "./ExploreChatPanel";
import { ExploreDropZone } from "./ExploreDropZone";
import { ExploreRecentDocuments } from "./ExploreRecentDocuments";
import { ExploreDocumentView } from "./ExploreDocumentView";
import { DeleteExploreDocumentDialog } from "./DeleteExploreDocumentDialog";
import { clearExploreChatState } from "@/lib/explore/chat-state";
import { clearExploreTranslationState } from "@/lib/explore/translation-state";
import type { ExploreDocument, ExploreNavTarget } from "@/lib/explore/types";
import type { RagSource } from "@/lib/rag/types";
import { useSessionUser } from "@/lib/session-user";
import styles from "./ExplorePage.module.scss";

/**
 * Explore Document page shell:
 * - When no document is open: displays drop zone and recent documents list.
 * - When a document is open: displays document tabs (Original + Content, or Content only) with close action.
 * - Chat pane on the right: a per-document conversation; clicking a source moves the document view.
 */
export function ExplorePage() {
  const t = useTranslations("explore");
  const username = useSessionUser();
  const router = useRouter();
  const searchParams = useSearchParams();
  const docIdParam = searchParams.get("doc");

  const [currentDoc, setCurrentDoc] = useState<ExploreDocument | null>(null);
  const [navTarget, setNavTarget] = useState<ExploreNavTarget | null>(null);
  const [recentDocs, setRecentDocs] = useState<ExploreDocument[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<ExploreDocument | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const fetchRecentDocs = useCallback(async () => {
    try {
      const res = await fetch("/api/explore/documents");
      if (res.ok) {
        const data: ExploreDocument[] = await res.json();
        setRecentDocs(data);
      }
    } catch {
      // Ignore background load failures
    } finally {
      setLoadingRecent(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/explore/documents");
        if (res.ok && !cancelled) {
          const data: ExploreDocument[] = await res.json();
          setRecentDocs(data);
        }
      } catch {
        // Ignore background load failures
      } finally {
        if (!cancelled) setLoadingRecent(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync state with ?doc=<id> in the URL
  useEffect(() => {
    let cancelled = false;

    async function syncUrlDoc() {
      if (!docIdParam) {
        if (!cancelled) {
          setCurrentDoc(null);
        }
        return;
      }
      try {
        const res = await fetch(`/api/explore/documents/${encodeURIComponent(docIdParam)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const doc: ExploreDocument = await res.json();
        if (!cancelled) {
          setCurrentDoc(doc);
        }
      } catch {
        if (!cancelled) {
          setCurrentDoc(null);
          router.replace("/tools/explore");
        }
      }
    }

    void syncUrlDoc();

    return () => {
      cancelled = true;
    };
  }, [docIdParam, router]);

  const handleFileSelected = async (file: File) => {
    setUploading(true);
    setUploadError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/explore/documents", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setUploadError(body?.error ?? `HTTP ${res.status}`);
        return;
      }

      const doc: ExploreDocument = await res.json();
      setCurrentDoc(doc);
      void fetchRecentDocs();
      router.push(`/tools/explore?doc=${encodeURIComponent(doc.document_id)}`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleOpenDocument = (doc: ExploreDocument) => {
    setCurrentDoc(doc);
    router.push(`/tools/explore?doc=${encodeURIComponent(doc.document_id)}`);
  };

  const handleCloseDocument = () => {
    setCurrentDoc(null);
    router.push("/tools/explore");
  };

  const handleOpenDelete = (doc: ExploreDocument) => {
    setDeleteTarget(doc);
    setDeleteDialogOpen(true);
  };

  // A chat source was clicked: tell the document view where to go.
  const handleSourceClick = useCallback((source: RagSource) => {
    setNavTarget((prev) => ({
      documentId: source.document_id,
      nonce: (prev?.nonce ?? 0) + 1,
      chunkId: source.chunk_id,
      pages: source.pages ?? [],
      headings: source.headings ?? [],
      text: source.snippet,
    }));
  }, []);

  const handleDeleted = (deletedDocId: string) => {
    if (username) {
      clearExploreChatState(username, deletedDocId);
      clearExploreTranslationState(username, deletedDocId);
    }
    setRecentDocs((prev) => prev.filter((d) => d.document_id !== deletedDocId));
    if (currentDoc?.document_id === deletedDocId) {
      handleCloseDocument();
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className="cds--productive-heading-04">{t("title")}</h1>
        <p className={`cds--body-short-01 ${styles.description}`}>{t("description")}</p>
      </header>

      <div className={styles.body}>
        <section className={styles.documentPane} aria-label={t("documentAriaLabel")}>
          {currentDoc ? (
            <ExploreDocumentView
              key={currentDoc.document_id}
              doc={currentDoc}
              onClose={handleCloseDocument}
              navTarget={navTarget}
            />
          ) : (
            <>
              <ExploreDropZone
                onFileSelected={handleFileSelected}
                uploading={uploading}
                error={uploadError}
                onClearError={() => setUploadError(null)}
              />
              <ExploreRecentDocuments
                documents={recentDocs}
                loading={loadingRecent}
                onOpenDocument={handleOpenDocument}
                onDeleteDocument={handleOpenDelete}
              />
            </>
          )}
        </section>

        <ExploreChatPanel doc={currentDoc} onSourceClick={handleSourceClick} />
      </div>

      <DeleteExploreDocumentDialog
        doc={deleteTarget}
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
