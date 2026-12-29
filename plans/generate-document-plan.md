# Generate document in built-in knowledge bases — plan

## Top-Level Overview

**Goal.** Each of the 5 built-in knowledge bases (KBs) gets a "Generate document" button beside "Stats". One click creates a synthetic document with the user's selected AI model and provider, using the prompts and random parameters from [`local/report-generator.py`](../local/report-generator.py). The document is ingested automatically. When the job is done, the user sees it after a page refresh. The existing auto-refresh also fires.

**Approach.**
- Port the Python generator to TypeScript in `ui/lib/`. The prompt text is copied verbatim. The option lists, random pickers and the `municipalities` list are ported too. The only change is that every random date falls between today and 14 days earlier.
- Reuse the existing background-job machinery: `jobManager` (single global lock), status polling, top-bar `ProcessingBadge`, banner notifications and `onIngestionComplete` → `router.refresh()`.
- Set metadata from the random parameters before generation. One extra LLM call fills only the fields still missing (fields the LLM invents inside the document, plus the summary). On failure those fields are null.
- Ingest through the typed endpoint `/documents/ingest/<type>`, the same one [`tools/ingest_sample_data.py`](../tools/ingest_sample_data.py) uses. The generic `/knowledge-bases/{id}/ingest` stores generic metadata that the seeded KBs' filters and charts do not read.

**Non-goals.**
- No change to `local/report-generator.py`.
- No generation for custom (non-seeded) KBs.
- No save to the `documents/` folder.
- No new auto-refresh mechanism.
- No count or options UI. The user only clicks.

**Flow.**
1. The user clicks the button on a built-in KB page.
2. `POST /api/knowledge-bases/{id}/generate` returns 202 and starts the job.
3. The job runs these stages: generating → extracting_metadata → indexing → completed or failed.
4. The top-bar badge and banner show progress. The document list refreshes on completion.

## Decisions (confirmed with user)

| Topic | Decision |
|---|---|
| Implementation language | Port to TypeScript; Python script unchanged |
| Dates | Random between today and 14 days ago, for all report types |
| Model and provider | `SELECTED_MODEL_{PROVIDER}` cookie → `getLLMProviderForModel`; fall back to `getLLMProvider()` |
| Metadata | Known parameters mapped directly; one LLM call for missing fields and summary; null on failure |
| Ingestion target | Typed endpoint `/documents/ingest/<type>` |
| Concurrency | Same single-job lock as uploads; 409 if busy |
| Scope | Seeded KBs only |

## Sub-Tasks

### 1. Port generator to TypeScript (prompts, options, random parameters)

**Intent.** A server-side module that, per KB, returns the filled prompt and the parameters used. The prompt text and option values must match the Python script exactly.

**Expected Outcomes.**
- `ui/lib/generation/` contains the verbatim prompt templates, the municipalities list, the option lists and one parameter-creator per report type.
- A single function `createRequest(reportType)` returns `{ params, prompt }`.
- All date parameters are random within the last 14 days (0–14 days back, inclusive). Date format stays as in the script (`DD.MM.YYYY`).
- Parameters that are not dates keep the script's ranges: `construction_year` from 1970 to the current year, `quarter` from the last 3 years, and so on.

**Todo List.**
1. Create the module files, for example `reportTemplates.ts`, `reportParameters.ts` and `reportTypes.ts`.
2. Copy the 5 `PROMPT_TEMPLATES` strings verbatim. Implement `{placeholder}` substitution equivalent to Python `format_map`.
3. Port `municipalities`, `get_industry`, `get_project_name`, `get_quarter`, `get_project_stage`, `get_primary_blocker`, `get_visit_type`, `get_household_composition`, and `get_case_severity` (with its weights).
4. Port the weighted `number_of_vehicles` list for traffic incidents.
5. Port the five `create_*_request` functions. Replace the date window (730, 1000 or 365 days) with 14 days.
6. Map KB slug or stored category to report type (`doctor_visit`, `traffic_incident`, `building_inspection`, `project_update`, `social_services_visit`).
7. Add a unit-style sanity check (script or test) that every placeholder in every template is covered by the generated parameters.

**Relevant Context.**
- `local/report-generator.py` lines 29–143 (templates), 145–179 (municipalities), 182–463 (pickers and creators), 466–468 (`fill_prompt`).
- `ui/lib/knowledge-bases/types.ts` (`storedCategory` per KB).

**Status.** `[x] done`

**Implementation notes.**
- Files: `ui/lib/generation/{reportTypes,reportTemplates,reportParameters,index}.ts` and the check script `ui/scripts/check-generation.mjs` (`node scripts/check-generation.mjs` from `ui/`; compares templates and municipalities with the Python script if `python` is on PATH, checks placeholder coverage and the 0–14 day date window).
- Validation: `npx tsc --noEmit` passes. `npx eslint lib/generation scripts/check-generation.mjs` is clean. `npm run lint` shows 17 problems (8 errors, 9 warnings) in other, untouched files (`useKnowledgeBases.ts`, `lib/llm/*`, etc.). They are not caused by this change.
- Main API (import from `@/lib/generation`):
  - `createRequest(reportType)` → `{ reportType, params, prompt }`.
  - `getReportType(kbSlugOrIdOrCategory)` → `ReportType | undefined`. It accepts `doctor-visit` or `doctor_visit`. It returns `undefined` for custom KBs.
  - `AVAILABLE_REPORT_TYPES`, `isReportType`, `fillPrompt`, `getTemplatePlaceholders`, `PROMPT_TEMPLATES`, `DATE_WINDOW_DAYS` (14).
  - Types: `ReportType`, `ReportParams`, `ReportRequest`. Per-type param interfaces are in `reportTypes.ts` (`DoctorVisitParams`, and so on).
- `ReportType` values equal the KB `storedCategory`: `doctor_visit`, `traffic_incident`, `building_inspection`, `project_update`, `social_services_visit`.
- Dates are strings in `DD.MM.YYYY` (the script's `%d.%m.%Y`). They are not yet ISO.

---

### 2. Build typed metadata from parameters and extract the missing fields

**Intent.** Produce the typed metadata JSON the typed ingest endpoints expect, without extracting everything from the text.

**Expected Outcomes.**
- For each report type, the known parameters are mapped to the metadata field names the Java records expect. Field names come from `ingestion-openliberty/.../model/*Metadata.java`.
- `document` is the generated filename and `document_type` is the stored category.
- `title` is `"{location|municipality} - {date}"`, as in the existing samples. Dates are converted to ISO `YYYY-MM-DD`, as in `documents/*/metadata.json`.
- One LLM call on the generated text, with the same model, returns only the fields still missing plus `summary`. It returns JSON, which is parsed defensively. On any failure those fields stay null and the job continues.

**Todo List.**
1. Define the mapping table per type:
   - doctor_visit: `visit_date`, `location`, `patient_age`, `patient_gender`, `severity_level`; the rest is null.
   - traffic_incident: `incident_date`, `municipality`, `number_of_vehicles`, `weather_conditions`; missing `incident_time`, `location`, `incident_number`, `incident_type`, `reporting_officer`, `road_conditions`.
   - building_inspection: `inspection_date`, `country`, `municipality`, `building_type`, `construction_year`; missing `address`, `inspector_name`, `number_of_floors`, `primary_materials`.
   - project_update: `project_title`, `quarter`, `report_date`; missing `company_name`, `reporting_period`, `project_manager`, `percentage_complete`.
   - social_services_visit: `visit_date`, `location`, `visit_type`, `case_severity`; missing `address`, `client_name`, `next_follow_up_date`.
2. Check the existing samples for how each value is stored (for example `severity_level` is a string; `time_of_day` has no metadata field). Follow the sample files `documents/<type>/metadata.json`.
3. Write a focused extraction prompt that lists only the missing fields plus `summary` and asks for JSON only. Reuse the JSON-parsing approach in `ui/lib/knowledge-bases/metadataExtractor.ts`.
4. Merge the extracted values without overwriting known parameters, and coerce numeric fields to integers.

**Parameter keys from sub-task 1** (exact keys in `params`, per `ReportType`):
- `doctor_visit`: `location` (municipality), `date` (DD.MM.YYYY), `patient_age` (number 1–105), `patient_gender` (`"male"|"female"`), `severity` (number 1–5; this is the key, not `severity_level`).
- `traffic_incident`: `municipality`, `country` (`"Finland"`), `date` (DD.MM.YYYY), `number_of_vehicles` (number), `time_of_day` (no metadata field), `weather_conditions`.
- `building_inspection`: `municipality`, `country`, `inspection_date` (DD.MM.YYYY), `construction_year` (number), `building_type`.
- `project_update`: `industry`, `quarter` (e.g. `"Q2 2026"`), `primary_blocker`, `project_name`, `project_stage`. There is no date key. Use `project_name` for `project_title`. Sub-task 2 has to choose `report_date` itself (for example today, or leave it to the LLM).
- `social_services_visit`: `municipality`, `country`, `date` (DD.MM.YYYY), `case_severity` (string: Low, Moderate, High, Urgent or Critical), `household_composition`, `visit_type`.
- Date conversion to ISO must be done in sub-task 2 (`DD.MM.YYYY` → `YYYY-MM-DD`).
- Import the param types from `@/lib/generation/reportTypes` (`ReportParamsByType`, `ReportRequest<T>`) to get typed access per report type.

**Relevant Context.**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/*Metadata.java` (field names and types; `@JsonIgnoreProperties(ignoreUnknown = true)`).
- `ui/lib/knowledge-bases/metadataExtractor.ts` (LLM extraction pattern, `getLLMProviderForModel`, defaults on failure).
- `documents/*/metadata.json` (sample value formats).

**Status.** `[x] done`

**Implementation notes.**
- Files (all in `ui/lib/generation/`, re-exported from `index.ts`):
  - `metadataMapping.ts` — pure, no LLM, no `@/` imports (so the check script can load it): `buildKnownMetadata`, `getMissingFields`, `toIsoDate`, `METADATA_FIELD_NAMES`, `FILLABLE_FIELDS`, types `ReportMetadata` (`Record<string, string | number | null>`), `MetadataValue`, `FieldSpec`.
  - `metadataBuilder.ts` — server-side only (imports `@/lib/llm`, `@/lib/config`): `completeMetadata`, `buildMetadata`.
- Signatures:
  - `buildKnownMetadata(request: ReportRequest, filename: string, now?: Date): ReportMetadata`. The result has every JSON property of the Java record as a key, in record order. Unknown values are `null`.
  - `completeMetadata(request: ReportRequest, known: ReportMetadata, text: string, model?: string): Promise<ReportMetadata>`. One LLM call (`getLLMProviderForModel(model)` or `getLLMProvider()` when `model` is empty; system + user message; text cut to `LLM_EXTRACT_MAX_CHARS`). It asks only for the still-null fillable fields plus `summary`. The reply is parsed defensively (fences stripped, first `{...}` taken). Integers are coerced (`percentage_complete` clamped to 0–100), dates must be ISO (or DD.MM.YYYY, which is converted), `incident_time` is `HH:MM`, and invalid values stay null. It never overwrites a non-null value and never throws; on any failure it returns `known` unchanged (copy).
  - `buildMetadata(request, filename, text, model?)` = `buildKnownMetadata` + `completeMetadata`.
- Field decisions (resolves the Open Point on sample metadata):
  - Dates are ISO `YYYY-MM-DD`.
  - `doctor_visit.severity_level` = `String(params.severity)` (`"1"`..`"5"`). The samples have `null`, but the KB filter and the breakdown chart read this field (`ui/lib/knowledge-bases/types.ts`) and the DB column is a string (`Db2Store`), so the parameter is used.
  - `social_services_visit.location` = `"{municipality}, {country}"`, as in the samples. `address`, `client_name` and `next_follow_up_date` come from the LLM.
  - `project_update.report_date` = last day of the report quarter, capped at today (e.g. `Q2 2025` → `2025-06-30`; the current quarter → today). The params have no date, and this keeps the date consistent with `quarter`. `reporting_period`, `company_name`, `project_manager` and `percentage_complete` come from the LLM.
  - `traffic_incident`: `time_of_day` has no metadata field and is not mapped. `location`, `incident_time`, `incident_number`, `incident_type`, `reporting_officer` and `road_conditions` come from the LLM. `weather_conditions` is taken from the parameter (the samples show the LLM repeating it in `road_conditions`).
  - `building_inspection`: `address`, `inspector_name`, `number_of_floors` and `primary_materials` come from the LLM.
  - Titles: doctor_visit `"{location} - {date}"`, traffic_incident `"{municipality} - {date}"`, building_inspection `"{building_type} - {municipality} - {date}"`, project_update `"{project_title} - {quarter}"`, social_services_visit `"{visit_type} - {location} - {date}"`. These match the samples, except that the traffic and building samples use LLM-chosen type text (`collision`, `Residential (Apartment Block)`); the parameter values are used instead.
  - `summary` always comes from the LLM (null on failure).
- Check: `node scripts/check-generation.mjs` (from `ui/`) now also checks that the metadata keys equal the `@JsonProperty` names of each Java record, that fillable fields exist in the record, ISO dates, the null / non-null split per type, titles, the project `report_date` rule and `toIsoDate`.
- Validation: `npx tsc --noEmit` passes; `npx eslint lib/generation scripts/check-generation.mjs` is clean; the check script passes. `completeMetadata` itself (LLM call) was not run against a live provider.
- **What sub-task 3 must call** (after the generated text is non-empty):
  ```ts
  import { createRequest, buildKnownMetadata, completeMetadata, getReportType } from "@/lib/generation";
  const request = createRequest(reportType);              // before generating; request.prompt is the user message
  // ... text = (await provider.chat([{ role: "user", content: request.prompt }])).content
  const known = buildKnownMetadata(request, filename);    // filename = {report_type}_{model_slug}_{YYYYMMDD_HHMMSS}.md
  const metadata = await completeMetadata(request, known, text, modelOverride); // stage: extracting_metadata
  // post JSON.stringify(metadata) as the `metadata` form field, with the .md `file`, to /documents/ingest/<report-type-with-dashes>
  ```
  `buildMetadata(request, filename, text, model)` does the last two calls in one. Use the same `modelOverride` as for generation.

---

### 3. Extend job manager with a generate job

**Intent.** Run generation, metadata extraction and ingestion as one background job that shares the existing lock and status channel.

**Expected Outcomes.**
- `jobManager.startGenerationJob(kbId, modelOverride, initiatedBy)` returns started or `ALREADY_PROCESSING`, like `startJob`.
- A new stage `generating` is added to `IngestionStage`. It is the first stage of a generation job.
- The job's `filename` is known at start (`{report_type}_{model_slug}_{YYYYMMDD_HHMMSS}.md`), so the existing top-bar badge text shows it.
- On success, `lastJob` carries `kbId`, `filename` and `chunkCount`. On failure, it carries an error string. No partial document is left in the KB.

**Todo List.**
1. Add the `generating` stage to the `IngestionStage` type. Check consumers of the type (`IngestionContext.tsx`, `Header.tsx`, status route) for exhaustive handling.
2. Implement `startGenerationJob` and a private `runGenerationJob` next to `runJob`. Do not refactor `runJob`.
3. The job runs in this order: build request (task 1); call the provider's `chat()` with the filled prompt as one user message and no system message; build metadata (task 2); ingest.
4. Add a client function in `ui/lib/ingestion/client.ts` that posts `file` (the `.md` as a `File`) and `metadata` to the typed endpoint for the report type. Typed endpoint paths are `building-inspection`, `doctor-visit`, `project-update`, `social-services-visit` and `traffic-incident`.
5. If the generated text is empty, fail the job with a translated-key error code. Do not ingest.
6. Keep the generation call timeout generous (the Python script uses 300 s). Check what timeout the providers apply.

**Relevant Context.**
- `ui/lib/ingestion/jobManager.ts` (`startJob`, `runJob`, global singleton on `globalThis`).
- `ui/lib/ingestion/client.ts` (`ingestIntoKnowledgeBase`, `INGESTION_API_URL`).
- `ui/lib/llm/index.ts`, `ui/lib/llm/types.ts` (`chat(messages, options)`).
- `ingestion-openliberty/.../DocumentsResource.java` lines 246–500 (typed endpoints, return 201 `IngestResponse`).

**Status.** `[x] done`

**Implementation notes.**
- Files changed: `ui/lib/ingestion/jobManager.ts` (new `generating` stage, `startGenerationJob`, private `runGenerationJob`; `startJob` and `runJob` untouched) and `ui/lib/ingestion/client.ts` (new `ingestTypedDocument`, type `TypedIngestEndpoint`).
- Signatures:
  - `jobManager.startGenerationJob(kbId: string, modelOverride?: string, initiatedBy?: string | null)` returns `{ started: true; job: CurrentIngestionJob }` or `{ started: false; error: "ALREADY_PROCESSING" | "UNSUPPORTED_KB" }`.
  - `UNSUPPORTED_KB`: `kbId` is not a built-in KB (`getKnowledgeBaseConfig`) or `getReportType(storedCategory)` is undefined. Checked before the lock, so it is returned even while a job runs.
  - `ingestTypedDocument(endpoint: TypedIngestEndpoint, formData: FormData): Promise<IngestResponse>` posts to `/documents/ingest/{endpoint}`. Throws an `Error` with `status` on non-OK, as `ingestIntoKnowledgeBase` does.
  - `TypedIngestEndpoint` = `"building-inspection" | "doctor-visit" | "project-update" | "social-services-visit" | "traffic-incident"`.
- Job flow: `generating` (`createRequest` → `provider.chat([{ role: "user", content: prompt }], { maxTokens: 4096 })` via `getLLMProviderForModel(modelOverride)` or `getLLMProvider()`) → empty text throws `EMPTY_GENERATION_RESULT` (nothing ingested) → `extracting_metadata` (`buildKnownMetadata` + `completeMetadata`, never throws) → `indexing` (`.md` as `File` plus `metadata` JSON to `ingestTypedDocument`) → `lastJob` with `chunkCount`, or `lastJob` with `error` (technical text, no translation). `currentJob` is cleared on both outcomes.
- Filename: `{report_type}_{model_slug}_{YYYYMMDD_HHMMSS}.md`. `model_slug` replaces `:` and `/` with `_`, as in `_model_slug`. Model source: `modelOverride`, else the configured model for the provider (`getLLMConfig()`: `watsonxModelId`, `ollamaModel`, `rhaiModel`, `openAiModel`), else `"default"`. Note: `ollamaModel` is `""` in `getLLMConfig()`, so an Ollama job without an override gets the slug `default`. Sub-task 4 should pass the cookie model so the slug is meaningful.
- Ingest endpoint: `report_type` with `_` replaced by `-` (`doctor_visit` → `doctor-visit`).
- Stage type: `IngestionStage` now includes `"generating"` as the first stage. No other code consumes the stage (grep: only `jobManager.ts`), so no UI or status-route changes were needed.
- Provider timeouts (findings): no provider in `ui/lib/llm/*` sets `AbortSignal` or a fetch timeout. All use Node's default fetch behaviour, which matches the Python script's 300 s for a non-streaming reply in practice. No change made for timeouts. Ollama's `chat()` defaults `num_predict` to 1024 when `maxTokens` is absent, so the job passes `maxTokens: 4096` (`GENERATION_MAX_TOKENS`) to avoid truncating reports.
- Validation: `npx tsc --noEmit` passes (no output). `npx eslint lib/ingestion/jobManager.ts lib/ingestion/client.ts` is clean. A temporary smoke script (TypeScript transpile of `jobManager.ts`, stubbed `@/` modules, fake provider and ingest) passed 7 cases: unsupported KB, full success sequence and `ALREADY_PROCESSING`, default-provider slug, empty result, provider error, ingest error, and `extracting_metadata` stage. It was removed afterwards. The real LLM and ingestion services were not called.
- For sub-task 4: call `jobManager.startGenerationJob(id, modelFromCookie, username)`. On `ALREADY_PROCESSING` return 409; on `UNSUPPORTED_KB` return 400. On success return 202 with `{ message, job: { filename, kbId } }` as the upload route does.

---

### 4. API route to start generation

**Intent.** An endpoint that starts the job, mirroring the upload route.

**Expected Outcomes.**
- `POST /api/knowledge-bases/[id]/generate` returns 202 when started.
- Returns 409 with the translated `errors.documentAlreadyProcessing` message when a job is running.
- Returns 400 with a translated error for unknown or non-seeded KBs.
- The model comes from the `SELECTED_MODEL_{PROVIDER}` cookie, as in the upload route. The username comes from `auth()`.

**Todo List.**
1. Create `ui/app/api/knowledge-bases/[id]/generate/route.ts`, modelled on `[id]/ingest/route.ts`.
2. Resolve the KB id with `getKnowledgeBaseConfig`. Reject if not found or not seeded.
3. Add an `errors.*` key for the "not supported for this knowledge base" case in all language files.
4. Keep the response shape like the upload route (`{ message, job: { filename, kbId } }`).

**Relevant Context.**
- `ui/app/api/knowledge-bases/[id]/ingest/route.ts`.
- `ui/lib/config.ts` (`getLLMConfig`).

**Status.** `[x] done`

**Implementation notes.**
- File: `ui/app/api/knowledge-bases/[id]/generate/route.ts` (new). Only export: `POST`. No request body, no form data; the client just sends `POST /api/knowledge-bases/{id}/generate`.
- Behaviour: `auth()` username; model from the `SELECTED_MODEL_{PROVIDER}` cookie (`getLLMConfig().provider.toUpperCase()`, `decodeURIComponent`), `undefined` if no cookie; then `jobManager.startGenerationJob(id, modelOverride, username)`. The KB check (seeded + known report type) lives in `startGenerationJob` (`UNSUPPORTED_KB`), so the route does not call `getKnowledgeBaseConfig` itself.
- Responses:
  - `202` `{ message: "Generation started", job: { filename, kbId } }` (`message` is a technical string, like `"Ingestion started"` in the upload route; the UI must not show it).
  - `409` `{ error: <errors.documentAlreadyProcessing> }` for `ALREADY_PROCESSING`.
  - `400` `{ error: <errors.generationNotSupported> }` for `UNSUPPORTED_KB` (custom or unknown KB).
- New i18n key (only one): `errors.generationNotSupported`, added to `en`, `fi`, `sv`, `no` and `da` with real translations. English: "Document generation is not available for this Knowledge Base." `npm run i18n:check` passes (5 languages, 431 keys each).
- Validation (in `ui/`): `npm run i18n:check` OK; `npx tsc --noEmit` exit 0; `npx eslint` on the route file: 0 errors, 0 warnings. The route handler was not called at runtime (no running server, auth or job; the job logic was smoke-tested in sub-task 3).
- **What sub-task 5 must call:** `fetch(`/api/knowledge-bases/${kbId}/generate`, { method: "POST" })`. On `res.ok` (202) call the same "started" feedback as the upload dialog (`notifyUploadStarted()`-style; use `job.filename` if the badge needs it). On a non-OK response read `{ error }` (already translated by the server, 409 or 400) and show it in the error banner. The client sends no model: the server reads the cookie.

---

### 5. UI: button, acknowledgement and refresh behaviour

**Intent.** The button and visible feedback, reusing existing UI patterns.

**Expected Outcomes.**
- A "Generate document" button appears beside "Stats" for seeded KBs, in the same header button group.
- While any job runs (`isProcessing`), the button is disabled with the existing "document in process" tooltip, as with the upload button.
- After the click, the info banner says generation started. The top bar shows the running-job badge. The badge reads "Processing document: {filename}…"; consider a generation-specific text if it reads badly.
- When the job completes, the existing `onIngestionComplete` listener refreshes the list for this KB. A success or error banner is shown.

**Todo List.**
1. Add the button in `ui/components/documents/DocumentsWithChat.tsx` after the Stats link. It should show only when `config.isSeeded` (the inverse of the upload button). Use a Carbon icon.
2. On click, `POST` to the generate route. On 202, call `notifyUploadStarted()`-style feedback. Add a generation-specific variant if the "upload started" text does not fit. On 409 or other errors, show the translated error banner.
3. Check how `UploadToKnowledgeBaseDialog.tsx` triggers `notifyUploadStarted` and handles errors, and follow it.
4. Check whether the Stats page and the KB overview also need the button. Scope for now: the documents list page only.
5. Verify the existing success banner text ("successfully indexed") fits generated documents.

**Relevant Context.**
- `ui/components/documents/DocumentsWithChat.tsx` lines 127–175 (header buttons).
- `ui/components/knowledge-bases/UploadToKnowledgeBaseDialog.tsx`.
- `ui/lib/context/IngestionContext.tsx` (`notifyUploadStarted`, `onIngestionComplete`, banners).
- `ui/components/layout/Header.tsx` lines 94–118 (`ProcessingBadge`).

**Status.** `[x] done`

**Implementation notes.**
- Files changed:
  - `ui/components/documents/DocumentsWithChat.tsx`: new "Generate document" button (Carbon `DocumentAdd` icon) after the Stats link, shown only when `config.isSeeded`. While `isProcessing` or the local `generating` flag is set, a disabled button with `knowledgeBases.documentInProcess` and the `documentInProcessTooltip` title is shown instead, the same pattern as the upload button. `handleGenerate` sends `POST /api/knowledge-bases/${config.id}/generate` with no body. On 202 it calls `notifyUploadStarted("generationStarted")`. On 409 it shows `errors.documentAlreadyProcessing`. On any other non-OK response it shows the server's translated `error` (or `HTTP {status}`). Errors appear in an inline `role="alert"` line under the page header, in the same style as the upload dialog's error text. The `generating` flag guards against double clicks until the request returns.
  - `ui/lib/context/IngestionContext.tsx`: `notifyUploadStarted` takes an optional `messageKey` (`"processingStarted"` default, or `"generationStarted"`). Existing callers are unchanged.
- New i18n keys (`knowledgeBases.*`, all five locales with real translations): `generateDocument` ("Generate document") and `generationStarted` ("Document generation started in the background."). Existing keys reused: `documentInProcess`, `documentInProcessTooltip`, `errors.documentAlreadyProcessing`.
- Checks and decisions:
  - `config.id` for seeded KBs equals the slug (`doctor-visit` and so on). `getKnowledgeBaseConfig` matches it, and `startGenerationJob` stores the same `kbId` on the job. So `job.kbId === config.id` in the existing `onIngestionComplete` listener, and `router.refresh()` already fires for generation jobs. No change was needed there.
  - Top-bar badge ("Processing document: {filename}…") shows the generated filename (e.g. `doctor_visit_<model>_<timestamp>.md`). It reads acceptably, so the text and the job status shape are unchanged (this resolves the Open Point on the badge text).
  - Success banner ("\"{filename}\" was successfully indexed (N chunks)") also fits a generated document, so it is unchanged. The error banner shows the technical job error as for uploads.
  - The Stats page and KB overview do not get the button (scope: the documents list page only).
- Validation (in `ui/`): `npm run i18n:check` OK (5 languages, 433 keys each); `npx tsc --noEmit` exit 0; `npx eslint` on the two changed components: clean; `npm run build` exit 0. No dev server was started, so the button was not clicked at runtime.

---

### 6. Internationalization

**Intent.** Comply with `AGENTS.md`: no hard-coded UI text, all 5 locales updated in the same change.

**Expected Outcomes.**
- New keys exist in `en.json`, `fi.json`, `sv.json`, `no.json` and `da.json` with real translations: the button label, the tooltip (if different), the started banner, the generation error messages and the API error messages.
- No hard-coded literals in new JSX or API responses.

**Todo List.**
1. Search the message files for reusable keys (`knowledgeBases.*`, `errors.*`, `common.*`) before adding new ones.
2. Add the new keys to all five files. Use ICU placeholders for dynamic text.
3. If the badge or banner text is changed, update `header.processingDocument` or `knowledgeBases.*` consistently in all languages.
4. Run `npm run i18n:check` in `ui/`.

**Relevant Context.**
- `AGENTS.md` (i18n rules).
- `ui/messages/en.json` lines 53, 91, 487, 514–518.

**Status.** `[x] done`

**Implementation notes.**
- Fully covered by sub-tasks 4 and 5: `errors.generationNotSupported` (sub-task 4) and `knowledgeBases.generateDocument` / `knowledgeBases.generationStarted` (sub-task 5) exist in en, fi, sv, no and da. Other messages reuse existing keys. The badge and banner texts were not changed, so no further keys are needed. No hard-coded literals were added to JSX or API responses. `npm run i18n:check` passes.

---

### 7. Verification

**Intent.** Prove the feature works end to end and that nothing else regressed.

**Expected Outcomes.**
- `npm run i18n:check`, `npm run build` and `npm run lint` pass in `ui/`, with no new warnings.
- Manual run for each of the 5 KBs: click → badge and banner appear → job ends → refresh shows a new document with populated metadata fields (filters, summary card and stats chart work).
- A click while a job is running is rejected (409 or disabled button).
- A model or provider failure produces an error banner and no document.

**Todo List.**
1. Run the three npm checks from `ui/`.
2. Run the app and generate one document per KB with the Ollama provider. If another provider is configured, test with it too.
3. Check the stats page counts and breakdown chart include the new document.
4. Test failure paths: provider unreachable, empty response, ingestion service down.
5. Update `README.md` or `TODO.md` only if they list features this change touches.

**Status.** `[x] done` (browser-only checks listed below were not run)

**Implementation notes (verification results).**
- Static checks, all in `ui/`: `npm run i18n:check` OK (5 languages, 433 keys); `npx tsc --noEmit` exit 0; `node scripts/check-generation.mjs` passed; `npm run build` exit 0 (route `/api/knowledge-bases/[id]/generate` is listed); `npm run lint` = 17 problems (8 errors, 9 warnings), identical to the baseline and only in untouched files (`DocumentList.tsx`, `CreateKnowledgeBaseDialog.tsx`, `UploadToKnowledgeBaseDialog.tsx`, `useKnowledgeBases.ts`, `lib/llm/*`). No new problem in changed files.
- Literal scan of the added lines in `DocumentsWithChat.tsx`, `IngestionContext.tsx`, `generate/route.ts`: no hard-coded JSX text, `aria-label`, `title` or `placeholder`. The only literal in an API response is the technical 202 `message` ("Generation started"), accepted by decision. `lib/generation/*` and `lib/ingestion/*` hold no UI text. Job `error` strings are technical text, as for uploads.
- Runtime stack was running: Db2 (50000), ingestion service (`localhost:9080/health` → db/embeddings/llm `ok`), Ollama (`localhost:11434`; models include `qwen2.5:3b`, `gemma3:4b`), OpenLDAP (1389). Port 3000 is a WSL-forwarded container whose build predates this feature (its page payload has no `generateDocument` key), so it was not used. A temporary `next start -p 3001` of the fresh build was run (provider `ollama`, env overrides only, no file changes) and stopped afterwards. The temporary scripts were deleted.
- End-to-end run per KB with cookie model `qwen2.5:3b` (login via Auth.js as `admin`): all 5 returned 202, ran `generating` → `extracting_metadata` → `indexing` → `lastJob.success=true` (chunkCount 1) in 22–54 s, and the document count in the KB went 1024 → 1025. A second POST while the job ran returned 409 with the translated `documentAlreadyProcessing` text in every case. Date values were within the last 14 days.
  - Created documents (left in the DB; delete them in the UI or with `DELETE /documents/{id}` if unwanted): `doctor_visit_qwen2.5_3b_20261119_110227.md`, `traffic_incident_qwen2.5_3b_20261119_111020.md`, `building_inspection_qwen2.5_3b_20261119_111115.md`, `project_update_qwen2.5_3b_20261119_111401.md`, `social_services_visit_qwen2.5_3b_20261119_111435.md`.
  - Metadata seen via `/api/documents?category=…`: all five have `title`, `summary` and the mapped parameter fields. Doctor visit: `severity_level` "4", date/location/age/gender set. Traffic: LLM filled time, incident number, type, officer and road conditions. Building: LLM filled address, inspector, floors and materials. Social services: LLM filled `client_name` and `address`, but `next_follow_up_date` stayed null (a legitimate null; the 3B model did not give a date). Project update: only `project_title`, `report_date`, `reporting_period` and `quarter` were set; `company_name`, `project_manager` and `percentage_complete` stayed null (3B model did not return them; the job did not fail, as designed).
- Failure paths checked: bad model name (`does-not-exist:1b`) → 202, then `lastJob.success=false` with `Ollama chat error 404: model 'does-not-exist:1b' not found`, `currentJob` cleared, and no document added (a re-read of the list showed 1025 documents, the same as after the success run, and none with that file name). Unknown KB id → 400 with the translated `generationNotSupported` text. An unauthenticated POST was tried, but the client reported no HTTP status, so that case is not verified.
- Page checks: all five `/knowledge-bases/{slug}` pages and their `/stats` pages return 200 and the "Generate document" label is in the server-rendered HTML (the label is also shipped in the fresh build). The stats pages were not parsed for counts.
- Docs updated: `TODO.md` got one DONE line. `README.md` lists no feature that this change touches, so it was not changed.
- No feature code was changed. No defect was found.
- **Not run (needs a browser):** the visual click flow (button disabled state, info banner, top-bar badge, success/error banner, automatic list refresh via `router.refresh()`), the Stats page count and breakdown chart showing the new document (the documents API returns the new item with `typed_metadata`, which is what those pages read, but the rendered chart was not inspected), and a provider-switch run (only Ollama was tested; a watsonx/rhai run was not done). Not testable without breaking the stack and therefore not run: empty-response path (covered by the smoke test in sub-task 3) and ingestion service down.

**Manual test script (browser, http://localhost:3000 after rebuilding the UI image, or `npm run dev` in `ui/`).**
1. Sign in (for example `user1` / `IBMdem0pa55w0rd`) and pick an Ollama model such as `qwen2.5:3b` in the header model selector.
2. Open Knowledge Bases → Doctor Visits. Check that "Generate document" sits beside "Stats". Check that custom KBs do not show it.
3. Click it. Expect the info banner "Document generation started in the background." and the top-bar badge "Processing document: doctor_visit_…md". The button changes to the disabled "Document in process" button.
4. While it runs, try to click again (disabled) and try `curl -X POST` on the same route in another session (409).
5. After about 30–60 s expect the green banner "… was successfully indexed (1 chunk)." and the new document at the top of the list without a manual reload. Open it: check the Metadata tab (title, date within the last 14 days, summary) and that its filters work.
6. Open Stats for the KB and confirm the total and the severity / municipality chart include the new document.
7. Repeat for the other four KBs.
8. Failure: in the model selector choose a model that is not installed (or stop Ollama), click "Generate document", and expect the red error banner and no new document.

## Open Points to Resolve During Implementation

- ~~Which fields in the sample metadata files hold values the script's parameters cannot supply~~ Resolved in sub-task 2 (see its implementation notes): `severity_level` is filled from the parameter.
- ~~Whether the badge text "Processing document" is acceptable for generation~~ Resolved in sub-task 5: unchanged.
- ~~Provider request timeouts for long generations~~ Resolved in sub-task 3 (no provider timeout; `maxTokens` 4096). Verified with `qwen2.5:3b` on Ollama: 12–32 s generation.
