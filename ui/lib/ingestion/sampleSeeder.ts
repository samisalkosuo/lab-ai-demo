/**
 * Automatic seeding of the built-in Knowledge Bases with the bundled sample documents.
 *
 * Runs once per server process, in the background (see instrumentation.ts):
 *   1. Waits until the Ingestion API answers and lists the five built-in KBs.
 *   2. Seeds only on a fresh install, i.e. when ALL built-in KBs have 0 documents.
 *      There is no resume: a half-seeded install stays half-seeded.
 *   3. Ingests the documents sequentially, KB by KB, through the typed ingest endpoints,
 *      using the metadata records of `sample-documents/<folder>/metadata.json`.
 *
 * Ingestion can fail for a long time after a fresh deployment (Docling or the Ollama
 * embedding model is still starting), so transient errors are retried with back-off.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { SEED_SAMPLE_DOCUMENTS } from "@/lib/config";
import {
  listKnowledgeBases,
  type TypedIngestEndpoint,
} from "@/lib/ingestion/client";
import { jobManager } from "@/lib/ingestion/jobManager";

/** Built-in KBs in the order they are filled. `folder` is under `sample-documents/`. */
const SEED_PLAN: ReadonlyArray<{
  kbId: string;
  folder: string;
  endpoint: TypedIngestEndpoint;
}> = [
  { kbId: "building-inspection", folder: "building_inspections", endpoint: "building-inspection" },
  { kbId: "doctor-visit", folder: "doctor_visits", endpoint: "doctor-visit" },
  { kbId: "project-update", folder: "project_updates", endpoint: "project-update" },
  { kbId: "social-services-visit", folder: "social_services_visit", endpoint: "social-services-visit" },
  { kbId: "traffic-incident", folder: "traffic_incidents", endpoint: "traffic-incident" },
];

const LOG = "[SampleSeeder]";
const POLL_MIN_MS = 5_000;
const POLL_MAX_MS = 30_000;
/** Give up waiting for the Ingestion API / one document after this long. */
const GIVE_UP_AFTER_MS = 60 * 60 * 1000;
const BUSY_RETRY_MS = 2_000;

declare global {
  var __sampleSeederStarted: boolean | undefined;
}

interface SampleDocument {
  kbId: string;
  endpoint: TypedIngestEndpoint;
  filePath: string;
  fileName: string;
  metadataJson: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** HTTP status attached to errors thrown by the Ingestion API client, if any. */
function httpStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

/**
 * Start the seeding in the background. Safe to call more than once; only the first call
 * per process does anything. Never throws.
 */
export function startSampleSeeding(): void {
  if (!SEED_SAMPLE_DOCUMENTS) {
    console.log(`${LOG} Disabled (SEED_SAMPLE_DOCUMENTS=false).`);
    return;
  }
  if (globalThis.__sampleSeederStarted) return;
  globalThis.__sampleSeederStarted = true;

  seed().catch((err) => {
    console.error(`${LOG} Stopped by an unexpected error:`, err);
  });
}

async function seed(): Promise<void> {
  const isFresh = await waitForFreshInstall();
  if (!isFresh) return;

  const docsByKb = await loadSampleDocuments();
  const total = docsByKb.reduce((n, docs) => n + docs.length, 0);
  if (total === 0) {
    console.warn(`${LOG} No sample documents found; nothing to seed.`);
    return;
  }

  console.log(`${LOG} Fresh install: seeding ${total} sample documents into ${docsByKb.length} knowledge bases.`);
  let ingested = 0;
  let failed = 0;

  try {
    for (const docs of docsByKb) {
      for (let i = 0; i < docs.length; i++) {
        jobManager.setSeeding({ kbId: docs[i].kbId, docsDone: i, docsTotal: docs.length });
        if (await ingestWithRetry(docs[i])) {
          ingested++;
        } else {
          failed++;
        }
      }
      jobManager.setSeeding({
        kbId: docs[docs.length - 1].kbId,
        docsDone: docs.length,
        docsTotal: docs.length,
      });
    }
  } catch (err) {
    console.error(`${LOG} Aborted: ${errorText(err)}`);
    failed = total - ingested;
  } finally {
    jobManager.setSeeding(null);
  }
  console.log(`${LOG} Done: ${ingested} ingested, ${failed} failed or skipped.`);
}

/**
 * Wait until the Ingestion API lists all built-in KBs, then decide.
 * Returns true when all of them are empty, false when seeding must not run.
 */
async function waitForFreshInstall(): Promise<boolean> {
  const deadline = Date.now() + GIVE_UP_AFTER_MS;
  let delay = POLL_MIN_MS;
  let lastError = "";

  while (Date.now() < deadline) {
    try {
      const all = await listKnowledgeBases();
      const builtIn = SEED_PLAN.map((p) => all.find((kb) => kb.id === p.kbId));
      if (builtIn.every((kb) => kb !== undefined)) {
        const populated = builtIn.filter((kb) => (kb?.document_count ?? 0) > 0);
        if (populated.length === 0) return true;
        console.log(
          `${LOG} Skipped: ${populated.length} of ${SEED_PLAN.length} built-in knowledge bases already have documents` +
            " (seeding only runs when all of them are empty)."
        );
        return false;
      }
      lastError = "built-in knowledge bases not created yet";
    } catch (err) {
      lastError = errorText(err);
    }
    console.log(`${LOG} Waiting for the Ingestion API (${lastError}); retrying in ${delay / 1000}s.`);
    await sleep(delay);
    delay = Math.min(delay * 2, POLL_MAX_MS);
  }

  console.warn(`${LOG} Gave up waiting for the Ingestion API: ${lastError}`);
  return false;
}

/** Read the metadata.json files and pair every record with its document file. */
async function loadSampleDocuments(): Promise<SampleDocument[][]> {
  const root = path.join(process.cwd(), "sample-documents");
  const result: SampleDocument[][] = [];

  for (const plan of SEED_PLAN) {
    const dir = path.join(root, plan.folder);
    const docs: SampleDocument[] = [];
    try {
      const records: unknown = JSON.parse(await readFile(path.join(dir, "metadata.json"), "utf-8"));
      for (const record of Array.isArray(records) ? records : [records]) {
        const fileName = (record as { document?: unknown } | null)?.document;
        if (typeof fileName !== "string" || !fileName) continue;
        docs.push({
          kbId: plan.kbId,
          endpoint: plan.endpoint,
          filePath: path.join(dir, fileName),
          fileName,
          metadataJson: JSON.stringify(record),
        });
      }
    } catch (err) {
      console.warn(`${LOG} Cannot read the sample documents of ${plan.kbId}: ${errorText(err)}`);
    }
    if (docs.length > 0) result.push(docs);
  }
  return result;
}

/**
 * Ingest one document. Retries while the job lock is busy or the Ingestion API fails
 * transiently (network error or 5xx), until the deadline. A 4xx answer or an unreadable
 * file skips the document. Returns true on success. Throws when the deadline passes, which
 * aborts the whole seeding (the dependency is not coming up).
 */
async function ingestWithRetry(doc: SampleDocument): Promise<boolean> {
  let file: File;
  try {
    file = new File([await readFile(doc.filePath)], doc.fileName, { type: "text/markdown" });
  } catch (err) {
    console.warn(`${LOG} Skipping ${doc.fileName}: ${errorText(err)}`);
    return false;
  }

  const deadline = Date.now() + GIVE_UP_AFTER_MS;
  let delay = POLL_MIN_MS;

  while (Date.now() < deadline) {
    try {
      const outcome = await jobManager.runSeedDocument(doc.kbId, doc.endpoint, file, doc.metadataJson);
      if (outcome.busy) {
        await sleep(BUSY_RETRY_MS);
        continue;
      }
      console.log(`${LOG} ${doc.kbId}: ingested ${doc.fileName} (${outcome.chunkCount} chunks).`);
      return true;
    } catch (err) {
      const status = httpStatus(err);
      if (status !== undefined && status >= 400 && status < 500) {
        console.warn(`${LOG} Skipping ${doc.fileName}: ${errorText(err)}`);
        return false;
      }
      console.log(`${LOG} ${doc.fileName} not ingested yet (${errorText(err)}); retrying in ${delay / 1000}s.`);
      await sleep(delay);
      delay = Math.min(delay * 2, POLL_MAX_MS);
    }
  }
  throw new Error(`timed out ingesting ${doc.fileName}`);
}
