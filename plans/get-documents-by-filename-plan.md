# Plan: Document Metadata Query by Filename (`GET /documents?filename=...`)

## Overview
Implement a new query capability in `ingestion-openliberty` that allows clients to check and retrieve document metadata by `filename` via `GET /documents?filename={filename}&include_embeddings={true|false}`. This endpoint first searches `DOCUMENT_FILES` for matching document(s), then loads the associated file metadata, document summary, and typed table metadata (`DOC_BUILDING_INSPECTION`, `DOC_DOCTOR_VISIT`, `DOC_PROJECT_UPDATE`, `DOC_SOCIAL_SERVICES_VISIT`, `DOC_TRAFFIC_INCIDENT`, or `DOC_GENERIC`), and conditionally includes the vector embeddings if `include_embeddings=true`.

---

## Architecture Flow

```
GET /documents?filename=example.md[&include_embeddings=true|false]
       │
       ▼
DocumentsResource.listDocuments(category, filename, includeEmbeddings)
       │
       ▼ (if filename != null)
Db2Store.findDocumentsByFilename(filename, includeEmbeddings)
       │
       ├─► 1. Query DOCUMENT_FILES WHERE FILENAME = ?
       │      (Gets documentId, filename, mimeType, fileSize, createdAt, NO BLOB content)
       │
       ├─► 2. Query DOCUMENT_CHUNKS by DOCUMENT_ID (chunk_count, category, created_at)
       │
       ├─► 3. Query typed tables (DOC_BUILDING_INSPECTION, etc. or DOC_GENERIC)
       │      - Extract metadata fields (without METADATA_EMBEDDING by default)
       │      - If includeEmbeddings=true, decode METADATA_EMBEDDING to List<Double>
       │
       └─► Return List<DocumentSummaryResponse> (empty list [] if not found)
```

---

## Sub-Tasks

### Sub-Task 1: Add Filename Search and Embedding Support in `Db2Store`
- **Intent**: Query `DOCUMENT_FILES` by `FILENAME` (ignoring file content BLOB) and resolve chunk count, category, and typed metadata (with optional embedding decoding). Ensure that if a document file exists without metadata in typed tables or `DOC_GENERIC`, an empty JSON object `{}` is returned for `typed_metadata` rather than `null`.
- **Expected Outcomes**:
  - `Db2Store.findDocumentsByFilename(String filename, boolean includeEmbeddings)` returns a `List<DocumentSummary>` matching the filename.
  - If a file exists in `DOCUMENT_FILES` but has no corresponding record in typed tables or `DOC_GENERIC`, `typed_metadata` is set to an empty map `{}` (`Collections.emptyMap()`).
  - When `includeEmbeddings` is `true`, `typed_metadata` includes `metadata_embedding` as a list of floats/doubles (`List<Double>`); when `false`, `metadata_embedding` is excluded.
  - Return empty list `[]` when no document matches the filename.
- **Todo List**:
  1. Add `findDocumentsByFilename(String filename, boolean includeEmbeddings)` to `Db2Store.java`.
  2. Implement helper query to load records from `DOCUMENT_FILES` matching `FILENAME = ?` (selecting `DOCUMENT_ID`, `FILENAME`, `MIME_TYPE`, `FILE_SIZE`, `CREATED_AT`).
  3. For each found `DOCUMENT_ID`, query `DOCUMENT_CHUNKS` (or `VIEW_ALL_DOCUMENTS`) to obtain category and chunk count.
  4. Query typed table / `DOC_GENERIC` to populate typed metadata. Ensure `typed_metadata` defaults to `{}` (empty map) instead of `null` if no metadata is found.
  5. Include `METADATA_EMBEDDING` decoding via `decodeLittleEndianFloats` when `includeEmbeddings` is true.
- **Relevant Context**:
  - [`Db2Store.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java:406)
  - [`Db2Store.decodeLittleEndianFloats()`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java:891)
  - [`Db2Store.fetchTypedMetadata()`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java:999)
- **Status**: `[ ] pending`

---

### Sub-Task 2: Update `DocumentsResource` Endpoint
- **Intent**: Extend `GET /documents` to support `@QueryParam("filename")` and `@QueryParam("include_embeddings")`.
- **Expected Outcomes**:
  - `GET /documents?filename=foo.md` returns HTTP 200 with JSON array of matching `DocumentSummaryResponse` objects (or `[]` if none match).
  - `GET /documents?filename=foo.md&include_embeddings=true` includes embedding vectors in `typed_metadata`.
  - When `filename` is not provided, existing behavior (`listDocuments(category)`) remains backward-compatible.
- **Todo List**:
  1. Update `DocumentsResource.listDocuments` method signature to accept `@QueryParam("filename") String filename` and `@QueryParam("include_embeddings") @DefaultValue("false") boolean includeEmbeddings`.
  2. If `filename` is non-null and not blank, delegate to `db2Store.findDocumentsByFilename(filename, includeEmbeddings)`.
  3. Return HTTP 200 with `List<DocumentSummaryResponse>`.
- **Relevant Context**:
  - [`DocumentsResource.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/DocumentsResource.java:550)
  - [`DocumentSummaryResponse.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/DocumentSummaryResponse.java:11)
- **Status**: `[ ] pending`

---

### Sub-Task 3: Update `local/openapi.yaml` and Documentation
- **Intent**: Document the new `filename` and `include_embeddings` query parameters and response schema in the OpenAPI specification and project README.
- **Expected Outcomes**:
  - `local/openapi.yaml` accurately describes the `filename` and `include_embeddings` query parameters for `GET /documents`.
  - `ingestion-openliberty/README.md` is updated with endpoint details and example usage.
- **Todo List**:
  1. Update `GET /documents` parameter definitions in `local/openapi.yaml`.
  2. Update documentation in `ingestion-openliberty/README.md`.
- **Relevant Context**:
  - [`local/openapi.yaml`](../local/openapi.yaml:9)
  - [`ingestion-openliberty/README.md`](../ingestion-openliberty/README.md:100)
- **Status**: `[ ] pending`

---

### Sub-Task 4: (Optional / Follow-up) Update `tools/ingest_sample_data.py`
- **Intent**: Leverage the new endpoint in `tools/ingest_sample_data.py` to skip already ingested files.
- **Expected Outcomes**:
  - `ingest_sample_data.py` checks `GET /documents?filename={name}` before uploading and skips if already present.
- **Todo List**:
  1. Add a check in `process_task` / `upload_document` querying `GET /documents?filename=...`.
  2. Skip upload if document exists.
- **Relevant Context**:
  - [`tools/ingest_sample_data.py`](../tools/ingest_sample_data.py:176)
- **Status**: `[ ] pending`
