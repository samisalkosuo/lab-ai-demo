# Document Ingestion Tool Plan (`ingest_all.py`)

## Top-Level Overview
Create a dedicated zero-argument document ingestion tool [`tools/ingest_all.py`](tools/ingest_all.py) that iterates over all subdirectories under [`documents/`](../documents/), reads each `metadata.json`, matches document files in the same directory, and posts the document and its metadata to the corresponding typed REST endpoint defined in [`local/openapi.yaml`](../local/openapi.yaml).

---

## Sub-Tasks

### Sub-Task 1: Design and Implement Zero-Argument Ingestion Script
- **Intent**: Provide an easy-to-use, zero-parameter script that automatically discovers all documents and metadata in [`documents/`](../documents/) and submits them to the OpenLiberty backend.
- **Expected Outcomes**:
  - [`tools/ingest_all.py`](tools/ingest_all.py) created.
  - Automatically scans any subfolder inside [`documents/`](../documents/) for `metadata.json`.
  - Maps document types (`building_inspection`, `doctor_visit`, `project_update`, `social_services_visit`, `traffic_incident`) to their specific REST API endpoints (`/documents/ingest/<type>`).
  - Reads metadata items (handling both list and single object JSON formats) and pairs them with local files located in the same directory.
  - Defaults base URL to `http://localhost:9080` (overridable via `INGESTION_URL` environment variable if needed).
  - Handles multipart/form-data upload with `file` and `metadata` parts according to [`local/openapi.yaml`](../local/openapi.yaml).
  - Provides clear progress output and a summary report of successes, skips, and failures.
- **Todo List**:
  - [ ] Create [`tools/ingest_all.py`](tools/ingest_all.py) with directory traversal, JSON parsing, API routing, and HTTP upload logic.
  - [ ] Add support for dynamic file discovery to handle arbitrary document counts across subdirectories.
  - [ ] Include detailed error handling and final summary reporting.
- **Relevant Context**:
  - REST endpoints from [`local/openapi.yaml`](../local/openapi.yaml)
  - Existing patterns from [`tools/ingest_cli.py`](../tools/ingest_cli.py)
  - Data structure in [`documents/`](../documents/)
- **Status**: `[x] done`

### Sub-Task 2: Verification and Documentation
- **Intent**: Validate that the script syntax and structure conform to Python best practices and match the OpenAPI endpoints and folder layout.
- **Expected Outcomes**:
  - Syntax check and sanity test of [`tools/ingest_all.py`](tools/ingest_all.py).
  - Verification of task discovery and endpoint matching against [`local/openapi.yaml`](../local/openapi.yaml).
- **Todo List**:
  - [x] Validate script structure and imports.
  - [x] Verify endpoint mapping matches [`local/openapi.yaml`](../local/openapi.yaml) routes exactly.
- **Relevant Context**:
  - [`local/openapi.yaml`](../local/openapi.yaml)
  - [`documents/`](../documents/)
- **Status**: `[x] done`
