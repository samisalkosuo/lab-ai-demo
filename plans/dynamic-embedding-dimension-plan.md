# Dynamic Embedding Dimension Configuration Plan

## Top-Level Overview

Configure the Db2 vector dimension dynamically across the ingestion service (`ingestion-openliberty`) using the existing `EMBEDDING_DIMENSION` environment variable (default: `4096`). Currently, several DDL definitions and stored procedures in `SchemaInit.java` and DML statements in `Db2Store.java` hardcode `4096` in `VECTOR(..., 4096, FLOAT32)` and `VECTOR(4096, FLOAT32)` definitions. By parameterizing these SQL templates via `AppConfig`, changing the embedding model or dimension only requires updating the `EMBEDDING_DIMENSION` environment variable.

## Sub-Tasks

### Sub-Task 1: Inject AppConfig into SchemaInit and Parameterize Table & Procedure DDL

- **Intent**: Ensure database schema initialization (tables and stored procedure) dynamically creates vector columns matching the configured embedding dimension rather than hardcoding 4096.
- **Expected Outcomes**:
  - `SchemaInit` injects `AppConfig` and reads `config.getEmbeddingDimension()` (falling back to 4096 if config is unavailable).
  - `DOCUMENT_CHUNKS` table creation uses dynamic `VECTOR(<dim>, FLOAT32)`.
  - `INSERT_CHUNK` stored procedure definition uses dynamic `VECTOR(p_embedding, <dim>, FLOAT32)`.
  - All 5 typed metadata tables (`DOC_BUILDING_INSPECTION`, `DOC_DOCTOR_VISIT`, `DOC_PROJECT_UPDATE`, `DOC_SOCIAL_SERVICES_VISIT`, `DOC_TRAFFIC_INCIDENT`) use dynamic `METADATA_EMBEDDING VECTOR(<dim>, FLOAT32)` column definitions.
- **Todo List**:
  - [x] Add `@Inject private AppConfig config;` to `SchemaInit.java` with a fallback helper method `getEmbeddingDimension()`.
  - [x] Update `ensureTable()` in `SchemaInit.java` to use the dynamic dimension in `DOCUMENT_CHUNKS`.
  - [x] Update `ensureProcedure()` in `SchemaInit.java` to use the dynamic dimension in `INSERT_CHUNK`.
  - [x] Update `ensureBuildingInspectionTable()`, `ensureDoctorVisitTable()`, `ensureProjectUpdateTable()`, `ensureSocialServicesVisitTable()`, and `ensureTrafficIncidentTable()` in `SchemaInit.java` to use the dynamic dimension in `METADATA_EMBEDDING`.
- **Relevant Context**:
  - [`SchemaInit.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java)
  - [`AppConfig.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/config/AppConfig.java)
- **Status**: `[x] done`

---

### Sub-Task 2: Parameterize Typed Metadata Insert Statements in Db2Store

- **Intent**: Ensure `Db2Store` insert statements for the 5 typed metadata tables use the configured vector dimension rather than hardcoding 4096 in `VECTOR(CAST(? AS CLOB(64K)), <dim>, FLOAT32)`.
- **Expected Outcomes**:
  - `Db2Store` uses a helper method or reads `config.getEmbeddingDimension()` when building insert statements.
  - All 5 typed metadata insert methods (`insertBuildingInspection`, `insertDoctorVisit`, `insertProjectUpdate`, `insertSocialServicesVisit`, `insertTrafficIncident`) format SQL with the dynamic dimension.
- **Todo List**:
  - [x] Add a helper method `getEmbeddingDimension()` in `Db2Store.java` that accesses `config.getEmbeddingDimension()` with a safe default.
  - [x] Update `insertBuildingInspection()` SQL to use the dynamic dimension.
  - [x] Update `insertDoctorVisit()` SQL to use the dynamic dimension.
  - [x] Update `insertProjectUpdate()` SQL to use the dynamic dimension.
  - [x] Update `insertSocialServicesVisit()` SQL to use the dynamic dimension.
  - [x] Update `insertTrafficIncident()` SQL to use the dynamic dimension.
- **Relevant Context**:
  - [`Db2Store.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java)
  - [`AppConfig.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/config/AppConfig.java)
- **Status**: `[x] done`

---

### Sub-Task 3: Validation and Code Verification

- **Intent**: Verify that all vector column definitions and vector SQL constructors in `ingestion-openliberty` use the configured dimension with no residual hardcoded `4096` in SQL queries, and verify that default fallback behavior is preserved.
- **Expected Outcomes**:
  - No SQL DDL/DML in `SchemaInit.java` or `Db2Store.java` hardcodes vector dimension.
  - Code compiles cleanly and environment variable overrides are verified.
- **Todo List**:
  - [x] Perform a codebase search across `ingestion-openliberty` to ensure no SQL vector dimension literals were missed.
  - [x] Verify clean imports and absence of compilation/syntax errors.
- **Relevant Context**:
  - [`SchemaInit.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java)
  - [`Db2Store.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java)
  - [`AppConfig.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/config/AppConfig.java)
  - [`Dockerfile`](../ingestion-openliberty/Dockerfile)
- **Status**: `[x] done`
