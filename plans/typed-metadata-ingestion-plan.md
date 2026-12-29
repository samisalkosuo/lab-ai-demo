# Plan: Typed Metadata Tables, OpenLiberty Endpoints, Ingestion CLI, and Java Db2 Export/Import CLI

## Overview

This plan defines the schema expansion, backend REST API extensions in OpenLiberty, a rich Python CLI for ingestion, and a lightweight standalone Java CLI for high-performance Db2 export/import preserving vector embeddings.

The goal is to support **5 distinct typed document categories** (5,120 sample files) + **1 generic fallback table** for arbitrary documents:
1. `building_inspection` -> `DOC_BUILDING_INSPECTION`
2. `doctor_visit` -> `DOC_DOCTOR_VISIT`
3. `project_update` -> `DOC_PROJECT_UPDATE`
4. `social_services_visit` -> `DOC_SOCIAL_SERVICES_VISIT`
5. `traffic_incident` -> `DOC_TRAFFIC_INCIDENT`
6. `generic / other` -> `DOC_GENERIC`

Every document type table has `DOCUMENT_ID VARCHAR(36)` as Primary Key (matching `DOCUMENTS.DOCUMENT_ID` for chunks), `DOCUMENT_NAME VARCHAR(256)` for the filename, typed columns with strict VARCHAR bounds, `SUMMARY VARCHAR(1024)` (with code-level string truncation to prevent overflow), and `CREATED_AT`. Typed tables also store `METADATA_EMBEDDING VECTOR(4096, FLOAT32)`.

---

## Architecture Overview

```mermaid
erDiagram
    DOC_BUILDING_INSPECTION {
        VARCHAR document_id PK
        VARCHAR document_name
        VARCHAR inspection_date
        VARCHAR country
        VARCHAR municipality
        VARCHAR address
        VARCHAR inspector_name
        VARCHAR building_type
        INT construction_year
        INT number_of_floors
        VARCHAR primary_materials
        VARCHAR title
        VARCHAR summary
        VECTOR metadata_embedding
        TIMESTAMP created_at
    }

    DOC_GENERIC {
        VARCHAR document_id PK
        VARCHAR document_name
        VARCHAR category
        CLOB metadata
        TIMESTAMP created_at
    }

    DOCUMENTS {
        VARCHAR id PK
        VARCHAR document_id FK
        CLOB content
        VECTOR embedding
        CLOB metadata
        TIMESTAMP created_at
    }

    DOC_BUILDING_INSPECTION ||--o{ DOCUMENTS : "document_id"
    DOC_GENERIC ||--o{ DOCUMENTS : "document_id"
```

---

## Sub-Tasks

### Sub-Task 1: Db2 DDL and Schema Initialization (`SchemaInit.java`)

**Intent**
Extend [`SchemaInit.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java:1) to automatically create the 5 typed metadata tables + `DOC_GENERIC` table and a unified view `VIEW_ALL_DOCUMENTS` on startup.

**Expected Outcomes**
- 6 tables created in Db2:
  - `DOC_GENERIC` (
      `DOCUMENT_ID` VARCHAR(36) NOT NULL PRIMARY KEY,
      `DOCUMENT_NAME` VARCHAR(256) NOT NULL,
      `CATEGORY` VARCHAR(128),
      `METADATA` CLOB(64K),
      `CREATED_AT` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  - `DOC_BUILDING_INSPECTION` (
      `DOCUMENT_ID` VARCHAR(36) NOT NULL PRIMARY KEY,
      `DOCUMENT_NAME` VARCHAR(256) NOT NULL,
      `INSPECTION_DATE` VARCHAR(32),
      `COUNTRY` VARCHAR(128),
      `MUNICIPALITY` VARCHAR(128),
      `ADDRESS` VARCHAR(512),
      `INSPECTOR_NAME` VARCHAR(128),
      `BUILDING_TYPE` VARCHAR(128),
      `CONSTRUCTION_YEAR` INT,
      `NUMBER_OF_FLOORS` INT,
      `PRIMARY_MATERIALS` VARCHAR(512),
      `TITLE` VARCHAR(512),
      `SUMMARY` VARCHAR(1024),
      `METADATA_EMBEDDING` VECTOR(4096, FLOAT32) NOT NULL,
      `CREATED_AT` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  - `DOC_DOCTOR_VISIT` (
      `DOCUMENT_ID` VARCHAR(36) NOT NULL PRIMARY KEY,
      `DOCUMENT_NAME` VARCHAR(256) NOT NULL,
      `VISIT_DATE` VARCHAR(32),
      `LOCATION` VARCHAR(256),
      `PATIENT_AGE` INT,
      `PATIENT_GENDER` VARCHAR(32),
      `SEVERITY_LEVEL` VARCHAR(64),
      `TITLE` VARCHAR(512),
      `SUMMARY` VARCHAR(1024),
      `METADATA_EMBEDDING` VECTOR(4096, FLOAT32) NOT NULL,
      `CREATED_AT` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  - `DOC_PROJECT_UPDATE` (
      `DOCUMENT_ID` VARCHAR(36) NOT NULL PRIMARY KEY,
      `DOCUMENT_NAME` VARCHAR(256) NOT NULL,
      `PROJECT_TITLE` VARCHAR(512),
      `COMPANY_NAME` VARCHAR(256),
      `REPORT_DATE` VARCHAR(32),
      `REPORTING_PERIOD` VARCHAR(64),
      `QUARTER` VARCHAR(32),
      `PROJECT_MANAGER` VARCHAR(128),
      `PERCENTAGE_COMPLETE` INT,
      `TITLE` VARCHAR(512),
      `SUMMARY` VARCHAR(1024),
      `METADATA_EMBEDDING` VECTOR(4096, FLOAT32) NOT NULL,
      `CREATED_AT` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  - `DOC_SOCIAL_SERVICES_VISIT` (
      `DOCUMENT_ID` VARCHAR(36) NOT NULL PRIMARY KEY,
      `DOCUMENT_NAME` VARCHAR(256) NOT NULL,
      `VISIT_DATE` VARCHAR(32),
      `LOCATION` VARCHAR(256),
      `ADDRESS` VARCHAR(512),
      `VISIT_TYPE` VARCHAR(128),
      `CLIENT_NAME` VARCHAR(128),
      `CASE_SEVERITY` VARCHAR(64),
      `NEXT_FOLLOW_UP_DATE` VARCHAR(32),
      `TITLE` VARCHAR(512),
      `SUMMARY` VARCHAR(1024),
      `METADATA_EMBEDDING` VECTOR(4096, FLOAT32) NOT NULL,
      `CREATED_AT` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  - `DOC_TRAFFIC_INCIDENT` (
      `DOCUMENT_ID` VARCHAR(36) NOT NULL PRIMARY KEY,
      `DOCUMENT_NAME` VARCHAR(256) NOT NULL,
      `INCIDENT_DATE` VARCHAR(32),
      `INCIDENT_TIME` VARCHAR(32),
      `LOCATION` VARCHAR(256),
      `MUNICIPALITY` VARCHAR(128),
      `INCIDENT_NUMBER` VARCHAR(128),
      `INCIDENT_TYPE` VARCHAR(128),
      `REPORTING_OFFICER` VARCHAR(128),
      `NUMBER_OF_VEHICLES` INT,
      `WEATHER_CONDITIONS` VARCHAR(512),
      `ROAD_CONDITIONS` VARCHAR(512),
      `TITLE` VARCHAR(512),
      `SUMMARY` VARCHAR(1024),
      `METADATA_EMBEDDING` VECTOR(4096, FLOAT32) NOT NULL,
      `CREATED_AT` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
- Db2 View `VIEW_ALL_DOCUMENTS` created to provide a unified `UNION ALL` across all 6 tables.

**Relevant Context**
- Reference [`SchemaInit.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java:1)
- Model metadata files in `reports-sample-metadata/*/metadata.json`

**Status** [ ] pending

---

### Sub-Task 2: Db2 Store Layer (`Db2Store.java` & Models)

**Intent**
Implement Java record models, length validation/truncation helpers, and direct `PreparedStatement` persistence methods in [`Db2Store.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java:1) for `DOC_GENERIC` and all 5 document types.

**Expected Outcomes**
- Helper utility method `truncate(String value, int maxLength)` to safely guard all VARCHAR insertions against buffer/column overflow.
- Type-safe records:
  - `GenericDocumentRecord` (documentId, documentName, category, metadataJson)
  - `BuildingInspectionRecord`
  - `DoctorVisitRecord`
  - `ProjectUpdateRecord`
  - `SocialServicesVisitRecord`
  - `TrafficIncidentRecord`
- Persistence methods using direct `PreparedStatement` with truncation applied:
  - `insertGenericDocument(GenericDocumentRecord record)`
  - `insertBuildingInspection(BuildingInspectionRecord record, List<Double> embedding)`
  - `insertDoctorVisit(DoctorVisitRecord record, List<Double> embedding)`
  - `insertProjectUpdate(ProjectUpdateRecord record, List<Double> embedding)`
  - `insertSocialServicesVisit(SocialServicesVisitRecord record, List<Double> embedding)`
  - `insertTrafficIncident(TrafficIncidentRecord record, List<Double> embedding)`
- Update `deleteDocument(documentId)` to delete from `DOCUMENTS` and the parent document tables.
- Update `listDocuments()` to query `VIEW_ALL_DOCUMENTS` with chunk counts.

**Status** [ ] pending

---

### Sub-Task 3: OpenLiberty REST Endpoints (`DocumentsResource.java`)

**Intent**
Update existing generic `POST /documents/ingest` to persist to `DOC_GENERIC` and add dedicated POST endpoints for each document type.

**Expected Outcomes**
- Generic endpoint `POST /documents/ingest`:
  - Chunks, embeds, persists chunks to `DOCUMENTS`.
  - Persists document header to `DOC_GENERIC` with `documentId`, `documentName`, `category`.
- Typed endpoints under `/documents/ingest/{type}`:
  - `POST /documents/ingest/building-inspection`
  - `POST /documents/ingest/doctor-visit`
  - `POST /documents/ingest/project-update`
  - `POST /documents/ingest/social-services-visit`
  - `POST /documents/ingest/traffic-incident`
- Typed endpoints accept `multipart/form-data`:
  - `file`: Document file
  - `metadata`: JSON string representing the type's metadata fields
- Orchestration workflow in typed endpoints:
  1. Generate `documentId = UUID.randomUUID().toString()`.
  2. Parse and validate metadata JSON payload into corresponding typed record.
  3. Chunk document via `DoclingClient` & `DoclingChunker`.
  4. Embed chunks via `OllamaEmbeddingClient` and save to `DOCUMENTS`.
  5. Synthesize metadata text summary string (using original un-truncated metadata for embedding fidelity), embed it, and save the record to the corresponding `DOC_*` table.
  6. Return `201 Created` with document ID, filename, type, chunk count, and metadata summary.

**Relevant Context**
- Reference [`DocumentsResource.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/DocumentsResource.java:1)

**Status** [ ] pending

---

### Sub-Task 4: Python Ingestion CLI (`ingest-cli`)

**Intent**
Build an ergonomic Python CLI with `argparse` and `rich` progress bars supporting single and bulk ingestion.

**Expected Outcomes**
- Python script (e.g., `tools/ingest_cli.py`) with:
  - CLI options: `--url` (OpenLiberty endpoint), `--file`, `--metadata`, `--type`, `--docs-dir`, `--metadata-dir`, `--concurrency`.
  - Single mode: uploads one document and its metadata JSON to either `/documents/ingest` or `/documents/ingest/{type}`.
  - Bulk mode: scans `reports-sample-metadata/`, finds corresponding document files in `--docs-dir`, displays dynamic progress bar with elapsed time, speed, success count, error count.
  - Graceful retry / error logging for failed documents.

**Status** [ ] pending

---

### Sub-Task 5: Standalone Java Db2 Export/Import CLI Tool

**Intent**
Create a standalone Java CLI utility using the Db2 JCC driver (`com.ibm.db2.jcc.DB2Driver`) to stream and dump all tables (and their 4096-dim float vectors) to and from disk (JSONL format) with minimal parameters.

**Expected Outcomes**
- Standalone runnable JAR or Maven submodule with minimal CLI parameters:
  - Flags: `--url <jdbc-url>` (e.g. `jdbc:db2://localhost:50000/ragdb`), `--user <user>`, `--password <pwd>`, `--mode <export|import>`, `--dir <output/input-dir>`
  - Defaults to reading standard env vars (`DB2_HOST`, `DB2_PORT`, `DB2_DATABASE`, `DB2_USER`, `DB2_PASSWORD`) if CLI parameters are omitted.
- **Export operation:**
  - Streams rows from `DOCUMENTS`, `DOC_GENERIC`, and the 5 `DOC_*` tables.
  - Decodes `VECTOR` byte arrays into float arrays and serializes to JSONL files (one `.jsonl` per table).
- **Import operation:**
  - Reads table `.jsonl` files.
  - Executes batch `PreparedStatement` inserts directly into any target Db2 instance at high speed with string truncation applied.

**Status** [ ] pending
