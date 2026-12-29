# Plan: Source Document Storage and Download in Ingestion OpenLiberty API

## Top-Level Overview
Currently, the OpenLiberty Ingestion API processes uploaded documents (PDF, Markdown, docx, etc.) with Docling, breaks them into chunks, calculates embeddings, and stores chunk records in Db2 (`DOCUMENTS` and typed `DOC_*` metadata tables). However, the original source binary file is discarded after extraction.

This feature adds persistence for the original raw document file into a dedicated DB2 table `DOCUMENT_FILES` (with max size 100MB BLOB), updates the ingestion workflows (generic & all typed endpoints) to persist the file and mime-type, updates `GET /documents` to expose file metadata (`file_size`, `mime_type`), updates deletion to remove the stored file, and introduces `GET /documents/{document_id}/file` to download/stream the source document.

---

## Sub-Tasks

### Sub-Task 1: Database Schema & Models for Source Document Storage
- **Intent**: Define table schema in DB2 for storing binary files and update/create Java model records.
- **Expected Outcomes**:
  - `DOCUMENT_FILES` table automatically created on startup via `SchemaInit.java`.
  - Schema columns: `DOCUMENT_ID` (VARCHAR(36) PRIMARY KEY), `FILENAME` (VARCHAR(512)), `MIME_TYPE` (VARCHAR(128)), `FILE_SIZE` (BIGINT), `CONTENT` (BLOB(100M)), `CREATED_AT` (TIMESTAMP).
  - Data transfer models created/updated: `DocumentFileRecord` (or similar), and updated `DocumentSummary` and `DocumentSummaryResponse` to include `mime_type` and `file_size`.
- **Todo List**:
  1. Add `ensureDocumentFilesTable(Connection conn)` in `SchemaInit.java` to check for and create `DOCUMENT_FILES`.
  2. Create model record `DocumentFile` / `DocumentFileRecord` in `lab.aidemo.ingestion.model`.
  3. Update `DocumentSummary` and `DocumentSummaryResponse` to include optional/nullable `file_size` (Long) and `mime_type` (String).
- **Relevant Context**:
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java`
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/DocumentSummary.java`
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/model/DocumentSummaryResponse.java`
- **Status**: `[ ] pending`

---

### Sub-Task 2: Db2Store Persistence and Retrieval Operations
- **Intent**: Implement DB operations in `Db2Store` to store raw files, fetch raw files, delete raw files, and update document listings with file info.
- **Expected Outcomes**:
  - `insertDocumentFile(String documentId, String filename, String mimeType, long fileSize, byte[] content)` or InputStream streaming method.
  - `getDocumentFile(String documentId)` returning `Optional<DocumentFile>`.
  - `deleteDocument(String documentId)` deletes from `DOCUMENT_FILES` in addition to parent tables and `DOCUMENTS`.
  - `listDocuments()` joins `DOCUMENT_FILES` (LEFT JOIN) to return `file_size` and `mime_type`.
- **Todo List**:
  1. Implement `insertDocumentFile` in `Db2Store.java` using `setBinaryStream` / `setBytes`.
  2. Implement `getDocumentFile` in `Db2Store.java` retrieving metadata and binary stream / bytes.
  3. Update `deleteDocument` in `Db2Store.java` to delete from `DOCUMENT_FILES WHERE DOCUMENT_ID = ?`.
  4. Update `listDocuments` SQL in `Db2Store.java` with LEFT JOIN to `DOCUMENT_FILES` to populate `mime_type` and `file_size`.
- **Relevant Context**:
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java`
- **Status**: `[ ] pending`

---

### Sub-Task 3: Ingestion Endpoints File Storing & Download API Endpoint
- **Intent**: Store uploaded binary content in all ingestion endpoints, derive or extract MIME type, and expose the download endpoint `GET /documents/{document_id}/file`.
- **Expected Outcomes**:
  - All ingestion endpoints (`/documents/ingest` and `/documents/ingest/*` typed endpoints) persist the raw binary file to `DOCUMENT_FILES`.
  - New endpoint `GET /documents/{document_id}/file` serves the file binary with appropriate `Content-Type` and `Content-Disposition` header.
  - Return HTTP 404 when file is not found.
  - Mime type detection fallback (from `EntityPart.getMediaType()` or file extension / `URLConnection.guessContentTypeFromName`).
- **Todo List**:
  1. Update `POST /documents/ingest` and typed endpoints in `DocumentsResource.java` to call `db2Store.insertDocumentFile(...)`.
  2. Implement `GET /documents/{document_id}/file` in `DocumentsResource.java` returning `Response.ok(content, mimeType).header("Content-Disposition", "attachment; filename=\"" + filename + "\"").build()`.
  3. Update `GET /documents` to map `mimeType` and `fileSize` in the response list.
- **Relevant Context**:
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/DocumentsResource.java`
- **Status**: `[ ] pending`

---

### Sub-Task 4: Build Verification & Documentation Update
- **Intent**: Validate compilation, packaging, and verify alignment with existing APIs.
- **Expected Outcomes**:
  - `mvn clean compile` passes with zero errors.
  - OpenAPI/Swagger or README notes updated if necessary.
- **Todo List**:
  1. Run project build / compile verification.
  2. Ensure clean code conventions and log outputs.
- **Relevant Context**:
  - `ingestion-openliberty/pom.xml`
  - `ingestion-openliberty/README.md`
- **Status**: `[ ] pending`
