# Sample documents auto-seed plan

## Top-Level Overview

**Goal.** A fresh install (OpenShift first, local too) must not show five empty built-in knowledge bases. On startup the UI detects that all 5 built-in KBs have 0 documents and ingests the 50 sample documents (5 KBs x 10 docs). KBs are filled one after another (building inspections, doctor visits, project updates, social services visits, traffic incidents) so the user watches them fill up.

**Decisions (confirmed with the user).**
- Seed only on a fresh install: all 5 built-in KBs have 0 documents. If a user later empties one KB, nothing is re-added.
- The samples move from root `documents/` to `ui/sample-documents/` (root `documents/` is deleted). The UI Docker build context is `ui/`, so the images carry the samples. `tools/ingest_sample_data.py` and the docs point to the new path.
- The seeder lives in the UI (Next.js) process, started from `ui/instrumentation.ts`. It reuses the existing single-job lock, typed-ingest client and status polling.
- It waits and retries until Db2, Docling and the Ollama embedding model respond (Ollama pulls models after the pod starts on OpenShift).
- Sequential, in KB order.
- Progress is an extension of the existing ingestion status: a seeding state (KB, done/total) shown as a translated banner. KB pages and counts refresh as each document finishes.
- `SEED_SAMPLE_DOCUMENTS` (default `true`) turns it off. It is exposed in `config.ini.sample` `[ui]`.
- Manual uploads get the existing "already processing" answer while seeding runs.

**Non-goals.** No change to the ingestion Java service, no DB schema change, no persistent "seeded" marker, no re-seeding per KB. Local environment with a populated DB is unaffected (detection finds KBs non-empty).

**Key findings (evidence).**
- The ingestion service ([`SchemaInit.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java)) creates the 5 `KNOWLEDGE_BASES` rows (ids `building-inspection`, `doctor-visit`, `project-update`, `social-services-visit`, `traffic-incident`) but ingests nothing.
- Each sample folder has a `metadata.json` (array; each record has `document` = file name in the same folder, `document_type`, plus type fields). [`tools/ingest_sample_data.py`](../tools/ingest_sample_data.py) POSTs `file` and `metadata` (the record) to `/documents/ingest/<type>`. Its docstring wrongly mentions a `docs/` subfolder; the files are in the same folder as `metadata.json`.
- UI already has [`ingestTypedDocument`](../ui/lib/ingestion/client.ts) and [`listKnowledgeBases`](../ui/lib/ingestion/client.ts) (with `document_count`), the singleton [`jobManager`](../ui/lib/ingestion/jobManager.ts) with a one-job lock, and [`IngestionContext`](../ui/lib/context/IngestionContext.tsx) polling `/api/knowledge-bases/ingest/status` (2 s while running, 5 s idle; refresh listeners fire when `lastJob.completedAt` changes).
- [`ui/Dockerfile`](../ui/Dockerfile) uses Next.js standalone output, so non-traced files such as sample documents must be copied explicitly into the runtime stage. There is no `instrumentation.ts` yet.
- OpenShift install ([`aidemo.py`](../aidemo.py) `cmd_ocp_install`) builds the `ui` image from `ui/` with `make_build_archive` (honours `ui/.dockerignore`), so files under `ui/` reach the cluster build with no `aidemo.py` change.
- Seeded-KB `stored_category` values (`building_inspection`, ...) map to typed endpoints by replacing `_` with `-` (same rule as `startGenerationJob`).

## Sub-Tasks

### 1. Move sample documents into `ui/` and update references
- **Intent.** Make the sample documents part of the UI build context so every image (local and OpenShift) contains them, with one source of truth.
- **Expected Outcomes.** Root `documents/` no longer exists. `ui/sample-documents/<building_inspections|doctor_visits|project_updates|social_services_visit|traffic_incidents>/` hold the same files, `metadata.json` files and the README. No link in current docs points to the old path.
- **Todo List.**
  1. Move `documents/` to `ui/sample-documents/` (keep folder and file names unchanged).
  2. Fix the docstring in `tools/ingest_sample_data.py` (no `docs/` subfolder; mention `ui/sample-documents` as the example directory).
  3. Update links in root `README.md` (line 165 area) and in `ui/sample-documents/README.md` if it has relative links.
  4. Search `ARCHITECTURE.md`, `ingestion-openliberty/README.md`, `ui/README.md` for the root `documents/` folder and update. Leave historical files under `plans/` unchanged.
  5. Confirm `ui/.dockerignore` and `ui/.gitignore` do not exclude the new folder.
- **Relevant Context.** `documents/` tree; `tools/ingest_sample_data.py`; `README.md`; `ui/.dockerignore`. Note: many `documents/` grep hits are the unrelated URL route `/documents/...` and must not be touched.
- **Status.** [x] done. 56 files moved with `git mv`; `README.md` (notice and tools line) and `tools/ingest_sample_data.py` updated. `ARCHITECTURE.md`, `ingestion-openliberty/README.md` and `ui/README.md` had no references to the old folder. `ui/.dockerignore` and `ui/.gitignore` do not exclude the new folder.

### 2. Seeder core (server side, UI process)
- **Intent.** Detect a fresh install and ingest the samples sequentially, reliably, even while dependent services are still starting.
- **Expected Outcomes.** A server-only module that, once per process start: exits quietly if disabled or if any built-in KB already has documents; otherwise waits for readiness and ingests all 50 documents in KB order using the typed ingest endpoint with the metadata record as the `metadata` field and the `.md` file as `file`. Retries with back-off on 5xx / connection errors (ingestion not up, Docling or embedding model not ready). Skips a document that fails permanently and continues; logs a summary.
- **Todo List.**
  1. Add `SEED_SAMPLE_DOCUMENTS` (default true) to the UI config module `ui/lib/config.ts`.
  2. Create `ui/lib/ingestion/sampleSeeder.ts` (name may vary):
     - fixed ordered list of the 5 KBs: folder, KB id, typed endpoint, display key;
     - read `metadata.json` per folder from `sample-documents/` resolved from `process.cwd()` (standalone server runs in `/app`);
     - freshness check: `listKnowledgeBases()` returns the 5 seeded KBs with `document_count` all 0 (retry until the call succeeds);
     - loop per document: build `File` and `FormData`, call `ingestTypedDocument`; retry on failure with capped back-off; when the global lock is busy (manual upload) wait and retry.
  3. Extend `jobManager` (`ui/lib/ingestion/jobManager.ts`) with a seeding runner that sets `currentJob` per document (filename, `kbId`, stage `indexing`, `initiatedBy: "system"`) and records `lastJob` per completed document so the existing completion listeners fire. Add a `seeding` object (`kbId`, `done`, `total`, `docsDone`, `docsTotal`) to the state and `IngestionStatusResponse`; clear it when finished. Keep the lock semantics: a manual upload during seeding gets `ALREADY_PROCESSING`.
  4. Make sure two concurrent starts cannot run the seeder twice (module-level guard on `globalThis`, as `jobManager` does).
- **Relevant Context.** `ui/lib/ingestion/jobManager.ts` (`startGenerationJob` shows the endpoint mapping and the lock pattern); `ui/lib/ingestion/client.ts` (`ingestTypedDocument`, `listKnowledgeBases`, `getHealth`); `ui/lib/knowledge-bases/types.ts` (KB config and ordering); `tools/ingest_sample_data.py` (metadata-to-endpoint mapping); `ui/lib/config.ts`.
- **Status.** [x] done (code written, type-check and eslint clean; runtime check happens in sub-task 3 once the hook exists). Added `SEED_SAMPLE_DOCUMENTS` in `ui/lib/config.ts`; `jobManager` got `seeding` state, `setSeeding` and `runSeedDocument` (holds the job lock, `initiatedBy: system`); new `ui/lib/ingestion/sampleSeeder.ts` exporting `startSampleSeeding()`. Behaviour: waits for the Ingestion API with back-off (gives up after 60 min), seeds only when all 5 built-in KBs have 0 documents, retries a document on busy lock / network / 5xx errors (aborts the whole seeding after 60 min on one document), skips on 4xx. Status route needs no change: it returns `getStatus()` which now includes `seeding`. Typed ingest sends only the metadata record, no LLM involved (confirmed: `ingestBuildingInspection` embeds only).

### 3. Startup hook
- **Intent.** Start the seeder automatically when the UI server boots, without blocking startup.
- **Expected Outcomes.** On `node server.js`, the seeder starts in the background (not awaited). It does not run during `next build`, in the edge runtime, or in dev hot-reload duplicates.
- **Todo List.**
  1. Add `ui/instrumentation.ts` exporting `register()`; only when `process.env.NEXT_RUNTIME === "nodejs"` dynamically import and start the seeder (fire and forget, errors logged).
  2. Verify the build (`npm run build`) does not execute the seeder (guard against the build phase, e.g. `NEXT_PHASE`).
- **Relevant Context.** Next.js `instrumentation.ts` convention; `ui/next.config.ts` (standalone output).
- **Status.** [x] done. Added `ui/instrumentation.ts` (nodejs runtime only, skipped in the production-build phase, not awaited). Verified with `next dev` against a throwaway mock Ingestion API: waits through 503s, retries a 502, ingests 50 documents in the planned KB order (10 per KB, metadata sent with every file), and skips (0 posts) when one KB already has documents. `tsc --noEmit` clean. Not verified here: `npm run build` fails on this machine with `EPERM` while Next deletes `ui/.next/standalone` (OneDrive folder), unrelated to the code; re-run it in sub-task 5/7. `next dev` generates `ui/AGENTS.md` (untracked); delete it after local dev runs. The status endpoint requires a login, so the `seeding` field was not read over HTTP yet.

### 4. Container image
- **Intent.** Ship the samples in the runtime image, because Next.js standalone tracing does not include them.
- **Expected Outcomes.** `/app/sample-documents` exists in the image and is readable by user `nextjs`. Local `aidemo.py build ui` and OpenShift `ocp-install` produce images that contain it.
- **Todo List.**
  1. In `ui/Dockerfile` runtime stage add `COPY --from=builder --chown=nextjs:nodejs /app/sample-documents ./sample-documents`.
  2. Confirm the OpenShift build archive (`make_build_archive`) includes `ui/sample-documents` (no `.dockerignore` entry excludes it). No `aidemo.py` change is expected.
- **Relevant Context.** `ui/Dockerfile`; `aidemo.py` `make_build_archive`, `cmd_ocp_install`; `kubernetes/imagestream-buildconfig.yaml`.
- **Status.** [x] done. `ui/Dockerfile` runtime stage now copies `/app/sample-documents` (owned by `nextjs`). Verified: `podman build ui` succeeds (full `next build` + TypeScript pass in the container, so the earlier local `EPERM` was only the OneDrive folder); the image has 56 files under `/app/sample-documents`, running as uid 1001; the standalone production server in the container seeded 50 documents into a mock Ingestion API. The OpenShift build archive (`make_build_archive` on `ui/`) contains all 56 sample files, so `aidemo.py` needed no change. Test image and mock were removed.

### 5. Progress visibility in the UI
- **Intent.** The user sees each KB fill up during seeding.
- **Expected Outcomes.** While seeding, a banner reads like "Loading sample documents: Building Inspections, 3 of 10". It disappears when seeding ends (a final success banner is optional if it reuses existing styling). KB lists, counts and the sidebar/system page refresh as documents complete, using the existing completion listeners. No hardcoded text.
- **Todo List.**
  1. Make `/api/knowledge-bases/ingest/status` return the new `seeding` field (no response shape break for existing fields).
  2. In `IngestionContext` expose `seeding`, keep fast polling (2 s) while seeding is active (also in the gap between two documents), and render the seeding banner. The first fetch must not treat old completions as new.
  3. Check that the KB page, `useKnowledgeBases` and the system page re-fetch counts on `onIngestionComplete` / `kb-changed`. Add a refresh on completion where one is missing (for example `useKnowledgeBases` listens only to `kb-changed`).
  4. Add message keys under `knowledgeBases.*` (for example `seedingProgress` with ICU `{kb}`, `{done}`, `{total}`; KB display name looked up by key, not by English text) to `en.json`, `fi.json`, `sv.json`, `da.json`, `no.json` with real translations.
  5. Run `npm run i18n:check`, `npm run build`, `npm run lint` in `ui/`.
- **Relevant Context.** `ui/lib/context/IngestionContext.tsx`; `ui/app/api/knowledge-bases/ingest/status/route.ts`; `ui/lib/knowledge-bases/useKnowledgeBases.ts`; `ui/components/system/SystemPage.tsx`; `ui/components/layout/AppSidebar.tsx`; `ui/messages/*.json`; AGENTS.md i18n rules.
- **Status.** [x] done (code level). `IngestionContext` exposes `seeding`, polls fast while it is set (without making `isProcessing` true, so upload/generate buttons are not disabled in the gaps) and renders a stacked info banner `knowledgeBases.seedingProgress` (KB name from `common.knowledgeBases.<id>`); per-document success banners stay off because `initiatedBy` is `system`. `useKnowledgeBases` now reloads silently (no skeleton) on every ingestion completion, which refreshes sidebar, overview and system-page counts; the KB list page already did `router.refresh()` for its own KB. Message added to en, fi, sv, da, no. `npm run i18n:check` OK (581 keys x 5 languages), `tsc --noEmit` clean, eslint: one `react-hooks/set-state-in-effect` error in `useKnowledgeBases.ts` that exists identically on `HEAD`. Not verified: the banner and live refresh in a browser and the `seeding` field over HTTP (every page and API route needs a login, LDAP not available here); do this on the real stack in sub-task 7.

### 6. Configuration and documentation
- **Intent.** Make the behaviour discoverable and switchable on both platforms.
- **Expected Outcomes.** `config.ini.sample` `[ui]` documents `ENV_SEED_SAMPLE_DOCUMENTS=true`. README / OpenShift docs describe auto-seeding: when it runs, how to turn it off, how long it takes (embedding model must be pulled first), and that it only runs when all 5 built-in KBs are empty.
- **Todo List.**
  1. Add `ENV_SEED_SAMPLE_DOCUMENTS=true` with a short comment to `config.ini.sample` `[ui]`.
  2. Update root `README.md` and `ui/README.md` (OpenShift install and first-run notes).
  3. Note that `tools/ingest_sample_data.py` remains the manual/local alternative.
- **Relevant Context.** `config.ini.sample`; `README.md`; `ui/README.md`.
- **Status.** [x] done. `config.ini.sample` `[ui]` has `ENV_SEED_SAMPLE_DOCUMENTS=true` with a comment. Root `README.md` ("Loading sample data") describes auto-seeding and keeps `tools/ingest_sample_data.py` as the manual alternative; `kubernetes/README.md` Notes bullet covers OpenShift (empty-KB condition, waits for the embedding model, no resume, opt-out, `oc logs deploy/aidemo-ui`); `ui/README.md` has `SEED_SAMPLE_DOCUMENTS` in the environment variable table.

### 7. Verification
- **Intent.** Prove the whole flow, since it depends on several services.
- **Expected Outcomes.** On a fresh stack (OpenShift, or local after `db2-reset`) all 5 KBs end with 10 documents in the stated order; a second restart does nothing; with a populated DB nothing is ingested; `SEED_SAMPLE_DOCUMENTS=false` skips; a manual upload during seeding is rejected cleanly and works afterwards.
- **Todo List.**
  1. `npm run i18n:check`, `npm run build`, `npm run lint` in `ui/`; type-check passes.
  2. Test on a fresh OpenShift install (`aidemo.py ocp-install`): observe `oc logs` of the UI pod (waiting for dependencies, then 50 ingests) and the UI banner while the embedding model is still pulling.
  3. Restart the UI pod: log shows "KBs not empty, skip".
  4. Optional local check with `aidemo.py db2-reset` then rebuild/restart `ui` (do not run on the user's populated local DB without asking).
- **Relevant Context.** `aidemo.py` (`ocp-install`, `ocp-status`, `db2-reset`).
- **Status.** [x] done on OpenShift (fresh `aidemo` namespace, `python aidemo.py ocp-install`). `i18n:check` OK (581 keys x 5 languages), `tsc` clean, eslint: only the pre-existing `set-state-in-effect` error in `useKnowledgeBases.ts` among the changed files. `npm run build` fails locally with `EPERM` (OneDrive), but the in-cluster image build ran it successfully. UI pod log: waited for the Ingestion API (3 retries), started seeding, one retry on a 500, then ingested in order and ended with `Done: 50 ingested, 0 failed or skipped.` The Ingestion API showed 10 documents in each of the 5 KBs. After `oc rollout restart deploy/aidemo-ui` the log said `Skipped: 5 of 5 built-in knowledge bases already have documents`. Not verified: banner and live KB refresh in a browser, `SEED_SAMPLE_DOCUMENTS=false`, manual upload during seeding, and the local `db2-reset` test (would wipe the populated local DB).

## Risks / notes
- The embedding model may not exist for many minutes on OpenShift. The seeder must tolerate this without crash loops; it is a background loop, so UI readiness is not affected.
- Seeding runs inside the UI pod; if the pod restarts mid-seed, KBs are partly filled and the "all 5 empty" check fails, so the rest is not seeded. Decision (confirmed with the user): no resume. A half-seeded install stays half-seeded; the seeder logs a clear message when it skips because some KBs already have documents.
- Typed ingest receives the metadata from `metadata.json`, so no LLM metadata extraction is needed for seeding (to be confirmed during sub-task 2).
