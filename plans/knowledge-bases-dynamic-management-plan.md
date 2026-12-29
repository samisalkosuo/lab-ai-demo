# Knowledge Bases Dynamic Management Plan

## Top-Level Overview

**Goal:** Implement a fully dynamic Knowledge Base management system that lets users create and use custom Knowledge Bases — backed by a `KNOWLEDGE_BASES` registry table, a single shared `DOC_CUSTOM` typed table with LLM-extracted universal metadata, CRUD REST endpoints, and a UI for creating KBs and uploading documents into them.

**Architecture decisions confirmed in planning:**
- **No dynamic DDL at runtime.** `SchemaInit` creates all tables on startup; they never change. New KBs are rows in `KNOWLEDGE_BASES`; new documents land in `DOC_CUSTOM` with `KNOWLEDGE_BASE_ID` set.
- **5 seeded KBs are inserted into `KNOWLEDGE_BASES` at startup** so all KBs — seeded and custom — come from the database. Their existing typed tables (`DOC_BUILDING_INSPECTION`, etc.) are retained unchanged.
- **`DOC_CUSTOM`** is a single shared typed table for all custom KBs, with 14 universal fields extracted by the LLM at ingest time.
- **LLM extracts metadata via a structured JSON prompt** using the existing `OllamaLlmClient`. Fields not found in the document are `null` — never hallucinated.
- **`VIEW_ALL_DOCUMENTS`** gains a `DOC_CUSTOM` arm, keeping downstream queries consistent.
- **Sidebar becomes dynamic** — loads KB list from the API instead of the hardcoded `KNOWLEDGE_BASES` constant.

**Scope:**
- Backend: `SchemaInit`, new `KnowledgeBasesResource`, `Db2Store` extensions, model records, `Db2TransferCli` (export/import/reset CLI).
- Frontend: Next.js API routes for KBs, dynamic sidebar, create-KB dialog, document upload into custom KB, i18n keys, LLM context budget env variables (extraction, translation, RAG).
- Out of scope: per-KB custom filter field builder, editing KB metadata post-creation, multi-file bulk upload.

---

## Sub-Task 1 — Backend: `KNOWLEDGE_BASES` Table & Seeding in `SchemaInit` ✅

**Intent:** Create the `KNOWLEDGE_BASES` registry table at startup and seed the 5 predefined KBs so the entire system treats all KBs uniformly, regardless of origin.

**Expected Outcomes:**
- `SchemaInit.initSchema()` creates `KNOWLEDGE_BASES` if absent.
- On every startup, `SchemaInit` upserts the 5 seeded KBs (by `ID`) so they are always present.
- Seeded rows are never overwritten if they already exist (idempotent `INSERT … WHERE NOT EXISTS` / `MERGE`).
- `KNOWLEDGE_BASES` table has the schema below.

**`KNOWLEDGE_BASES` table schema:**
```sql
CREATE TABLE KNOWLEDGE_BASES (
  ID                  VARCHAR(64)    NOT NULL PRIMARY KEY,
  SLUG                VARCHAR(64)    NOT NULL,
  NAME                VARCHAR(256)   NOT NULL,
  DESCRIPTION         VARCHAR(1024),
  STORED_CATEGORY     VARCHAR(64)    NOT NULL,
  ICON                VARCHAR(64)    DEFAULT 'FolderKanban',
  IS_SEEDED           SMALLINT       NOT NULL DEFAULT 0,
  CREATED_AT          TIMESTAMP      NOT NULL DEFAULT CURRENT TIMESTAMP
)
```
`IS_SEEDED = 1` marks the 5 predefined KBs; custom KBs have `IS_SEEDED = 0`.

**Todo List:**
- [ ] Add `ensureKnowledgeBasesTable(conn)` method to `SchemaInit` that creates `KNOWLEDGE_BASES` if absent.
- [ ] Add `seedKnowledgeBases(conn)` method that upserts the 5 predefined rows using `MERGE INTO` (Db2 syntax).
- [ ] Call both from `initSchema()` after the existing `ensureAllDocumentsView` call.
- [ ] Add a unique index on `SLUG` and on `STORED_CATEGORY`.

**Relevant Context:**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java` — pattern to follow: `ensureTable()` guard + `Statement.execute()`.
- Seeded values mirror the 5 entries in `ui/lib/knowledge-bases/types.ts` (slugs, stored categories, icons).
- Db2 `MERGE INTO` syntax: `MERGE INTO KNOWLEDGE_BASES AS t USING (VALUES(...)) AS s(ID,...) ON t.ID = s.ID WHEN NOT MATCHED THEN INSERT ...`.

**Status:** [x] done

---

## Sub-Task 2 — Backend: `DOC_CUSTOM` Table & `VIEW_ALL_DOCUMENTS` Update

**Intent:** Add the universal typed table for all custom KB documents and extend the view so the rest of the query layer picks up custom documents automatically.

**Expected Outcomes:**
- `SchemaInit` creates `DOC_CUSTOM` if absent.
- `VIEW_ALL_DOCUMENTS` includes a `DOC_CUSTOM` UNION ALL arm.
- The table has all 14 universal metadata fields plus `METADATA_EMBEDDING`.

**`DOC_CUSTOM` table schema:**
```sql
CREATE TABLE DOC_CUSTOM (
  DOCUMENT_ID        VARCHAR(36)    NOT NULL PRIMARY KEY,
  DOCUMENT_NAME      VARCHAR(256)   NOT NULL,
  KNOWLEDGE_BASE_ID  VARCHAR(64)    NOT NULL,
  TITLE              VARCHAR(512),
  SUMMARY            VARCHAR(1024),
  LANGUAGE           VARCHAR(16),
  CONTENT_DATE       VARCHAR(32),
  END_DATE           VARCHAR(32),
  DOCUMENT_TYPE      VARCHAR(128),
  AUTHOR_NAMES       VARCHAR(512),
  ORGANIZATIONS      VARCHAR(512),
  LOCATION           VARCHAR(256),
  REFERENCE_NUMBER   VARCHAR(128),
  KEYWORDS           VARCHAR(1024),
  PERSONS_MENTIONED  VARCHAR(512),
  METADATA_EMBEDDING VECTOR(N, FLOAT32) NOT NULL,
  CREATED_AT         TIMESTAMP      NOT NULL DEFAULT CURRENT TIMESTAMP
)
```

**Todo List:**
- [ ] Add `ensureDocCustomTable(conn)` to `SchemaInit` — same guard pattern as other typed tables.
- [ ] Call it from `initSchema()` before `ensureAllDocumentsView`.
- [ ] Update `ensureAllDocumentsView` to add: `SELECT DOCUMENT_ID, DOCUMENT_NAME, KNOWLEDGE_BASE_ID AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_CUSTOM`.
- [ ] Add index on `DOC_CUSTOM(KNOWLEDGE_BASE_ID)`.

**Relevant Context:**
- `SchemaInit.java` lines 316–345 — `ensureTrafficIncidentTable` is the nearest pattern (typed table with `METADATA_EMBEDDING VECTOR(%d, FLOAT32)`).
- `ensureAllDocumentsView` at line 347 — add one `UNION ALL` arm.
- `getEmbeddingDimension()` must be used for the vector dimension, same as all other typed tables.

**Status:** [x] done

---

## Sub-Task 3 — Frontend (BFF): `MetadataExtractor` using the configured LLM provider

**Intent:** Implement metadata extraction in the **Next.js BFF layer** — not the ingestion backend — so it always uses whichever LLM provider is configured for the deployment (RHAI, watsonx, Ollama, OpenAI). The ingestion backend is a passive receiver of the pre-extracted metadata JSON.

**Why BFF, not backend:**
The ingestion service (`ingestion-openliberty`) only has `OllamaLlmClient` and has no knowledge of RHAI, watsonx, or OpenAI. The UI layer already has a fully provider-agnostic `LLMProvider` interface in `ui/lib/llm/` covering all four providers. Placing extraction in the BFF means zero backend changes for multi-provider support and uses the same model the user has selected.

**Revised ingest flow (orchestrated by the BFF):**
1. BFF receives `POST /api/knowledge-bases/[id]/ingest` (file upload).
2. BFF calls `POST /documents/ingest/extract-text` on the ingestion backend — a new lightweight endpoint that runs Docling + chunking and returns the extracted text (first ~2000 chars) without persisting anything.
3. BFF calls `getLLMProvider().chat(messages)` with the structured JSON extraction prompt.
4. BFF parses the LLM response into a `CustomMetadata` TypeScript object.
5. BFF calls `POST /knowledge-bases/[id]/ingest` on the ingestion backend, passing `file` + `metadata` as multipart form parts (same pattern as existing `POST /documents/ingest/building-inspection`).
6. Ingestion backend embeds and persists — no LLM call needed.

**Expected Outcomes:**
- `ui/lib/knowledge-bases/metadataExtractor.ts` — a server-side TypeScript module with `extractCustomMetadata(text: string, model?: string): Promise<CustomMetadata>`.
- Uses `getLLMProvider()` (or `getLLMProviderForModel(model)` if a model override is provided) from `ui/lib/llm/index.ts`.
- Returns a `CustomMetadata` object with 12 fields; any field not found in the document is `null`.
- On LLM call failure or JSON parse failure, logs a warning and returns all-`null` `CustomMetadata` (extraction failure is non-fatal — document still gets ingested without metadata).
- The prompt is plain natural-language instruction following — no provider-specific syntax (no Ollama tags, no watsonx tokens, no tool-calling APIs).

**`CustomMetadata` TypeScript interface (new, in `ui/lib/knowledge-bases/types.ts` or a dedicated file):**
```typescript
export interface CustomMetadata {
  title: string | null;
  summary: string | null;
  language: string | null;
  content_date: string | null;
  end_date: string | null;
  document_type: string | null;
  author_names: string | null;
  organizations: string | null;
  location: string | null;
  reference_number: string | null;
  keywords: string | null;
  persons_mentioned: string | null;
}
```

**Prompt contract (provider-agnostic):**
```
Extract metadata from the following document text. Return ONLY a valid JSON object with no extra text, explanation or markdown fences.
For any field you cannot find explicitly stated in the document, use null.
Do NOT invent, infer, or guess values. Only extract what is clearly written.

Return this exact JSON structure:
{
  "title": string or null,
  "summary": "2-4 sentence abstract" or null,
  "language": "ISO 639-1 code" or null,
  "content_date": "YYYY-MM-DD or YYYY-MM" or null,
  "end_date": "YYYY-MM-DD" or null,
  "document_type": one of [report,contract,meeting_minutes,invoice,letter,certificate,form,policy,other] or null,
  "author_names": "comma-separated" or null,
  "organizations": "comma-separated, max 5" or null,
  "location": string or null,
  "reference_number": string or null,
  "keywords": "comma-separated, max 10" or null,
  "persons_mentioned": "comma-separated, max 5, not including authors" or null
}

Document text:
[text]
```

**New lightweight backend endpoint needed (used only by step 2 above):**
`POST /documents/extract-text` — accepts a file multipart upload, runs Docling + chunking, returns `{ text: string }` where `text` is all chunks joined with newline separators. Does NOT persist anything. Added to `DocumentsResource.java`. The BFF applies `LLM_EXTRACT_MAX_CHUNKS` and `LLM_EXTRACT_MAX_CHARS` limits before sending the text to the LLM (see Sub-Task 10).

**Backend `CustomDocumentMetadata` Java record (still needed for the ingest endpoint):**
The ingestion backend `POST /knowledge-bases/{id}/ingest` still accepts a `metadata` form part as JSON — same pattern as `POST /documents/ingest/building-inspection`. A `CustomDocumentMetadata` Java record is needed to deserialise this JSON on the backend side:
```java
public record CustomDocumentMetadata(
    @JsonProperty("title") String title,
    @JsonProperty("summary") String summary,
    @JsonProperty("language") String language,
    @JsonProperty("content_date") String contentDate,
    @JsonProperty("end_date") String endDate,
    @JsonProperty("document_type") String documentType,
    @JsonProperty("author_names") String authorNames,
    @JsonProperty("organizations") String organizations,
    @JsonProperty("location") String location,
    @JsonProperty("reference_number") String referenceNumber,
    @JsonProperty("keywords") String keywords,
    @JsonProperty("persons_mentioned") String personsMentioned
) {
    public String toTextForEmbedding() { /* concat non-null fields */ }
}
```
No `MetadataExtractor.java` is needed in the backend — the backend only receives and stores.

**Todo List:**
- [ ] Add `POST /documents/extract-text` to `DocumentsResource.java` — accepts `file` multipart, runs Docling + chunking, returns `{ "text": "<all chunks joined with newlines>" }`. Does not persist.
- [ ] Create `ui/lib/knowledge-bases/metadataExtractor.ts` — server-side only (no `"use client"`). Exports `extractCustomMetadata(text: string, model?: string): Promise<CustomMetadata>`. Reads `LLM_EXTRACT_MAX_CHUNKS` and `LLM_EXTRACT_MAX_CHARS` from `ui/lib/config.ts` to truncate `text` before sending to LLM (see Sub-Task 10).
- [ ] In `metadataExtractor.ts`, call `getLLMProvider()` (or `getLLMProviderForModel(model)`) and invoke `.chat([systemMessage, userMessage])` with the provider-agnostic prompt above.
- [ ] Parse the response content as JSON; strip any markdown code fences (` ```json ... ``` `) before parsing in case the model wraps the output.
- [ ] On any failure (LLM error, JSON parse error), log a warning and return an all-`null` `CustomMetadata` object — never throw.
- [ ] Create `ingestion-openliberty/.../model/CustomDocumentMetadata.java` as a Java record with 12 fields + `@JsonProperty` annotations + `toTextForEmbedding()`.
- [ ] Add `extractDocumentText(formData: FormData): Promise<string>` to `ui/lib/ingestion/client.ts` that calls `POST /documents/extract-text` and returns the full joined text.

**Relevant Context:**
- `ui/lib/llm/index.ts` — `getLLMProvider()` and `getLLMProviderForModel(model)` — the provider-agnostic entry points.
- `ui/lib/llm/types.ts` — `LLMProvider.chat(messages)` interface — single method used for all providers.
- `ui/app/api/chat/route.ts` lines 23–24 — example of calling `getLLMProvider().chat(messages)` in a BFF route.
- `DocumentsResource.java` lines 97–191 — Docling + chunking flow to replicate partially for `extract-text`.
- `ingestion-openliberty/.../model/BuildingInspectionMetadata.java` — `toTextForEmbedding()` pattern to mirror in `CustomDocumentMetadata`.
- `config.ini` line 128 — `ENV_LLM_PROVIDER=rhai` confirms the production deployment does NOT use Ollama for LLM; this is why backend-only `OllamaLlmClient` cannot be used here.

**Status:** [x] done

---

## Sub-Task 4 — Backend: `Db2Store` Extensions for Custom KBs

**Intent:** Add the CRUD database operations needed by `KnowledgeBasesResource` and the custom KB ingestion endpoint.

**Expected Outcomes:**
- `Db2Store` can list, get, insert, and delete rows from `KNOWLEDGE_BASES`.
- `Db2Store` can insert a `DOC_CUSTOM` row with all 14 fields + embedding.
- `Db2Store` search logic handles `custom` category by querying `DOC_CUSTOM` using the `KNOWLEDGE_BASE_ID` filter plus the universal fields whitelist.
- `mapTypedRow` handles the `custom` category branch.

**New/changed methods on `Db2Store`:**
```
listKnowledgeBases()                            → List<KnowledgeBaseRecord>
getKnowledgeBase(String id)                     → Optional<KnowledgeBaseRecord>
insertKnowledgeBase(KnowledgeBaseRecord kb)     → void (throws if slug/category exists)
deleteKnowledgeBase(String id)                  → int (rows deleted)
insertCustomDocument(String docId, CustomDocumentMetadata meta,
                     String knowledgeBaseId, List<Double> metaEmbedding) → void
```

**Filter whitelist for `custom` category** (in the existing per-category whitelist map):
```
"custom" → ["content_date", "end_date", "document_type", "author_names",
             "organizations", "location", "reference_number", "keywords",
             "persons_mentioned", "language"]
```

**New model record `KnowledgeBaseRecord`:**
```java
public record KnowledgeBaseRecord(
    String id, String slug, String name, String description,
    String storedCategory, String icon, boolean isSeeded, String createdAt
) {}
```

**Todo List:**
- [ ] Create `ingestion-openliberty/.../model/KnowledgeBaseRecord.java`.
- [ ] Add `listKnowledgeBases()` to `Db2Store` — `SELECT * FROM KNOWLEDGE_BASES ORDER BY IS_SEEDED DESC, NAME ASC`.
- [ ] Add `getKnowledgeBase(String id)` to `Db2Store`.
- [ ] Add `insertKnowledgeBase(KnowledgeBaseRecord)` — `INSERT INTO KNOWLEDGE_BASES ...`.
- [ ] Add `deleteKnowledgeBase(String id)` — `DELETE FROM KNOWLEDGE_BASES WHERE ID = ? AND IS_SEEDED = 0` (seeded KBs cannot be deleted).
- [ ] Add `insertCustomDocument(...)` to `Db2Store` mirroring `insertBuildingInspection` pattern.
- [ ] Add `"custom"` branch to the per-category filter whitelist map.
- [ ] Add `"custom"` branch to `mapTypedRow` to map `DOC_CUSTOM` columns to a metadata map.
- [ ] Add `"custom"` branch to `fetchTypedMetadataForCategory` and `fetchTypedMetadata`.

**Relevant Context:**
- `Db2Store.java` lines 46–117 — per-category filter whitelist map (the `FILTER_WHITELIST` constant).
- `Db2Store.java` lines 791–875 — `mapTypedRow` switch/if per category.
- `Db2Store.java` lines 337–400 — `insertBuildingInspection` as the pattern to mirror for `insertCustomDocument`.
- `Db2Store.java` lines 403–433 — `insertDoctorVisit` (simpler, good cross-check).

**Status:** [x] done

---

## Sub-Task 5 — Backend: `KnowledgeBasesResource` REST Endpoints

**Intent:** Expose the CRUD API for Knowledge Bases and the ingestion endpoint for custom KBs. The ingest endpoint is a passive receiver — it accepts `file` + pre-extracted `metadata` JSON from the BFF, embeds, and stores. No LLM call happens in the backend.

**Expected Outcomes:**
- `GET /knowledge-bases` → list all KBs (seeded + custom).
- `POST /knowledge-bases` → create a new custom KB (validates slug uniqueness).
- `GET /knowledge-bases/{id}` → single KB metadata + document count.
- `DELETE /knowledge-bases/{id}` → remove custom KB (rejects seeded KBs with 403).
- `POST /knowledge-bases/{id}/ingest` → accepts `file` + `metadata` multipart form parts; extract text (Docling), chunk, embed chunks, embed metadata text, persist to `DOC_CUSTOM` + `DOCUMENT_FILES` + `DOCUMENT_CHUNKS`. No LLM call.

**Ingest flow for custom KBs (backend only):**
1. Resolve KB from `id` → get `storedCategory`.
2. Deserialise `metadata` form part as `CustomDocumentMetadata` (pre-extracted by BFF; all fields may be null).
3. Extract text with `DoclingClient` and chunk with `DoclingChunker`.
4. Embed all chunks with `OllamaEmbeddingClient`.
5. Embed `meta.toTextForEmbedding()` for the metadata embedding vector.
6. Persist: `insertDocumentFile`, `insertCustomDocument`, `insertChunks`.

**Todo List:**
- [ ] Create `ingestion-openliberty/.../resource/KnowledgeBasesResource.java` — `@Path("/knowledge-bases")`, `@RequestScoped`.
- [ ] Inject `Db2Store`, `DoclingClient`, `DoclingChunker`, `OllamaEmbeddingClient` (no `MetadataExtractor` — not used here).
- [ ] Implement `GET /knowledge-bases` — returns JSON array of `KnowledgeBaseRecord`.
- [ ] Implement `POST /knowledge-bases` — body: `{ name, slug, description, icon }`. Auto-derive `storedCategory` from slug (replace `-` with `_`). Validate slug format (alphanumeric + hyphens), check uniqueness via `listKnowledgeBases()`. Return 201 with the created record.
- [ ] Implement `GET /knowledge-bases/{id}` — returns KB record; 404 if absent.
- [ ] Implement `DELETE /knowledge-bases/{id}` — returns 403 if `IS_SEEDED = 1`, else deletes KB row; does NOT cascade-delete documents.
- [ ] Implement `POST /knowledge-bases/{id}/ingest` (`@Consumes(MULTIPART_FORM_DATA)`) — `file` form part (required) + `metadata` form part (optional JSON, defaults to all-null if absent or unparseable). Follows flow above; returns `IngestResponse`.
- [ ] Register path in `IngestionApplication.java` if explicit resource registration exists (check `getClasses()`).

**Relevant Context:**
- `DocumentsResource.java` lines 200–246 — `POST /documents/ingest/building-inspection` is the exact pattern: `file` + `metadata` multipart, deserialise metadata JSON, chunk, embed metadata, persist.
- `IngestionApplication.java` — check if JAX-RS auto-scans or needs explicit registration.
- `embedMetadataText` private method at `DocumentsResource.java:500` — duplicate into `KnowledgeBasesResource` (keep changes minimal, no shared utility needed).
- Sub-Task 3 defines `CustomDocumentMetadata.java` (the record this endpoint deserialises).

**Status:** [x] done

---

## Sub-Task 6 — Frontend: Next.js API Routes for Knowledge Bases

**Intent:** Create the Next.js BFF API routes that proxy Knowledge Base CRUD operations to the ingestion backend, following existing patterns in `ui/app/api/`.

**Expected Outcomes:**
- `GET /api/knowledge-bases` — proxies to backend, returns KB list.
- `POST /api/knowledge-bases` — proxies create request, returns created KB.
- `DELETE /api/knowledge-bases/[id]` — proxies delete, returns result.
- `POST /api/knowledge-bases/[id]/ingest` — proxies multipart file upload to backend.
- All routes use the session auth pattern and return translated error messages on failure.

**Todo List:**
- [ ] Create `ui/app/api/knowledge-bases/route.ts` — `GET` (list) + `POST` (create) handlers.
- [ ] Create `ui/app/api/knowledge-bases/[id]/route.ts` — `DELETE` handler.
- [ ] Create `ui/app/api/knowledge-bases/[id]/ingest/route.ts` — `POST` multipart passthrough to backend `POST /knowledge-bases/{id}/ingest`.
- [ ] Add `listKnowledgeBases()`, `createKnowledgeBase(body)`, `deleteKnowledgeBase(id)`, `ingestIntoKnowledgeBase(id, formData)` functions to `ui/lib/ingestion/client.ts`.
- [ ] Add `KnowledgeBase` TypeScript interface to `ui/lib/ingestion/client.ts` (mirrors `KnowledgeBaseRecord`).
- [ ] Error messages use `errors.*` i18n namespace; add new keys: `errors.kbNotFound`, `errors.kbSlugTaken`, `errors.kbSeededCannotDelete`.

**Relevant Context:**
- `ui/app/api/documents/route.ts` — exact pattern to follow (translate errors, call ingestion client, return JSON).
- `ui/app/api/documents/[id]/route.ts` — pattern for param-based route + 404 handling.
- `ui/lib/ingestion/client.ts` — add new functions alongside existing `listDocuments`, `ingestFile`.
- `ui/lib/config.ts` — `INGESTION_API_URL` already defined; no new env vars needed.

**Status:** [x] done

---

## Sub-Task 7 — Frontend: Dynamic Sidebar & `KnowledgeBaseConfig` Loader

**Intent:** Replace the hardcoded `KNOWLEDGE_BASES` constant in the sidebar with a dynamic fetch from the API, and update `ui/lib/knowledge-bases/types.ts` to support loading configs from the database.

**Expected Outcomes:**
- `AppSidebar` fetches KB list from `/api/knowledge-bases` on mount and shows all KBs (seeded + custom).
- Custom KBs show a generic icon (`FolderKanban`) since `DOC_ICONS` only maps known slugs — unknown slugs fall through to the default already in place.
- `getKnowledgeBaseConfig()` in `types.ts` can also accept a KB from the API response, so page routes handle both seeded and custom KBs.
- Sidebar shows a "+ New Knowledge Base" action button below the KB list (opens the create dialog).
- A `useKnowledgeBases()` client hook is introduced in `ui/lib/knowledge-bases/` to fetch and cache the list.
- The static `KNOWLEDGE_BASES` constant is retained as a fallback for static params generation (`generateStaticParams`).

**Todo List:**
- [ ] Create `ui/lib/knowledge-bases/useKnowledgeBases.ts` — a client hook that fetches `/api/knowledge-bases` with `useState` + `useEffect`, returns `{ knowledgeBases, loading, error, reload }`.
- [ ] Update `AppSidebar.tsx` to use `useKnowledgeBases()` instead of importing the static `KNOWLEDGE_BASES` constant.
- [ ] Add a "+ New" button below the KB list in the sidebar (triggers a dialog — see Sub-Task 8).
- [ ] Update `ui/app/(main)/knowledge-bases/[slug]/page.tsx` — if `getKnowledgeBaseConfig(slug)` returns `undefined` (custom KB not in static list), fetch the KB from the API server-side to get its config; only call `notFound()` if the API also returns 404.
- [ ] Extend `KnowledgeBaseConfig` in `types.ts` with optional `name?: string` and `description?: string` fields (populated from the DB for custom KBs, since they have no i18n keys).
- [ ] `generateStaticParams` in `page.tsx` keeps using the static list (only pre-renders seeded KB pages at build time; custom KBs are server-rendered on demand).

**Relevant Context:**
- `AppSidebar.tsx` lines 82–119 — current static rendering of KB nav items.
- `ui/app/(main)/knowledge-bases/[slug]/page.tsx` — calls `getKnowledgeBaseConfig(slug)` and `notFound()`.
- `ui/lib/knowledge-bases/types.ts` — `KnowledgeBaseConfig` interface and `getKnowledgeBaseConfig()`.
- `DOC_ICONS` map in `AppSidebar.tsx` line 30 — already has a `?? <FileText />` fallback for unknown slugs.

**Status:** [x] done

---

## Sub-Task 8 — Frontend: Create Knowledge Base Dialog & UI

**Intent:** Build the UI for creating a new Knowledge Base — a modal dialog accessible from the sidebar and from a `/knowledge-bases` index page — plus a document upload flow that targets a specific custom KB.

**Expected Outcomes:**
- "Create Knowledge Base" dialog with fields: Name (required), Slug (auto-generated from name, editable), Description (optional), Icon (optional selector from a small preset list).
- Slug auto-generation: lowercase, spaces → hyphens, strip non-alphanumeric.
- On submit: calls `POST /api/knowledge-bases`, shows loading state, on success navigates to `/knowledge-bases/[slug]`.
- "Upload Document" action on the custom KB page calls `POST /api/knowledge-bases/[id]/ingest` with the file — shows progress and result.
- All user-visible strings use i18n keys.

**New i18n keys needed** (add to all 5 locale files — `en`, `fi`, `sv`, `no`, `da`):
```
sidebar.createKnowledgeBase       "New Knowledge Base"
knowledgeBases.createTitle        "Create Knowledge Base"
knowledgeBases.createDescription  "Set up a new document collection. Documents uploaded here will have metadata extracted automatically."
knowledgeBases.fieldName          "Name"
knowledgeBases.fieldNamePlaceholder  "e.g. Cybersecurity Research"
knowledgeBases.fieldSlug          "Identifier (slug)"
knowledgeBases.fieldSlugHint      "Used in the URL. Only letters, numbers and hyphens."
knowledgeBases.fieldDescription   "Description"
knowledgeBases.fieldDescriptionPlaceholder  "What documents belong in this collection?"
knowledgeBases.fieldIcon          "Icon"
knowledgeBases.createSubmit       "Create"
knowledgeBases.creating           "Creating…"
knowledgeBases.createSuccess      "Knowledge Base created"
knowledgeBases.uploadDocument     "Upload Document"
knowledgeBases.uploading          "Uploading…"
knowledgeBases.uploadSuccess      "{count, plural, one {# chunk} other {# chunks}} indexed"
knowledgeBases.uploadDescription  "Upload a document to this Knowledge Base. Metadata is extracted automatically."
knowledgeBases.customKbBadge      "Custom"
errors.kbNotFound                 "Knowledge Base not found"
errors.kbSlugTaken                "A Knowledge Base with this identifier already exists"
errors.kbSeededCannotDelete       "Built-in Knowledge Bases cannot be deleted"
errors.kbNameRequired             "Name is required"
errors.kbSlugInvalid              "Identifier may only contain lowercase letters, numbers and hyphens"
```

**Todo List:**
- [ ] Create `ui/components/knowledge-bases/CreateKnowledgeBaseDialog.tsx` — shadcn/ui `Dialog` with the form described above. On name change, auto-populate slug. Uses `fetch('/api/knowledge-bases', { method: 'POST', ... })`. On success calls `router.push` and calls `onCreated` callback.
- [ ] Create `ui/components/knowledge-bases/UploadToKnowledgeBaseDialog.tsx` — simple `Dialog` with a file input and submit. Calls `POST /api/knowledge-bases/[id]/ingest` as multipart. Shows chunk count on success.
- [ ] Add an "Upload Document" button to the custom KB page (`/knowledge-bases/[slug]/page.tsx` or its `DocumentsWithChat` wrapper) that is only shown for custom KBs (non-seeded). Opens `UploadToKnowledgeBaseDialog`.
- [ ] Wire `CreateKnowledgeBaseDialog` into `AppSidebar` — "+ New" button opens it. Dialog calls `reload()` from `useKnowledgeBases()` after creation.
- [ ] Add all i18n keys to `en.json`, `fi.json`, `sv.json`, `no.json`, `da.json` with real translations.
- [ ] Run `npm run i18n:check` in `ui/` to confirm all locale files have identical keys.
- [ ] Run `npm run build` in `ui/` to confirm TypeScript passes.

**Relevant Context:**
- `ui/components/ui/` — `Dialog`, `Button`, `Input`, `Label`, `Textarea` from shadcn/ui are already present.
- `ui/components/documents/FilterBar.tsx` — example of Input + Button form pattern in this codebase.
- `ui/app/(main)/knowledge-bases/[slug]/page.tsx` — where the "Upload" button needs to be surfaced.
- `ui/messages/en.json` — existing key structure to align new keys with.
- `AGENTS.md` — i18n rules: all locale files must be updated together, `npm run i18n:check` must pass.

**Status:** [x] done

---

## Sub-Task 10 — Frontend: LLM Context Budget Environment Variables

**Intent:** Replace all hardcoded LLM input-size limits across the UI with configurable environment variables, so deployments using local small models can stay within context limits and deployments using large hosted models can take full advantage of them. The same variables serve metadata extraction, translation, and RAG chat — establishing a single, consistent tuning surface.

**The complete variable set:**

### Extraction (new — metadata extraction for custom KBs)
| Variable | Default | Meaning |
|---|---|---|
| `LLM_EXTRACT_MAX_CHUNKS` | `0` | Max chunks joined for metadata extraction. `0` = all chunks. Used in `metadataExtractor.ts`. |
| `LLM_EXTRACT_MAX_CHARS` | `8000` | Hard char cap on extraction input after chunks are joined. `0` = no cap. |

Composition: first take up to `MAX_CHUNKS` chunks from the joined text, then truncate at `MAX_CHARS`. A deployment with `MAX_CHUNKS=0, MAX_CHARS=0` sends the full document to the LLM.

### Translation (replaces hardcoded constant)
| Variable | Default | Meaning |
|---|---|---|
| `LLM_TRANSLATE_MAX_CHARS` | `100000` | Max chars of a document sent to the LLM for translation. `0` = no limit. Replaces `MAX_TRANSLATE_BYTES = 100_000` hardcoded in `translate/route.ts:15`. |

### RAG chat (replaces hardcoded module constants)
| Variable | Default | Meaning |
|---|---|---|
| `LLM_RAG_TOP_K_DEFAULT` | `10` | Default number of chunks retrieved per RAG question. Replaces `DEFAULT_TOP_K = 10` in `rag/route.ts:41`. |
| `LLM_RAG_TOP_K_MAX` | `20` | Maximum allowed `top_k` value. Replaces `MAX_TOP_K = 20` in `rag/route.ts:43`. |
| `LLM_RAG_ANALYZE_MAX_DOCS` | `50` | Max documents read in analyze/overview mode. Replaces `DEFAULT_ANALYZE_MAX_DOCS = 50` in `rag/route.ts:46`. |
| `LLM_RAG_ANSWER_MAX_TOKENS` | `1024` | Max tokens for focused (single-question) RAG answers. Replaces `ANSWER_MAX_TOKENS = 1024` in `rag/route.ts:51`. |
| `LLM_RAG_ANALYZE_MAX_TOKENS` | `2500` | Max tokens for analyze-mode answers (overview questions). Replaces `ANALYZE_ANSWER_MAX_TOKENS = 2500` in `rag/route.ts:52`. |

**Sentinel value:** `0` means **unlimited / use all** for chunk/char/token counts. This applies uniformly to all variables in this group.

**Deployment profiles for reference:**

| Profile | `MAX_CHUNKS` | `MAX_CHARS` | `RAG_ANSWER_MAX_TOKENS` | `RAG_ANALYZE_MAX_TOKENS` |
|---|---|---|---|---|
| Local small model (3–8B, Ollama) | `3` | `4000` | `512` | `1024` |
| Current production (RHAI large model) | `0` | `8000` | `1024` | `2500` |
| watsonx (pay-per-token, cost-aware) | `5` | `6000` | `768` | `1500` |
| Development / testing | `1` | `2000` | `256` | `512` |

**Expected Outcomes:**
- All 8 variables added to `ui/lib/config.ts` with their documented defaults.
- `ui/lib/knowledge-bases/metadataExtractor.ts` reads `LLM_EXTRACT_MAX_CHUNKS` and `LLM_EXTRACT_MAX_CHARS`.
- `ui/app/api/documents/[id]/translate/route.ts` reads `LLM_TRANSLATE_MAX_CHARS` instead of the hardcoded `MAX_TRANSLATE_BYTES = 100_000`.
- `ui/app/api/chat/rag/route.ts` reads the 5 RAG variables instead of its hardcoded module-level constants.
- `config.ini` gains a commented `# ─── LLM Context Budget ───` section under `[ui]` with all 8 variables set to their defaults.
- `config.ini.sample` mirrors the same section with the same defaults and comments.

**Todo List:**
- [ ] Add all 8 variables to `ui/lib/config.ts` with correct types (int) and defaults. Add a helper `parseLLMInt(name, fallback)` that reads `process.env[name]`, parses as integer, returns `fallback` on NaN, and treats `0` as the "unlimited" sentinel (no clamping to minimum for these vars).
- [ ] In `ui/lib/knowledge-bases/metadataExtractor.ts` (Sub-Task 3): after assembling the joined chunk text, apply chunk count limit first (split on `\n`, take first N, rejoin), then char limit (truncate at M chars). Skip each limit when the variable is `0`.
- [ ] In `ui/app/api/documents/[id]/translate/route.ts`: replace `const MAX_TRANSLATE_BYTES = 100_000` and the byte-length check with `LLM_TRANSLATE_MAX_CHARS` from config; check character length instead of byte length (consistent with all other char limits).
- [ ] In `ui/app/api/chat/rag/route.ts`: replace the 5 hardcoded constants (`DEFAULT_TOP_K`, `MAX_TOP_K`, `DEFAULT_ANALYZE_MAX_DOCS`, `ANSWER_MAX_TOKENS`, `ANALYZE_ANSWER_MAX_TOKENS`) with reads from config. Keep `MIN_TOP_K = 1` as a hardcoded safety floor (not a tuning knob).
- [ ] Add the `# ─── LLM Context Budget ───` block to `config.ini` under `[ui]`, with all 8 `ENV_*` keys set to their defaults and inline comments explaining each.
- [ ] Mirror the same block in `config.ini.sample`.

**Relevant Context:**
- `ui/lib/config.ts` — existing pattern: `optional(name, fallback)` returns a string; add integer variants for the new vars.
- `ui/app/api/documents/[id]/translate/route.ts` line 15 — `MAX_TRANSLATE_BYTES = 100_000` is the constant to replace; line 62 — the byte-length check to update.
- `ui/app/api/chat/rag/route.ts` lines 41–52 — the 5 constants to replace; `MIN_TOP_K = 1` at line 42 stays hardcoded.
- `config.ini` lines 101–131 — `[ui]` section; add the new block after the existing RHAI variables.
- `config.ini.sample` lines 110–142 — `[ui]` section; mirror the same addition.

**Status:** [x] done

---

## Implementation Notes

### Ordering
Sub-Tasks 1–5 are backend and should be implemented together (they share the same Java module). Sub-Tasks 6–8 are frontend and depend on Sub-Tasks 1–5 being deployed and reachable. Within the frontend, Sub-Task 6 (API routes) must come before Sub-Tasks 7–8 (UI that calls them). Sub-Task 10 (env variables) is a prerequisite for Sub-Task 3 (metadataExtractor reads the vars) and can otherwise be done independently of Sub-Task 8.

### Seeded KBs filter/search unchanged
The 5 seeded KBs continue to use their own typed tables (`DOC_BUILDING_INSPECTION`, etc.) and their own filter whitelists. Only documents uploaded to **custom** KBs land in `DOC_CUSTOM`. The `KNOWLEDGE_BASES` table simply provides the registry; the ingestion routing logic differentiates by `IS_SEEDED`.

### Custom KB page rendering
For a custom KB slug, `KnowledgeBaseConfig` is synthesised from the API response:
- `id` = KB id from DB
- `slug` = KB slug from DB
- `storedCategory` = KB `stored_category` from DB
- `filterFields` = the 10 universal fields from `DOC_CUSTOM` filter whitelist
- `summaryFields` = `[title, summary, content_date, document_type, author_names, organizations, location]`
- `chartBreakdownField` = `document_type`
- `name` = KB name from DB (used in headings instead of an i18n key)
- `icon` = KB icon from DB


### config.ini / config.ini.sample additions (Sub-Task 10)
The following block must be appended inside the `[ui]` section of both `config.ini` and `config.ini.sample`, after the existing RHAI variables. These files have `.ini` extension and cannot be edited in Plan mode — implement this change in Agent mode as part of Sub-Task 10.

```
# --- LLM Context Budget ---------------------------------------------------------
# These variables control how much content is sent to the LLM for each operation.
# 0 = unlimited (use all available content). Tune lower for small local models.
#
# Metadata extraction (used when ingesting documents into custom Knowledge Bases):
#   MAX_CHUNKS: how many document chunks to include (0 = all chunks).
#   MAX_CHARS:  hard character cap on the assembled text (0 = no cap).
#   Default of 8000 chars covers ~3-5 typical document chunks.
ENV_LLM_EXTRACT_MAX_CHUNKS=0
ENV_LLM_EXTRACT_MAX_CHARS=8000
#
# Translation: max characters of a document sent for translation (0 = no limit).
ENV_LLM_TRANSLATE_MAX_CHARS=100000
#
# RAG chat retrieval and answer length:
ENV_LLM_RAG_TOP_K_DEFAULT=10
ENV_LLM_RAG_TOP_K_MAX=20
ENV_LLM_RAG_ANALYZE_MAX_DOCS=50
ENV_LLM_RAG_ANSWER_MAX_TOKENS=1024
ENV_LLM_RAG_ANALYZE_MAX_TOKENS=2500
```

In `config.ini.sample` the same block is used verbatim — the defaults are appropriate as sample values since they represent the recommended baseline, not secrets.


---

## Sub-Task 9 — Backend: `Db2TransferCli` — Export / Import / Reset for New Tables

**Intent:** Keep the `db2-export.sh`, `db2-import.sh`, and `db2-reset.sh` scripts in sync with the two new tables (`KNOWLEDGE_BASES`, `DOC_CUSTOM`) so that backup/restore and clean-reset operations remain complete and correct. The shell scripts themselves do not change — all logic is in `Db2TransferCli.java`.

**Expected Outcomes:**
- `db2-export.sh` (export mode) exports `KNOWLEDGE_BASES` and `DOC_CUSTOM` as JSONL files alongside the existing tables.
- `db2-import.sh` (import mode) imports both new tables in the correct order (KB registry before KB documents).
- `db2-reset.sh` (reset mode) drops and recreates both new tables plus the updated `VIEW_ALL_DOCUMENTS`.
- `truncateForColumn()` handles all `DOC_CUSTOM` varchar columns that have length limits, preventing silent data truncation on import.

**Exactly three places change in `Db2TransferCli.java`:**

### 1. `JSONL_TABLES` list (line 47)
Add both new tables in the right dependency order — `KNOWLEDGE_BASES` first (no FK deps), then `DOC_CUSTOM` (logically references `KNOWLEDGE_BASES`):
```java
private static final List<String> JSONL_TABLES = Arrays.asList(
    "KNOWLEDGE_BASES",           // ← new: KB registry before any KB documents
    "DOC_GENERIC",
    "DOC_BUILDING_INSPECTION",
    "DOC_DOCTOR_VISIT",
    "DOC_PROJECT_UPDATE",
    "DOC_SOCIAL_SERVICES_VISIT",
    "DOC_TRAFFIC_INCIDENT",
    "DOC_CUSTOM",                // ← new: custom KB documents
    "DOCUMENT_CHUNKS"
);
```

### 2. `resetSchema()` method (currently ends at line 779)
Add the drop and create steps in the correct order:

**Drop additions** (in step 2, alongside the other doc tables):
```java
dropIgnoreNotExists(conn, "DROP TABLE DOC_CUSTOM",       "DOC_CUSTOM");
```

**Drop additions** (after all doc tables, before `DOCUMENT_CHUNKS`, since `KNOWLEDGE_BASES` has no FK deps):
```java
dropIgnoreNotExists(conn, "DROP TABLE KNOWLEDGE_BASES",  "KNOWLEDGE_BASES");
```

**Create additions** (after `DOC_GENERIC`, before the stored procedure):
```java
// KNOWLEDGE_BASES — no vector column
CREATE TABLE KNOWLEDGE_BASES (
    ID               VARCHAR(64)  NOT NULL PRIMARY KEY,
    SLUG             VARCHAR(64)  NOT NULL,
    NAME             VARCHAR(256) NOT NULL,
    DESCRIPTION      VARCHAR(1024),
    STORED_CATEGORY  VARCHAR(64)  NOT NULL,
    ICON             VARCHAR(64)  DEFAULT 'FolderKanban',
    IS_SEEDED        SMALLINT     NOT NULL DEFAULT 0,
    CREATED_AT       TIMESTAMP    NOT NULL DEFAULT CURRENT TIMESTAMP
)

// DOC_CUSTOM — has METADATA_EMBEDDING VECTOR
CREATE TABLE DOC_CUSTOM (
    DOCUMENT_ID       VARCHAR(36)   NOT NULL PRIMARY KEY,
    DOCUMENT_NAME     VARCHAR(256)  NOT NULL,
    KNOWLEDGE_BASE_ID VARCHAR(64)   NOT NULL,
    TITLE             VARCHAR(512),
    SUMMARY           VARCHAR(1024),
    LANGUAGE          VARCHAR(16),
    CONTENT_DATE      VARCHAR(32),
    END_DATE          VARCHAR(32),
    DOCUMENT_TYPE     VARCHAR(128),
    AUTHOR_NAMES      VARCHAR(512),
    ORGANIZATIONS     VARCHAR(512),
    LOCATION          VARCHAR(256),
    REFERENCE_NUMBER  VARCHAR(128),
    KEYWORDS          VARCHAR(1024),
    PERSONS_MENTIONED VARCHAR(512),
    METADATA_EMBEDDING VECTOR(%d, FLOAT32) NOT NULL,
    CREATED_AT        TIMESTAMP    NOT NULL DEFAULT CURRENT TIMESTAMP
)
```

**View update** (step 7 in `resetSchema` — add `DOC_CUSTOM` arm):
```sql
UNION ALL
SELECT DOCUMENT_ID, DOCUMENT_NAME, KNOWLEDGE_BASE_ID AS DOC_TYPE, TITLE, SUMMARY, CREATED_AT FROM DOC_CUSTOM
```

### 3. `truncateForColumn()` (lines 801–817)
Add guards for `DOC_CUSTOM` columns that have shorter limits than the default path assumes:
```java
// DOC_CUSTOM-specific limits
if ("KEYWORDS".equalsIgnoreCase(col) || "AUTHOR_NAMES".equalsIgnoreCase(col)
        || "ORGANIZATIONS".equalsIgnoreCase(col) || "PERSONS_MENTIONED".equalsIgnoreCase(col)) {
    return val.length() > 512 ? val.substring(0, 512) : val;
}
if ("REFERENCE_NUMBER".equalsIgnoreCase(col) || "DOCUMENT_TYPE".equalsIgnoreCase(col)
        || "LANGUAGE".equalsIgnoreCase(col)) {
    return val.length() > 128 ? val.substring(0, 128) : val;
}
if ("KNOWLEDGE_BASE_ID".equalsIgnoreCase(col)) {
    return val.length() > 64 ? val.substring(0, 64) : val;
}
if ("CONTENT_DATE".equalsIgnoreCase(col) || "END_DATE".equalsIgnoreCase(col)) {
    return val.length() > 32 ? val.substring(0, 32) : val;
}
```
Note: `KEYWORDS` is `VARCHAR(1024)` in the table but the existing `SUMMARY` guard at 1024 would already catch it — add it explicitly anyway for clarity. `AUTHOR_NAMES` and `ORGANIZATIONS` and `PERSONS_MENTIONED` are `VARCHAR(512)` so they need their own guard.

**Todo List:**
- [ ] In `Db2TransferCli.java`, add `"KNOWLEDGE_BASES"` as the first entry and `"DOC_CUSTOM"` before `"DOCUMENT_CHUNKS"` in the `JSONL_TABLES` list.
- [ ] In `resetSchema()`, add `dropIgnoreNotExists` calls for `DOC_CUSTOM` (with the other doc tables) and `KNOWLEDGE_BASES` (before `DOCUMENT_CHUNKS`).
- [ ] In `resetSchema()`, add `CREATE TABLE KNOWLEDGE_BASES` DDL block (no vector column, no `%d` formatting needed).
- [ ] In `resetSchema()`, add `CREATE TABLE DOC_CUSTOM` DDL block with `VECTOR(%d, FLOAT32)` using `.formatted(dim)`.
- [ ] In `resetSchema()`, add the `DOC_CUSTOM` UNION ALL arm to the `VIEW_ALL_DOCUMENTS` DDL — must exactly match the arm added to `SchemaInit.ensureAllDocumentsView()` in Sub-Task 2.
- [ ] In `truncateForColumn()`, add guards for `KEYWORDS` (1024), `AUTHOR_NAMES` / `ORGANIZATIONS` / `PERSONS_MENTIONED` (512), `REFERENCE_NUMBER` / `DOCUMENT_TYPE` (128), `KNOWLEDGE_BASE_ID` / `ICON` / `SLUG` / `STORED_CATEGORY` (64), `LANGUAGE` / `CONTENT_DATE` / `END_DATE` (32).
- [ ] Verify the `KNOWLEDGE_BASES` table columns that also need truncation: `NAME` (256), `DESCRIPTION` (1024), `SLUG` / `STORED_CATEGORY` / `ICON` / `ID` (64).

**Relevant Context:**
- `Db2TransferCli.java` lines 47–55 — `JSONL_TABLES` list to extend.
- `Db2TransferCli.java` lines 562–779 — `resetSchema()` method; follow the exact same print/execute pattern for each new object.
- `Db2TransferCli.java` lines 801–817 — `truncateForColumn()` guarded by column name; new entries go before the `return val` catch-all.
- The view DDL in `resetSchema()` at lines 763–776 must stay exactly in sync with `SchemaInit.ensureAllDocumentsView()` — they are the single source of truth for the same view, duplicated in two places by design.
- The shell scripts (`db2-export.sh`, `db2-import.sh`, `db2-reset.sh`) are thin wrappers that pass `--mode export|import|reset` to the CLI; no changes needed in those files.

**Status:** [x] done
