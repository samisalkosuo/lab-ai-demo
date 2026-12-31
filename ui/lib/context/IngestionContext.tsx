"use client";

/**
 * IngestionContext — global client-side state for background document ingestion.
 *
 * Polls GET /api/knowledge-bases/ingest/status:
 *   - every FAST_POLL_MS while a job is running
 *   - every IDLE_POLL_MS while idle (detects uploads started by other users/tabs)
 *
 * When a new completed job is detected, a banner notification is shown and all
 * listeners registered through onIngestionComplete() are called, so document
 * lists can refresh themselves.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslations } from "next-intl";
import { useSessionUser } from "@/lib/session-user";
import type {
  CurrentIngestionJob,
  IngestionStatusResponse,
  LastIngestionJob,
  SeedingProgress,
} from "@/lib/ingestion/jobManager";

// ─── Types ────────────────────────────────────────────────────────────────────

export type IngestionJob = CurrentIngestionJob;
export type LastCompletedJob = LastIngestionJob;

export interface BannerNotification {
  type: "success" | "error" | "info";
  message: string;
}

export type IngestionCompleteListener = (job: LastCompletedJob) => void;

interface IngestionContextValue {
  /** True while a document is being ingested (by any user). */
  isProcessing: boolean;
  /** The job currently running, if any. */
  currentJob: IngestionJob | null;
  /** The most recently completed job (success or failure), if any. */
  lastJob: LastCompletedJob | null;
  /** Progress of the automatic sample-document seeding, while it runs. */
  seeding: SeedingProgress | null;
  /** Notification to show to the user, if any. */
  bannerNotification: BannerNotification | null;
  /** Hide the current notification. */
  dismissNotification: () => void;
  /** Fetch the status immediately. */
  refreshStatus: () => Promise<void>;
  /**
   * Call right after an upload (or generation) was accepted: shows an info banner and polls
   * immediately. `messageKey` selects the banner text in the `knowledgeBases` namespace.
   */
  notifyUploadStarted: (
    messageKey?: "processingStarted" | "generationStarted"
  ) => Promise<void>;
  /** Subscribe to job completions. Returns an unsubscribe function. */
  onIngestionComplete: (listener: IngestionCompleteListener) => () => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const STATUS_URL = "/api/knowledge-bases/ingest/status";
const FAST_POLL_MS = 2000;
const IDLE_POLL_MS = 5000;
const BANNER_AUTO_DISMISS_MS = 8000;

// ─── Context ──────────────────────────────────────────────────────────────────

const IngestionContext = createContext<IngestionContextValue>({
  isProcessing: false,
  currentJob: null,
  lastJob: null,
  seeding: null,
  bannerNotification: null,
  dismissNotification: () => {},
  refreshStatus: async () => {},
  notifyUploadStarted: async () => {},
  onIngestionComplete: () => () => {},
});

// ─── Provider ─────────────────────────────────────────────────────────────────

export function IngestionProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations("knowledgeBases");
  const sessionUser = useSessionUser();

  const [isProcessing, setIsProcessing] = useState(false);
  const [currentJob, setCurrentJob] = useState<IngestionJob | null>(null);
  const [lastJob, setLastJob] = useState<LastCompletedJob | null>(null);
  const [seeding, setSeeding] = useState<SeedingProgress | null>(null);
  const [bannerNotification, setBannerNotification] =
    useState<BannerNotification | null>(null);

  const tRef = useRef(t);
  const sessionUserRef = useRef(sessionUser);
  /** True while a job runs or the sample seeding is active; selects the fast poll interval. */
  const isProcessingRef = useRef(false);
  /** completedAt of the last job already handled; undefined until first fetch. */
  const seenCompletedAtRef = useRef<string | null | undefined>(undefined);
  const listenersRef = useRef(new Set<IngestionCompleteListener>());

  useEffect(() => {
    tRef.current = t;
  }, [t]);

  useEffect(() => {
    sessionUserRef.current = sessionUser;
  }, [sessionUser]);

  const dismissNotification = useCallback(() => {
    setBannerNotification(null);
  }, []);

  const onIngestionComplete = useCallback(
    (listener: IngestionCompleteListener) => {
      listenersRef.current.add(listener);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    []
  );

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch(STATUS_URL, { cache: "no-store" });
      if (!res.ok) return;
      const status = (await res.json()) as IngestionStatusResponse;

      isProcessingRef.current = status.isProcessing || status.seeding !== null;
      setIsProcessing(status.isProcessing);
      setCurrentJob(status.currentJob);
      setLastJob(status.lastJob);
      setSeeding(status.seeding);

      const completedAt = status.lastJob?.completedAt ?? null;
      const previous = seenCompletedAtRef.current;
      seenCompletedAtRef.current = completedAt;

      // First fetch only establishes the baseline; no notification for old jobs.
      if (previous === undefined || !status.lastJob || completedAt === previous) {
        return;
      }

      const job = status.lastJob;
      const translate = tRef.current;
      const isInitiator =
        job.initiatedBy !== undefined && job.initiatedBy !== null
          ? job.initiatedBy === sessionUserRef.current
          : true;

      if (isInitiator) {
        setBannerNotification(
          job.success
            ? {
                type: "success",
                message: translate("processingSuccess", {
                  filename: job.filename,
                  count: job.chunkCount ?? 0,
                }),
              }
            : {
                type: "error",
                message: translate("processingError", {
                  filename: job.filename,
                  error: job.error ?? "",
                }),
              }
        );
      }

      listenersRef.current.forEach((listener) => {
        try {
          listener(job);
        } catch (err) {
          console.error("[IngestionContext] Completion listener failed:", err);
        }
      });
    } catch {
      // Server unreachable — keep the previous state and retry on the next tick
    }
  }, []);

  const notifyUploadStarted = useCallback(
    async (messageKey: "processingStarted" | "generationStarted" = "processingStarted") => {
      setBannerNotification({
        type: "info",
        message: tRef.current(messageKey),
      });
      await refreshStatus();
    },
    [refreshStatus]
  );

  // Polling loop: fast while processing, slow while idle.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      await refreshStatus();
      if (cancelled) return;
      timer = setTimeout(
        tick,
        isProcessingRef.current ? FAST_POLL_MS : IDLE_POLL_MS
      );
    };

    void tick();

    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [refreshStatus]);

  // Auto-dismiss non-error notifications.
  useEffect(() => {
    if (!bannerNotification || bannerNotification.type === "error") return;
    const timer = setTimeout(() => setBannerNotification(null), BANNER_AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [bannerNotification]);

  const value = useMemo<IngestionContextValue>(
    () => ({
      isProcessing,
      currentJob,
      lastJob,
      seeding,
      bannerNotification,
      dismissNotification,
      refreshStatus,
      notifyUploadStarted,
      onIngestionComplete,
    }),
    [
      isProcessing,
      currentJob,
      lastJob,
      seeding,
      bannerNotification,
      dismissNotification,
      refreshStatus,
      notifyUploadStarted,
      onIngestionComplete,
    ]
  );

  const bannerColors: Record<BannerNotification["type"], string> = {
    success: "border-green-500/40 bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100",
    error: "border-red-500/40 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100",
    info: "border-blue-500/40 bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100",
  };

  return (
    <IngestionContext.Provider value={value}>
      {children}
      {bannerNotification && (
        <div className="fixed top-16 left-1/2 z-50 flex w-full max-w-md -translate-x-1/2 flex-col gap-2 px-4">
          {/* Clicking the banner dismisses it */}
          <button
            type="button"
            role={bannerNotification.type === "error" ? "alert" : "status"}
            onClick={dismissNotification}
            className={`w-full rounded-md border px-4 py-3 text-left text-sm shadow-md ${bannerColors[bannerNotification.type]}`}
          >
            {bannerNotification.message}
          </button>
        </div>
      )}
    </IngestionContext.Provider>
  );
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useIngestion(): IngestionContextValue {
  return useContext(IngestionContext);
}
