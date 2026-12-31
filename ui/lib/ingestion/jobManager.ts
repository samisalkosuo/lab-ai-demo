/**
 * Singleton Ingestion Job Manager.
 * Manages background document ingestion and enforces a global single-task concurrency lock.
 */

import {
  extractDocumentText,
  ingestIntoKnowledgeBase,
  ingestTypedDocument,
  type TypedIngestEndpoint,
} from "@/lib/ingestion/client";
import { extractCustomMetadata } from "@/lib/knowledge-bases/metadataExtractor";
import { getKnowledgeBaseConfig } from "@/lib/knowledge-bases/types";
import { getLLMConfig } from "@/lib/config";
import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import {
  buildKnownMetadata,
  completeMetadata,
  createRequest,
  getReportType,
  type ReportType,
} from "@/lib/generation";

export type IngestionStage =
  | "generating"
  | "extracting_text"
  | "extracting_metadata"
  | "indexing"
  | "completed"
  | "failed";

export type IngestionStatus = "running" | "completed" | "failed";

export interface CurrentIngestionJob {
  id: string;
  filename: string;
  kbId: string;
  startedAt: string;
  status: IngestionStatus;
  stage: IngestionStage;
  initiatedBy?: string | null;
  error?: string;
}

export interface LastIngestionJob {
  success: boolean;
  filename: string;
  kbId: string;
  chunkCount?: number;
  initiatedBy?: string | null;
  error?: string;
  completedAt: string;
}

/** Progress of the automatic sample-document seeding, within the KB being filled. */
export interface SeedingProgress {
  kbId: string;
  docsDone: number;
  docsTotal: number;
}

export interface IngestionStatusResponse {
  isProcessing: boolean;
  currentJob: CurrentIngestionJob | null;
  lastJob: LastIngestionJob | null;
  /** Set while the sample documents are being seeded (also between two documents). */
  seeding: SeedingProgress | null;
}

/** Initiator recorded for jobs started by the automatic seeding. */
export const SEEDING_INITIATOR = "system";

const DEFAULT_METADATA = {
  title: null,
  summary: null,
  language: null,
  content_date: null,
  end_date: null,
  document_type: null,
  author_names: null,
  organizations: null,
  location: null,
  reference_number: null,
  keywords: null,
  persons_mentioned: null,
};

/** Upper bound for generated report length. Ollama defaults to 1024 tokens when unset. */
const GENERATION_MAX_TOKENS = 4096;

export class IngestionJobManager {
  private currentJob: CurrentIngestionJob | null = null;
  private lastJob: LastIngestionJob | null = null;
  private seeding: SeedingProgress | null = null;

  public isProcessing(): boolean {
    return this.currentJob !== null && this.currentJob.status === "running";
  }

  public getStatus(): IngestionStatusResponse {
    return {
      isProcessing: this.isProcessing(),
      currentJob: this.currentJob ? { ...this.currentJob } : null,
      lastJob: this.lastJob ? { ...this.lastJob } : null,
      seeding: this.seeding ? { ...this.seeding } : null,
    };
  }

  /** Set (or clear with null) the progress of the automatic sample-document seeding. */
  public setSeeding(progress: SeedingProgress | null): void {
    this.seeding = progress ? { ...progress } : null;
  }

  /**
   * Ingest one sample document through the typed endpoint, holding the global job lock
   * for its duration. Resolves with `busy` when another job is running (the caller retries).
   * Network and HTTP errors are thrown to the caller; they are not recorded as `lastJob`.
   */
  public async runSeedDocument(
    kbId: string,
    endpoint: TypedIngestEndpoint,
    file: File,
    metadataJson: string
  ): Promise<{ busy: true } | { busy: false; chunkCount: number }> {
    if (this.isProcessing()) {
      return { busy: true };
    }

    const job: CurrentIngestionJob = {
      id: `seed-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      filename: file.name,
      kbId,
      startedAt: new Date().toISOString(),
      status: "running",
      stage: "indexing",
      initiatedBy: SEEDING_INITIATOR,
    };
    this.currentJob = job;

    try {
      const form = new FormData();
      form.append("file", file);
      form.append("metadata", metadataJson);
      const result = await ingestTypedDocument(endpoint, form);

      this.lastJob = {
        success: true,
        filename: job.filename,
        kbId,
        chunkCount: result.chunk_count,
        initiatedBy: SEEDING_INITIATOR,
        completedAt: new Date().toISOString(),
      };
      return { busy: false, chunkCount: result.chunk_count };
    } finally {
      if (this.currentJob?.id === job.id) {
        this.currentJob = null;
      }
    }
  }

  public startJob(
    kbId: string,
    file: File,
    modelOverride?: string,
    initiatedBy?: string | null
  ): { started: true; job: CurrentIngestionJob } | { started: false; error: "ALREADY_PROCESSING" } {
    if (this.isProcessing()) {
      return { started: false, error: "ALREADY_PROCESSING" };
    }

    const job: CurrentIngestionJob = {
      id:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      filename: file.name,
      kbId,
      startedAt: new Date().toISOString(),
      status: "running",
      stage: "extracting_text",
      initiatedBy: initiatedBy ?? null,
    };

    this.currentJob = job;

    // Asynchronously perform background processing
    this.runJob(job, file, modelOverride).catch((err) => {
      console.error("[IngestionJobManager] Unexpected error running job:", err);
    });

    return { started: true, job: { ...job } };
  }

  /**
   * Start a background job that generates a document for a built-in knowledge base,
   * extracts its metadata and ingests it through the typed endpoint.
   * Shares the single-job lock and state with `startJob`.
   */
  public startGenerationJob(
    kbId: string,
    modelOverride?: string,
    initiatedBy?: string | null
  ):
    | { started: true; job: CurrentIngestionJob }
    | { started: false; error: "ALREADY_PROCESSING" | "UNSUPPORTED_KB" } {
    const kbConfig = getKnowledgeBaseConfig(kbId);
    const reportType = kbConfig ? getReportType(kbConfig.storedCategory) : undefined;
    if (!reportType) {
      return { started: false, error: "UNSUPPORTED_KB" };
    }
    if (this.isProcessing()) {
      return { started: false, error: "ALREADY_PROCESSING" };
    }

    // Same naming as local/report-generator.py: {report_type}_{model_slug}_{YYYYMMDD_HHMMSS}.md
    const llmConfig = getLLMConfig();
    const configuredModels: Record<string, string> = {
      watsonx: llmConfig.watsonxModelId,
      ollama: llmConfig.ollamaModel,
      rhai: llmConfig.rhaiModel,
      openai: llmConfig.openAiModel,
    };
    const modelTag = modelOverride || configuredModels[llmConfig.provider] || "default";
    const modelSlug = modelTag.replace(/[:/]/g, "_");
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const timestamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const filename = `${reportType}_${modelSlug}_${timestamp}.md`;

    const job: CurrentIngestionJob = {
      id:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      filename,
      kbId,
      startedAt: new Date().toISOString(),
      status: "running",
      stage: "generating",
      initiatedBy: initiatedBy ?? null,
    };

    this.currentJob = job;

    this.runGenerationJob(job, reportType, modelOverride).catch((err) => {
      console.error("[IngestionJobManager] Unexpected error running generation job:", err);
    });

    return { started: true, job: { ...job } };
  }

  private async runGenerationJob(
    job: CurrentIngestionJob,
    reportType: ReportType,
    modelOverride?: string
  ): Promise<void> {
    try {
      // Stage 1: Generate
      const request = createRequest(reportType);
      const provider = modelOverride
        ? getLLMProviderForModel(modelOverride)
        : getLLMProvider();
      const response = await provider.chat(
        [{ role: "user", content: request.prompt }],
        { maxTokens: GENERATION_MAX_TOKENS }
      );
      const text = response.content;
      if (!text.trim()) {
        throw new Error("EMPTY_GENERATION_RESULT");
      }

      // Stage 2: Extract Metadata
      if (this.currentJob?.id === job.id) {
        this.currentJob.stage = "extracting_metadata";
      }
      const known = buildKnownMetadata(request, job.filename);
      const metadata = await completeMetadata(request, known, text, modelOverride);

      // Stage 3: Indexing
      if (this.currentJob?.id === job.id) {
        this.currentJob.stage = "indexing";
      }
      const outForm = new FormData();
      outForm.append("file", new File([text], job.filename, { type: "text/markdown" }));
      outForm.append("metadata", JSON.stringify(metadata));

      const endpoint = reportType.replace(/_/g, "-") as TypedIngestEndpoint;
      const result = await ingestTypedDocument(endpoint, outForm);

      this.lastJob = {
        success: true,
        filename: job.filename,
        kbId: job.kbId,
        chunkCount: result.chunk_count,
        initiatedBy: job.initiatedBy ?? null,
        completedAt: new Date().toISOString(),
      };
      this.currentJob = null;
    } catch (err) {
      console.error("[IngestionJobManager] Generation failed:", err);
      const errorMessage = err instanceof Error ? err.message : String(err);
      this.lastJob = {
        success: false,
        filename: job.filename,
        kbId: job.kbId,
        error: errorMessage,
        initiatedBy: job.initiatedBy ?? null,
        completedAt: new Date().toISOString(),
      };
      this.currentJob = null;
    }
  }

  private async runJob(
    job: CurrentIngestionJob,
    file: File,
    modelOverride?: string
  ): Promise<void> {
    try {
      // Stage 1: Extract Text
      let text = "";
      try {
        text = await extractDocumentText(file);
      } catch (err) {
        console.warn(
          "[IngestionJobManager] Text extraction failed, proceeding with empty text:",
          err
        );
      }

      // Stage 2: Extract Metadata
      if (this.currentJob?.id === job.id) {
        this.currentJob.stage = "extracting_metadata";
      }

      let metadataJson: string;
      try {
        if (text) {
          const metadata = await extractCustomMetadata(text, modelOverride);
          metadataJson = JSON.stringify(metadata);
        } else {
          metadataJson = JSON.stringify(DEFAULT_METADATA);
        }
      } catch {
        metadataJson = JSON.stringify(DEFAULT_METADATA);
      }

      // Stage 3: Indexing
      if (this.currentJob?.id === job.id) {
        this.currentJob.stage = "indexing";
      }

      const outForm = new FormData();
      outForm.append("file", file);
      outForm.append("metadata", metadataJson);

      const result = await ingestIntoKnowledgeBase(job.kbId, outForm);

      // Completed successfully
      this.lastJob = {
        success: true,
        filename: job.filename,
        kbId: job.kbId,
        chunkCount: result.chunk_count,
        initiatedBy: job.initiatedBy ?? null,
        completedAt: new Date().toISOString(),
      };
      this.currentJob = null;
    } catch (err) {
      console.error("[IngestionJobManager] Ingestion failed:", err);
      const errorMessage = err instanceof Error ? err.message : String(err);
      this.lastJob = {
        success: false,
        filename: job.filename,
        kbId: job.kbId,
        error: errorMessage,
        initiatedBy: job.initiatedBy ?? null,
        completedAt: new Date().toISOString(),
      };
      this.currentJob = null;
    }
  }

  /**
   * Reset the current state. Useful for test suites or resets.
   */
  public reset(): void {
    this.currentJob = null;
    this.lastJob = null;
    this.seeding = null;
  }
}

declare global {
  var __ingestionJobManager: IngestionJobManager | undefined;
}

export const jobManager =
  globalThis.__ingestionJobManager ??
  (globalThis.__ingestionJobManager = new IngestionJobManager());
