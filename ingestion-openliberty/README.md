# ingestion-openliberty

Java 21 + OpenLiberty implementation of the document ingestion API.  
API-compatible replacement for the Python ingestion service, using **docling-serve** for document extraction and **JDBC `VECTOR_DISTANCE`** for native vector search against IBM Db2.

---

## Prerequisites

- **Docker** or **Podman** (required for build and run)
- **Java 21** and **Maven 3.9+** — local development only; not needed when building via Docker
- A running **IBM Db2 Community Edition** container (see [Starting Db2](#starting-db2) below)
- A running **docling-serve** container (see [Starting docling-serve](#starting-docling-serve) below)
- A running **Ollama** instance with the embedding and chat models pulled

---

## Environment Variables

All configuration is read at startup via MicroProfile Config (environment variables).

| Variable | Default | Description |
|---|---|---|
| `DB2_HOST` | `localhost` | Db2 server hostname |
| `DB2_PORT` | `50000` | Db2 server port |
| `DB2_USER` | `db2inst1` | Db2 username |
| `DB2_PASSWORD` | *(required)* | Db2 password |
| `DB2_DATABASE` | `ragdb` | Db2 database name |
| `DOCLING_URL` | `http://localhost:5001` | docling-serve base URL |
| `OLLAMA_URL` | `http://localhost:8080` | Ollama base URL |
| `OLLAMA_AUTH` | `admin:password` | Ollama Basic auth in `user:password` format |
| `OLLAMA_EMBEDDING_MODEL` | `qwen3-embedding:8b` | Embedding model name |
| `OLLAMA_CHAT_MODEL` | `qwen2.5:3b` | LLM model name (used for LLM classification) |
| `EMBEDDING_DIMENSION` | `4096` | Vector dimension (must match the embedding model output) |
| `CLASSIFICATION_CATEGORIES` | `technical,legal,financial,general,other` | Known document categories (comma-separated) |
| `CHUNK_MAX_TOKENS` | `512` | Target token budget per chunk (word-count approximation) |

---

## Build

Build the Docker image from the repo root or from within `ingestion-openliberty/`:

```bash
# Docker
docker build -t ingestion-openliberty:latest ingestion-openliberty/

# Podman
podman build -t ingestion-openliberty:latest ingestion-openliberty/
```

The multi-stage build:
1. **Stage 1** (`maven:3.9-eclipse-temurin-21`) — compiles the source and produces `target/ingestion-openliberty.war`
2. **Stage 2** (`icr.io/appcafe/open-liberty:kernel-slim-java21-openj9-ubi`) — copies the WAR, `server.xml`, and the Db2 JDBC driver into the Liberty image

---

## Run

```bash
docker run -it --rm \
  --name ingestion \
  --network=host \
  -e DB2_HOST=localhost \
  -e DB2_PORT=50000 \
  -e DB2_USER=db2inst1 \
  -e DB2_PASSWORD=passw0rd \
  -e DB2_DATABASE=ragdb \
  -e DOCLING_URL=http://localhost:5001 \
  -e OLLAMA_URL=http://localhost:8080 \
  -e OLLAMA_AUTH=admin:passw0rd \
  -e OLLAMA_EMBEDDING_MODEL=qwen3-embedding:8b \
  -e OLLAMA_CHAT_MODEL=qwen2.5:3b \
  -e EMBEDDING_DIMENSION=4096 \
  -p 9080:9080 \
  -v $(pwd)/backup:/backup \
  ingestion-openliberty:latest
```

> **Note:** the `-v $(pwd)/backup:/backup` mount makes the `/backup` directory available inside the container for export and import operations. Create the local directory first with `mkdir -p backup`.

Or use an env file:

```bash
docker run --rm --name ingestion --network=host --env-file .env \
  -p 9080:9080 -v $(pwd)/backup:/backup \
  ingestion-openliberty:latest
```

The service is ready when Liberty logs `The defaultServer server is ready to run a smarter planet`.

### Export / Import against a running container

Once the container is running (with the `/backup` volume mounted), use `podman exec` to run the transfer scripts without stopping the service:

```bash
# Export — dump all tables to the mounted backup directory
podman exec -e DB2_PASSWORD=passw0rd ingestion-openliberty db2-export.sh

# Import — load data from the mounted backup directory
podman exec -e DB2_PASSWORD=passw0rd ingestion-openliberty db2-import.sh
```

Override any connection variable on the fly with additional `-e` flags:

```bash
podman exec \
  -e DB2_HOST=other-host \
  -e DB2_PASSWORD=secret \
  -e DB2_EXPORT_DIR=/backup \
  ingestion db2-export.sh
```

> **Note:** `DB2_PASSWORD` is not baked into the image. Always pass it explicitly via `-e` (or ensure it is already set in the container's environment via `--env-file` at startup).

---

## Starting Db2

Db2 Community Edition runs as a container. If you use [`aidemo.py`](../aidemo.py) from the repository root, `python aidemo.py start db2` starts it with the values from `config.ini`. To start it by hand, use Podman or Docker (needs at least 4 GB RAM and 2 CPUs allocated to the container runtime):

```bash
podman run -d \
  --name db2server \
  --privileged=true \
  -p 50000:50000 \
  -e LICENSE=accept \
  -e DB2INST1_PASSWORD=<db2-instance-password> \
  -e DBNAME=ragdb \
  -e ARCHIVE_LOGS=false \
  -e AUTOCONFIG=false \
  -v db2data:/database \
  icr.io/db2_community/db2:latest
```

With Docker, replace `podman` with `docker` and keep the options the same. Use the same password as `DB2_PASSWORD` for the ingestion container.

> **Note:** `--privileged=true` is required by Db2 for internal system operations and IPC resources.

| Variable | Purpose | Value used here |
|---|---|---|
| `LICENSE` | Must be `accept` to accept the Db2 license terms. | `accept` |
| `DB2INST1_PASSWORD` | Password of the instance owner `db2inst1`. | your own password |
| `DBNAME` | Database created on first start. | `ragdb` |
| `ARCHIVE_LOGS` | Log archiving (`true` or `false`). Off to save disk space in development. | `false` |
| `AUTOCONFIG` | Automatic memory and buffer tuning at startup. Off for a faster start. | `false` |

On first start Db2 initialises the instance and creates the database, which takes about 60 to 90 seconds. Follow the progress with:

```bash
podman logs -f db2server
# Ready when you see: (*) Setup has completed.
```

To run `db2` commands inside the container:

```bash
podman exec -ti -u db2inst1 db2server bash -c "db2 connect to ragdb && db2 list tables for schema db2inst1"

# or open a shell as the instance user
podman exec -ti -u db2inst1 db2server bash
db2 connect to ragdb
```

The ingestion API creates and checks the required schema, tables and vector storage on startup, so you do not need to create tables by hand.

---

## Starting docling-serve

```bash
podman run -d \
  --name docling-serve \
  -p 5001:5001 \
  quay.io/ds4sd/docling-serve:latest
```

---

## Starting Ollama

Assumes Ollama is already installed and running.  Pull the required models before starting the ingestion service:

```bash
ollama pull qwen3-embedding:8b
ollama pull qwen2.5:3b
```

---

## Schema Initialisation

On first startup the service automatically creates (if not already present):

- `DOCUMENTS` table with VECTOR embedding column for chunks
- `DOCUMENTS_DOCUMENT_ID_IDX` index on `DOCUMENT_ID`
- `INSERT_CHUNK` stored procedure
- `DOC_GENERIC` table for arbitrary uploaded documents
- 5 typed document tables with `METADATA_EMBEDDING VECTOR(4096, FLOAT32)`:
  - `DOC_BUILDING_INSPECTION`
  - `DOC_DOCTOR_VISIT`
  - `DOC_PROJECT_UPDATE`
  - `DOC_SOCIAL_SERVICES_VISIT`
  - `DOC_TRAFFIC_INCIDENT`
- `VIEW_ALL_DOCUMENTS` unified view across all document parent tables
- `EXPLORE_DOCUMENTS` and `EXPLORE_CHUNKS` tables (and their indexes) for Explore Document, see [Explore Document](#explore-document)

No manual DDL or schema setup is required. A fresh `ragdb` database is assumed. Every step only creates what is missing, so the same startup is safe on an existing database (the log says `... already exists` for each object that is already there).

---

## API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Liveness and readiness check |
| `POST` | `/documents/ingest` | Upload generic file (multipart/form-data), optional `?classification=` |
| `POST` | `/documents/ingest/building-inspection` | Upload building inspection file + metadata JSON |
| `POST` | `/documents/ingest/doctor-visit` | Upload doctor visit report + metadata JSON |
| `POST` | `/documents/ingest/project-update` | Upload project update report + metadata JSON |
| `POST` | `/documents/ingest/social-services-visit` | Upload social services report + metadata JSON |
| `POST` | `/documents/ingest/traffic-incident` | Upload traffic incident report + metadata JSON |
| `GET` | `/documents` | List all ingested documents; supports `?category=`, `?filename=`, and `?include_embeddings=true\|false` |
| `GET` | `/documents/{document_id}/file` | Download the raw stored source document file |
| `DELETE` | `/documents/{document_id}` | Delete a document, its typed metadata, chunks, and source file |
| `GET` | `/documents/{document_id}/chunks` | List chunk summaries for a document |
| `GET` | `/documents/{document_id}/chunks/{chunk_id}` | Full chunk content and metadata |
| `POST` | `/search/semantic` | Semantic (vector) search; accepts optional `document_id`, `filters`, and `text` scope fields |
| `POST` | `/search/keyword` | Keyword (`LIKE`) search |
| `POST` | `/search/hybrid` | Hybrid semantic + keyword search |
| `POST` | `/explore/documents` | Upload and process an explore document (multipart `file`, `owner`), deduplicating by content hash |
| `GET` | `/explore/documents` | List recent explore documents for `?owner=&limit=` |
| `GET` | `/explore/documents/{id}` | Get metadata for an explore document (requires `?owner=`) |
| `GET` | `/explore/documents/{id}/file` | Download original source file for an explore document (requires `?owner=`) |
| `GET` | `/explore/documents/{id}/markdown` | Get markdown content for an explore document (requires `?owner=`) |
| `POST` | `/explore/documents/{id}/search` | Vector search over chunks of an explore document (`query`, `top_k`, `owner`) |
| `DELETE` | `/explore/documents/{id}` | Delete an explore document and its chunks (requires `?owner=`) |

---

## Explore Document

The `/explore/*` endpoints back the single-document workspace in the UI (`/tools/explore`). They use their own tables and do not touch `DOC_GENERIC`, `DOCUMENT_CHUNKS` or the generic ingest path.

**Tables** (created by `SchemaInit`):

| Table | Content |
|---|---|
| `EXPLORE_DOCUMENTS` | One row per document: `OWNER`, `CONTENT_HASH` (SHA-256), `FILENAME`, `MIME_TYPE`, `FILE_SIZE`, `PAGE_COUNT`, `ORIGINAL_FILE` (BLOB 100M), `MARKDOWN` (CLOB 50M), `LANGUAGE`, `CHUNK_COUNT`, `EMBEDDING_MODEL`, `EMBEDDING_DIM`, `CREATED_AT`, `LAST_OPENED_AT`. Unique index on `OWNER` + `CONTENT_HASH`. |
| `EXPLORE_CHUNKS` | One row per chunk: `DOCUMENT_ID`, `CHUNK_INDEX`, `CONTENT`, `HEADINGS` and `PAGES` (JSON arrays), `EMBEDDING VECTOR(<EMBEDDING_DIMENSION>, FLOAT32)`. Indexed on `DOCUMENT_ID`. There is no foreign key; the delete endpoint removes the chunks first. |

**Behaviour:**

- **Supported types:** PDF, Markdown (`.md`, `.markdown`) and plain text (`.txt`). Anything else returns `415`. A PDF is converted by docling-serve, which returns JSON and markdown in the same call (`DoclingClient.convertWithMarkdown`); `.md` and `.txt` skip Docling and are split by `TextChunker` (headings and paragraphs). The stored markdown is what the UI shows in the Content tab.
- **Owner scoping:** every endpoint needs the owner (form part or query parameter `owner`). A document that belongs to another owner returns `403`, an unknown id `404`. The UI never lets the browser choose the owner; the Next.js routes take it from the session.
- **Dedupe by content hash:** uploading a file whose SHA-256 the owner already has returns the existing document with `200` (and updates `LAST_OPENED_AT`) without calling Docling or the embedding service. A new document returns `201`.
- **Other upload errors:** `400` (missing owner or file, empty file), `422` (no text could be extracted), `502` (embedding service failed), `500` (database error).
- **Embedding model changes:** `needs_reembedding` is computed on read (stored model or dimension differs from the configuration). `POST /explore/documents/{id}/search` then re-chunks and re-embeds from the stored markdown first. Changing `EMBEDDING_DIMENSION` needs a schema reset, because the `EXPLORE_CHUNKS` vector column keeps the dimension it was created with.
- **Headings:** `headings` in a chunk is the heading path in effect where the chunk starts (last element is the nearest heading). Documents stored before this behaviour keep their old values until they are deleted and uploaded again.
- **`Content-Disposition`:** `GET /explore/documents/{id}/file` sends `inline` and `GET /documents/{id}/file` sends `attachment`. Both headers are ASCII only (an ASCII `filename` fallback plus a percent-encoded UTF-8 `filename*`, see `ContentDispositions`), so file names with characters outside Latin-1 work.
- **Backups:** `Db2TransferCli` export and import do not include the Explore tables (the `ORIGINAL_FILE` BLOB is not streamed). `resetSchema` drops and recreates them. Explore documents are user data that can be uploaded again.

---

## OpenAPI / Swagger UI

Interactive API explorer (Swagger UI):

```
http://localhost:9080/openapi/ui
```

Full OpenAPI spec (JSON/YAML):

```
http://localhost:9080/openapi
```

---

## Example curl Commands

```bash
# Health check
curl http://localhost:9080/health

# Ingest a generic file (no classification)
curl -X POST http://localhost:9080/documents/ingest \
  -F "file=@report.pdf"

# Ingest generic file with LLM classification
curl -X POST "http://localhost:9080/documents/ingest?classification=LLM" \
  -F "file=@report.pdf"

# Ingest Building Inspection with metadata
curl -X POST http://localhost:9080/documents/ingest/building-inspection \
  -F "file=@building_inspections_deepseek_en-0ea43446a595075bda4a7c9f40e08f78.md" \
  -F 'metadata={
    "document": "building_inspections_deepseek_en-0ea43446a595075bda4a7c9f40e08f78.md",
    "document_type": "building_inspection",
    "inspection_date": "2024-12-23",
    "country": "Finland",
    "municipality": "Kruunupyy",
    "address": "P.O. Box 45678, Kruunupyy, Lapland, FI-90234",
    "inspector_name": "Maria Rautianen",
    "building_type": "Industrial",
    "construction_year": 2021,
    "number_of_floors": 5,
    "primary_materials": "Steel and concrete with FRP",
    "title": "Industrial - Kruunupyy - 2024-12-23",
    "summary": "The industrial building in Kruunupyy, Finland, was inspected on December 23, 2024."
  }'

# Ingest Doctor Visit with metadata
curl -X POST http://localhost:9080/documents/ingest/doctor-visit \
  -F "file=@doctor_visits_deepseek_en-197a7bf050f757fc811961081d546ede.md" \
  -F 'metadata={
    "document": "doctor_visits_deepseek_en-197a7bf050f757fc811961081d546ede.md",
    "document_type": "doctor_visit",
    "visit_date": "2025-03-02",
    "location": "Pudasjärvi",
    "patient_age": 68,
    "patient_gender": "male",
    "severity_level": "Critical",
    "title": "Pudasjärvi - 2025-03-02",
    "summary": "68-year-old male presented with sharp chest pain."
  }'

# Ingest Project Update with metadata
curl -X POST http://localhost:9080/documents/ingest/project-update \
  -F "file=@project_updates_deepseek_en-59f6a7d2bdd7c78f52858947a765adb4.md" \
  -F 'metadata={
    "document": "project_updates_deepseek_en-59f6a7d2bdd7c78f52858947a765adb4.md",
    "document_type": "project_update",
    "project_title": "Quarterly Project Update Report: Green Hydrogen Plant Construction",
    "company_name": "RenewableGen Energy Solutions",
    "report_date": "2025-10-15",
    "reporting_period": "Q4 2025",
    "quarter": "Q4 2025",
    "project_manager": "Jane Doe",
    "percentage_complete": 80,
    "title": "Quarterly Project Update Report: Green Hydrogen Plant Construction - Q4 2025",
    "summary": "Green Hydrogen Plant Construction project is progressing as planned."
  }'

# Ingest Social Services Visit with metadata
curl -X POST http://localhost:9080/documents/ingest/social-services-visit \
  -F "file=@social_services_visit_granite_en-b15a088f356d6ea6d052b52ccb626632.md" \
  -F 'metadata={
    "document": "social_services_visit_granite_en-b15a088f356d6ea6d052b52ccb626632.md",
    "document_type": "social_services_visit",
    "visit_date": "2024-11-21",
    "location": "Hartola, Finland",
    "address": "Kauppakatu 23, Hartola, Finland",
    "visit_type": "Emergency Housing Verification",
    "client_name": "Aino Mäkelä",
    "case_severity": "Critical",
    "next_follow_up_date": "2024-12-01",
    "title": "Emergency Housing Verification - Hartola, Finland - 2024-11-21",
    "summary": "Emergency housing situation visited and assessed."
  }'

# Ingest Traffic Incident with metadata
curl -X POST http://localhost:9080/documents/ingest/traffic-incident \
  -F "file=@traffic_incidents_deepseek_en-ac9a0f48e5be0ebee27ac709b2131408.md" \
  -F 'metadata={
    "document": "traffic_incidents_deepseek_en-ac9a0f48e5be0ebee27ac709b2131408.md",
    "document_type": "traffic_incident",
    "incident_date": "2024-06-02",
    "incident_time": "18:35",
    "location": "Eckerö",
    "municipality": "Eckerö",
    "incident_number": "TR-2024-0602",
    "incident_type": "Traffic Collision",
    "reporting_officer": "Officer Smith",
    "number_of_vehicles": 3,
    "weather_conditions": "foggy conditions",
    "road_conditions": "wet patches",
    "title": "Traffic Collision - Eckerö - 2024-06-02",
    "summary": "A traffic collision occurred on June 2, 2024 involving three vehicles."
  }'

# List documents (all, by category, or by filename)
curl http://localhost:9080/documents
curl "http://localhost:9080/documents?category=building_inspection"
curl "http://localhost:9080/documents?filename=building_inspection_01.md"
curl "http://localhost:9080/documents?filename=building_inspection_01.md&include_embeddings=true"

# Download source document file
curl -O -J http://localhost:9080/documents/<document_id>/file

# Delete a document (all chunks and stored source file)
curl -X DELETE http://localhost:9080/documents/<document_id>

# List chunks for a document
curl http://localhost:9080/documents/<document_id>/chunks

# Get a specific chunk
curl http://localhost:9080/documents/<document_id>/chunks/<chunk_id>

# Semantic search (basic)
curl -X POST http://localhost:9080/search/semantic \
  -H "Content-Type: application/json" \
  -d '{"query":"your search query","top_k":5}'

# Semantic search scoped to a single document
curl -X POST http://localhost:9080/search/semantic \
  -H "Content-Type: application/json" \
  -d '{"query":"roof inspection findings","top_k":3,"category":"building_inspection","document_id":"<document_id>"}'

# Semantic search with metadata filters (case-insensitive "contains" matching)
# Only whitelisted keys per category are accepted; unknown keys return HTTP 400.
curl -X POST http://localhost:9080/search/semantic \
  -H "Content-Type: application/json" \
  -d '{
    "query": "structural issues",
    "top_k": 5,
    "category": "building_inspection",
    "filters": {"municipality": "Ranua", "building_type": "Residential"}
  }'

# Semantic search with free-text scope filter (title / summary / filename contains "crack")
curl -X POST http://localhost:9080/search/semantic \
  -H "Content-Type: application/json" \
  -d '{"query":"foundation problems","top_k":5,"category":"building_inspection","text":"crack"}'

# Note: semantic search `top_k` is clamped to 1-100 (default 5).


# Keyword search (AND mode)
curl -X POST http://localhost:9080/search/keyword \
  -H "Content-Type: application/json" \
  -d '{"query":"integration API","top_k":10,"mode":"and"}'

# Hybrid search
curl -X POST http://localhost:9080/search/hybrid \
  -H "Content-Type: application/json" \
  -d '{"query":"data pipeline","top_k":10,"mode":"and"}'
```

---

## Scoped Semantic Search — Filter Whitelist

The `POST /search/semantic` endpoint accepts an optional `filters` map of metadata key → value pairs.
Filters use **case-insensitive "contains"** matching (SQL `UPPER(col) LIKE '%VALUE%'`).

**Rules:**
- `category` is required when `filters` are provided; unknown keys return **HTTP 400**.
- `document_id` (single-document scope) can be combined freely with or without `filters`.
- `text` is a free-text **scope filter** (not the similarity query): case-insensitive "contains" over the typed table's `TITLE`, `SUMMARY` and `DOCUMENT_NAME` — the same fields the UI list search uses. It requires `category` (HTTP 400 otherwise) and combines with `filters`.
- Results include `title` and `typed_metadata` fields when `category` is set (enables citation rendering without extra calls).

### Whitelisted filter keys per category

| Category | Allowed filter keys |
|---|---|
| `building_inspection` | `inspection_date`, `country`, `municipality`, `address`, `inspector_name`, `building_type`, `construction_year`*, `number_of_floors`*, `primary_materials` |
| `doctor_visit` | `visit_date`, `location`, `patient_gender`, `severity_level`, `patient_age`* |
| `project_update` | `report_date`, `project_title`, `company_name`, `reporting_period`, `quarter`, `project_manager` |
| `social_services_visit` | `visit_date`, `location`, `address`, `visit_type`, `client_name`, `case_severity` |
| `traffic_incident` | `incident_date`, `location`, `municipality`, `incident_type`, `reporting_officer`, `weather_conditions`, `road_conditions` |

\* Numeric columns; value is cast to VARCHAR before LIKE matching.

**Contract for sub-tasks / UI:** The `filterFields` array in `ui/lib/documents/types.ts` must only reference keys from the whitelist above for the matching category. Adding a new UI filter field that is not in this list will return HTTP 400 at runtime.

---

## Differences from the Python Implementation

| Aspect | Python | Java / OpenLiberty |
|---|---|---|
| Document extraction | Embedded Docling library | HTTP call to docling-serve container |
| Chunking | `HybridChunker` (semantic boundaries) | Custom JSON walker (approximate token budget) |
| Vector search | Python-side cosine distance, full row fetch | `VECTOR_DISTANCE` in SQL via JDBC — no workaround needed |
| DB driver | `ibm_db` (CLI driver, version-limited) | `db2jcc4` JDBC driver (`jcc:12.1.5.0`) |
| Connection pooling | Single connection + `asyncio.Lock` | Liberty DataSource pool (min 1, max 10) |
| Config | Pydantic `BaseSettings` | MicroProfile Config (`@ConfigProperty`) |
| OpenAPI | FastAPI auto-generated | MicroProfile OpenAPI annotations |
| Port | `8000` | `9080` |

---

## Db2TransferCli — Vector Data Export / Import

[`Db2TransferCli`](src/main/java/lab/aidemo/ingestion/db/Db2TransferCli.java) is a standalone Java CLI utility for migrating the full Db2 dataset — including high-dimension vector embeddings and raw document files — between database instances. It is useful for backups, environment promotion (dev → staging → prod), and seeding a fresh database from a known-good snapshot.

### What it does

- **Export mode** — connects to Db2 and exports **every table** in the current schema. The table list is discovered from JDBC metadata, so tables added in future versions are exported without code changes:
  - **Regular tables** — written to `<TABLE>.jsonl` (one JSON object per row). `VECTOR` columns are written as JSON float arrays.
  - **Other `BLOB` columns** (for example `EXPLORE_DOCUMENTS.ORIGINAL_FILE`) — streamed to `<TABLE>.blobs/<COLUMN>/<key>`, where `<key>` is the value of the table's first non-BLOB column. They are left out of the JSONL row.
  - **`DOCUMENT_FILES`** — BLOB content is too large and non-textual for JSONL. Instead, the scalar metadata (`DOCUMENT_ID`, `FILENAME`, `MIME_TYPE`, `FILE_SIZE`, `CREATED_AT`) is written to `DOCUMENT_FILES.jsonl`, and each file's binary content is streamed to `DOCUMENT_FILES/<document_id>` on disk.
- **Import mode** — reads the export directory and loads every `<TABLE>.jsonl` file into the table of the same name (existing rows of those tables are deleted first):
  - JSONL tables use batched `INSERT` (up to 100 rows or about 16 MB per batch, one transaction per batch). Vectors are sent as `[f1,f2,...]` strings.
  - `*.blobs/` files are streamed back via `setBinaryStream`. Rows without a file get `NULL`.
  - `DOCUMENT_FILES` rows are inserted one at a time, streaming each binary file back via `setBinaryStream`. Commits every 10 rows to bound memory.
  - The target tables must already exist. Start the ingestion service once against the empty database (or run `db2-reset`) before importing. A `.jsonl` file whose table does not exist in the target is skipped with a notice.

### Tables handled

All tables in the schema. At the time of writing:

| Table | Method | Description |
|---|---|---|
| `KNOWLEDGE_BASES` | JSONL | Knowledge base definitions |
| `DOC_GENERIC` | JSONL | Generic uploaded documents (metadata only) |
| `DOC_BUILDING_INSPECTION` | JSONL | Building inspection typed metadata + embedding |
| `DOC_DOCTOR_VISIT` | JSONL | Doctor visit typed metadata + embedding |
| `DOC_PROJECT_UPDATE` | JSONL | Project update typed metadata + embedding |
| `DOC_SOCIAL_SERVICES_VISIT` | JSONL | Social services visit typed metadata + embedding |
| `DOC_TRAFFIC_INCIDENT` | JSONL | Traffic incident typed metadata + embedding |
| `DOC_CUSTOM` | JSONL | Custom knowledge base documents metadata + embedding |
| `DOCUMENT_CHUNKS` | JSONL | Chunk text + 4096-dimension `EMBEDDING` vectors |
| `EXPLORE_DOCUMENTS` | JSONL + `.blobs` | Explore documents: markdown text and original file (`ORIGINAL_FILE`) |
| `EXPLORE_CHUNKS` | JSONL | Explore chunks + `EMBEDDING` vectors |
| `EXPLORE_TRANSCRIPTS` | JSONL + `.blobs` | Transcripts: text, SRT, VTT, JSON and original media (`ORIGINAL_FILE`) |
| `EXPLORE_TRANSCRIPT_TRANSLATIONS` | JSONL | Transcript translations |
| `DOCUMENT_FILES` | JSONL + binary files | Raw source file BLOB (`CONTENT BLOB(100M)`) |

### Export directory layout

```
<dir>/
  <TABLE>.jsonl                 ← one file per table (all tables except DOCUMENT_FILES)
  EXPLORE_DOCUMENTS.blobs/
    ORIGINAL_FILE/<document_id> ← BLOB columns of other tables, one file per row
  EXPLORE_TRANSCRIPTS.blobs/
    ORIGINAL_FILE/<transcript_id>
  DOCUMENT_FILES.jsonl          ← scalar metadata only (no CONTENT)
  DOCUMENT_FILES/
    <document_id>               ← raw binary file (original bytes, no encoding)
    <document_id>
    ...
```

### How it works

1. **Connection** — uses the Db2 JCC JDBC driver (`com.ibm.db2.jcc.DB2Driver`). Connection details come from CLI flags or environment variables, with sensible defaults.
2. **Table discovery (export)** — `DatabaseMetaData.getTables()` lists all tables of the connection's current schema. Column types are read from metadata to decide how each column is exported.
3. **Vector export** — `VECTOR` columns are selected with `VECTOR_TO_CHAR()` and parsed into a JSON float array that survives round-trips through any text tooling.
4. **BLOB export** — `Blob.getBinaryStream()` is streamed directly to disk; `Blob.free()` is called immediately after to release the Db2 LOB locator. No Base64, no memory spike.
5. **Batched inserts (import)** — rows are buffered and committed atomically. On failure the transaction is rolled back and the exception propagates. Timestamp strings are converted based on the target column type.
6. **BLOB import** — each binary file is streamed back via `PreparedStatement.setBinaryStream()`; `DOCUMENT_FILES` is committed every 10 rows to bound memory.
7. **Errors fail the export** — a table that cannot be read stops the export with a non-zero exit code instead of being skipped silently.
8. **String truncation** — string columns are silently truncated to their schema limits before insertion to avoid constraint errors.

### Running the CLI

The image ships two ready-to-use scripts on `PATH`: [`db2-export.sh`](src/main/scripts/db2-export.sh) and [`db2-import.sh`](src/main/scripts/db2-import.sh). They read connection details from the standard `DB2_*` environment variables and default to `/backup` as the data directory.

**Export (Docker/Podman):**

```bash
podman run --rm --network=host \
  -v $(pwd)/backup:/backup \
  -e DB2_PASSWORD=secret \
  ingestion-openliberty:latest \
  db2-export.sh
```

**Import (Docker/Podman):**

```bash
podman run --rm --network=host \
  -v $(pwd)/backup:/backup \
  -e DB2_PASSWORD=secret \
  ingestion-openliberty:latest \
  db2-import.sh
```

All `DB2_*` variables can be overridden at `docker/podman run` time. The full set:

| Variable | Default | Description |
|---|---|---|
| `DB2_HOST` | `localhost` | Db2 server hostname |
| `DB2_PORT` | `50000` | Db2 server port |
| `DB2_DATABASE` | `ragdb` | Db2 database name |
| `DB2_USER` | `db2inst1` | Db2 username |
| `DB2_PASSWORD` | `changeme` | Db2 password |
| `DB2_EXPORT_DIR` | `/backup` | Directory to write (export) or read (import) |

**Local development — after `mvn package` (Linux / macOS):**

```bash
# One-time extraction into target/db2cli-extract/
cd ingestion-openliberty
mkdir -p target/db2cli-extract
cd target/db2cli-extract && jar xf ../ingestion-openliberty.war WEB-INF/classes WEB-INF/lib && cd ../..

# Run directly
java -cp "target/db2cli-extract/WEB-INF/classes:target/db2cli-extract/WEB-INF/lib/*" \
  lab.aidemo.ingestion.db.Db2TransferCli --help
```

**Local development — after `mvn package` (Windows PowerShell):**

```powershell
# One-time extraction
New-Item -ItemType Directory -Force target\db2cli-extract | Out-Null
Push-Location target\db2cli-extract
jar xf "..\ingestion-openliberty.war" "WEB-INF/classes" "WEB-INF/lib"
Pop-Location

# Run directly
java -cp "target\db2cli-extract\WEB-INF\classes;target\db2cli-extract\WEB-INF\lib\*" `
  lab.aidemo.ingestion.db.Db2TransferCli --help
```

### CLI Options (advanced / direct invocation)

| Flag | Short | Default | Description |
|---|---|---|---|
| `--mode` | `-m` | `export` | `export` — dump tables to files; `import` — load files into tables |
| `--url` | `-u` | built from env vars | Full Db2 JDBC URL, e.g. `jdbc:db2://host:50000/ragdb` |
| `--user` | | `$DB2_USER` / `db2inst1` | Db2 username |
| `--password` | `-p` | `$DB2_PASSWORD` / `passw0rd` | Db2 password |
| `--dir` | `-d` | `db2_export_data` | Root directory to write (export) or read (import) |
| `--help` | `-h` | | Print usage and exit |

### Example: full backup and restore

```bash
# 1. Export from source database
podman run --rm --network=host \
  -v $(pwd)/backup:/backup \
  -e DB2_HOST=source-host \
  -e DB2_PASSWORD=secret \
  ingestion-openliberty:latest \
  db2-export.sh

# 2. Inspect the export
wc -l backup/*.jsonl
ls -lh backup/DOCUMENT_FILES/
head -1 backup/DOCUMENT_CHUNKS.jsonl | python3 -m json.tool

# 3. Import into a fresh target database
podman run --rm --network=host \
  -v $(pwd)/backup:/backup \
  -e DB2_HOST=target-host \
  -e DB2_PASSWORD=secret \
  ingestion-openliberty:latest \
  db2-import.sh
```

> **Note:** run schema initialisation first (start the ingestion service against the empty database once) before importing, so that all target tables exist.
