# ingestion-openliberty — Plan

## Top-Level Overview

Implement an **exact API-compatible replacement** for the Python ingestion service
using **Java 21 + Maven + OpenLiberty** and **docling-serve** for document extraction.

Key motivations over the Python implementation:
- JDBC (db2jcc4) supports `VECTOR_DISTANCE` in plain `PreparedStatement` — no stored-procedure workarounds needed for search
- OpenLiberty provides connection pooling, CDI, JAX-RS, MicroProfile OpenAPI, and MicroProfile Config out of the box
- Maven manages the Db2 JDBC driver JAR — no separate driver installation required

**API contract:** identical to the Python service — same paths, same request/response shapes, same HTTP status codes.

**Out of scope:** no changes to the Db2 schema design (same `DOCUMENTS` table); the `INSERT_CHUNK` stored procedure is reused as-is since VECTOR() as a constructor cast in an INSERT VALUES clause works fine through JDBC too.

---

## Architecture

```
[Client]
    │
    ▼
[OpenLiberty JAX-RS — port 9080]
    ├── POST /documents/ingest
    │       │
    │       ├── POST docling-serve /v1/convert/file   (extraction)
    │       ├── POST ollama /api/embed                (embedding)
    │       ├── POST ollama /api/generate             (LLM classify, optional)
    │       └── JDBC → callproc INSERT_CHUNK          (storage)
    │
    ├── GET/DELETE /documents/*                       (JDBC queries)
    ├── GET /documents/{id}/chunks/*                  (JDBC queries)
    ├── POST /search/semantic                         (JDBC VECTOR_DISTANCE)
    ├── POST /search/keyword                          (JDBC LIKE)
    ├── POST /search/hybrid                           (Java merge)
    └── GET /health                                   (JDBC ping + HTTP probes)
```

---

## Directory Layout

```
ingestion-openliberty/
├── Dockerfile
├── pom.xml
├── src/
│   └── main/
│       ├── java/lab/aidemo/ingestion/
│       │   ├── config/         AppConfig.java
│       │   ├── db/             Db2Store.java, SchemaInit.java
│       │   ├── docling/        DoclingClient.java, DoclingChunker.java
│       │   ├── embedding/      OllamaEmbeddingClient.java
│       │   ├── llm/            OllamaLlmClient.java
│       │   ├── classifier/     Classifier.java
│       │   ├── model/          (record classes per API model)
│       │   └── resource/       DocumentsResource.java, SearchResource.java, HealthResource.java
│       ├── liberty/config/
│       │   └── server.xml
│       └── webapp/WEB-INF/
│           └── web.xml
└── README.md
```

---

## Environment Variables

All configuration via environment variables, read through MicroProfile Config.

| Variable | Default | Purpose |
|---|---|---|
| `DB2_HOST` | `localhost` | Db2 hostname |
| `DB2_PORT` | `50000` | Db2 port |
| `DB2_USER` | `db2inst1` | Db2 username |
| `DB2_PASSWORD` | *(required)* | Db2 password |
| `DB2_DATABASE` | `ragdb` | Db2 database name |
| `DOCLING_URL` | `http://localhost:5001` | docling-serve base URL |
| `OLLAMA_URL` | `http://localhost:8080` | Ollama base URL |
| `OLLAMA_AUTH` | `admin:password` | Basic auth `user:password` |
| `OLLAMA_EMBEDDING_MODEL` | `qwen3-embedding:8b` | Embedding model name |
| `OLLAMA_CHAT_MODEL` | `qwen2.5:3b` | LLM model name |
| `EMBEDDING_DIMENSION` | `4096` | Vector dimension |
| `CLASSIFICATION_CATEGORIES` | `technical,legal,financial,general,other` | Known categories (comma-separated) |
| `CHUNK_MAX_TOKENS` | `512` | Target tokens per chunk |

---

## Sub-Tasks

---

### Sub-Task 1 — Maven project skeleton, OpenLiberty config, Dockerfile

**Intent**
Establish the compilable project structure: `pom.xml` with all dependencies, `server.xml` for OpenLiberty, and a multi-stage `Dockerfile`. No application logic yet — just the scaffold that builds and starts cleanly.

**Expected Outcomes**
- `mvn package` produces `target/ingestion-openliberty.war`
- `docker build` produces a working image
- `GET /health` returns `{"status":"degraded"}` (DB not configured yet) — proves Liberty starts, JAX-RS registers, JSON-B serialises

**Todo List**
1. Create `pom.xml`:
   - `packaging: war`, Java 21, `maven-war-plugin`
   - Dependencies: `jakarta.jakartaee-api:10.0.0` (provided), `microprofile:6.1` (provided), `db2jcc4` from IBM Maven repo or local, `com.fasterxml.jackson.core:jackson-databind` for JSON parsing of Docling/Ollama responses
   - OpenLiberty Maven plugin (`liberty-maven-plugin`) for local dev
2. Create `src/main/liberty/config/server.xml`:
   - Features: `jakartaee-10.0`, `microprofile-6.1`, `jdbc-4.3`
   - DataSource pointing to Db2 via JDBC4 with connection pool (min 1, max 10)
   - HTTP endpoint on port 9080
   - MicroProfile OpenAPI enabled
3. Create `src/main/webapp/WEB-INF/web.xml` (minimal, activates JAX-RS)
4. Create `AppConfig.java` — CDI `@ApplicationScoped` bean; reads all env vars via `@ConfigProperty` (MicroProfile Config); exposes typed getters; parses `OLLAMA_AUTH` into user/password; parses `CLASSIFICATION_CATEGORIES` into `List<String>`
5. Create `HealthResource.java` — `GET /health`, returns `HealthResponse` record; for now returns `{"status":"degraded",...}`
6. Create `Dockerfile`:
   - Stage 1: `maven:3.9-eclipse-temurin-21` — copies `pom.xml` + `src/`, runs `mvn package -DskipTests`
   - Stage 2: `icr.io/appcafe/open-liberty:kernel-slim-java21-openj9-ubi` — copies `.war`, copies `server.xml`, sets env var defaults via `ENV`
7. Verify `mvn package` compiles cleanly

**Relevant Context**
- OpenLiberty UBI image: `icr.io/appcafe/open-liberty:kernel-slim-java21-openj9-ubi`
- Db2 JDBC driver Maven coordinates: `com.ibm.db2:jcc:12.1.5.0` from Maven Central
- MicroProfile Config reads env vars automatically — no properties file needed for containers
- `server.xml` DataSource uses `${DB2_HOST}` etc. — these expand from env vars at Liberty startup

**Status:** `[ ] pending`

---

### Sub-Task 2 — Database layer: schema init + CRUD

**Intent**
Implement `SchemaInit.java` (creates table, index, stored procedure on startup) and `Db2Store.java` (all JDBC operations). No vector search yet — that is Sub-Task 5.

**Expected Outcomes**
- On startup, `DOCUMENTS` table, index, and `INSERT_CHUNK` procedure are created if absent (idempotent)
- `POST /documents/ingest` stores chunks (once extraction/embedding are wired in Sub-Task 3/4)
- `DELETE /documents/{id}` deletes all chunks, returns count
- `GET /documents` returns one summary per document (GROUP BY DOCUMENT_ID + JSON_VALUE)
- `GET /documents/{id}/chunks` returns chunk summaries sorted by CREATED_AT
- `GET /documents/{id}/chunks/{chunk_id}` returns full chunk detail
- `GET /health` returns `db: "ok"` when DB is reachable

**Todo List**
1. Create `SchemaInit.java` — `@ApplicationScoped` `@Startup` CDI bean:
   - Inject `DataSource` via `@Resource`
   - On `@PostConstruct`: check `SYSCAT.TABLES` for `DOCUMENTS` → `CREATE TABLE` if absent
   - Check `SYSCAT.INDEXES` for `DOCUMENTS_DOCUMENT_ID_IDX` → `CREATE INDEX` if absent
   - Check `SYSCAT.PROCEDURES` for `INSERT_CHUNK` → `CREATE OR REPLACE PROCEDURE INSERT_CHUNK(...)` if absent
   - All DDL identical to Python implementation
   - Log each step
2. Create `Db2Store.java` — `@ApplicationScoped`:
   - Inject `DataSource`
   - `insertChunks(List<ChunkRecord>)`: calls `INSERT_CHUNK` stored procedure via `CallableStatement` per chunk; uses `setString(4, embeddingJson)` for CLOB — JDBC accepts string → CLOB coercion automatically
   - `deleteDocument(String documentId) → int`: `DELETE FROM DOCUMENTS WHERE DOCUMENT_ID = ?`; returns `rowCount`
   - `listDocuments() → List<DocumentSummary>`: GROUP BY query with `JSON_VALUE` (same SQL as Python)
   - `listChunks(String documentId) → List<ChunkSummary>`: SELECT ID, CONTENT, METADATA, CREATED_AT WHERE DOCUMENT_ID = ?
   - `getChunk(String documentId, String chunkId) → Optional<ChunkDetail>`: SELECT by both IDs
   - `ping() → boolean`: `VALUES 1` query; returns true/false
3. Create model records: `ChunkRecord`, `DocumentSummary`, `ChunkSummary`, `ChunkDetail` (internal DB models, not HTTP response models)
4. Wire `DocumentsResource.java` endpoints: `DELETE`, `GET /documents`, `GET /documents/{id}/chunks`, `GET /documents/{id}/chunks/{chunkId}`
5. Wire `HealthResource.java` to call `Db2Store.ping()`

**Relevant Context**
- JDBC `CallableStatement`: `conn.prepareCall("{call INSERT_CHUNK(?,?,?,?,?)}")`; set parameters as strings; Db2 JDBC accepts `String` for CLOB parameters automatically
- `JSON_VALUE` SQL syntax identical to Python: `JSON_VALUE(METADATA, '$.filename' RETURNING VARCHAR(512))`
- `CREATED_AT` is a `java.sql.Timestamp`; format as ISO-8601 via `timestamp.toInstant().toString()`
- For `listChunks`, parse `METADATA` JSON with Jackson to extract `chunk_index`, `pages`, `headings`; truncate `CONTENT` to 200 chars for preview

**Status:** `[ ] pending`

---

### Sub-Task 3 — Docling client + chunker

**Intent**
Implement `DoclingClient.java` (HTTP call to docling-serve) and `DoclingChunker.java` (walks the `DoclingDocument` JSON and produces a list of text chunks with metadata).

**Expected Outcomes**
- Given a `byte[]` and filename, `DoclingClient` POSTs to `{DOCLING_URL}/v1/convert/file` and returns the parsed `DoclingDocument`
- `DoclingChunker` takes a `DoclingDocument` and produces `List<DocChunk>` (text, chunk_index, headings, pages) respecting `CHUNK_MAX_TOKENS`
- Unit-testable without a live docling-serve

**Todo List**
1. Create `DoclingClient.java` — `@ApplicationScoped`:
   - Inject `AppConfig`
   - Use `java.net.http.HttpClient` (JDK 11+, no extra dependency)
   - Build a multipart/form-data request body manually (JDK 11 `HttpClient` supports this via `BodyPublishers.ofByteArray` with a constructed boundary); send to `{DOCLING_URL}/v1/convert/file`
   - Form fields: `files=@<filename>`, `to_formats=json`
   - Response: parse JSON with Jackson; return the `json_content` subtree as `JsonNode`
   - On non-200: throw `DoclingException`
2. Create data classes for the Docling JSON structure:
   - `DoclingDocument` (top-level wrapper)
   - `DoclingText` (id, text, label, prov, formatting, parent)
   - `DoclingGroup` (id, children refs)
   - `DoclingProv` (page_no, bbox)
   - Use Jackson `@JsonProperty` for `$ref`, `self_ref`
3. Create `DoclingChunker.java` — pure Java, no dependencies:
   - Resolve `body.children[]` walking the `texts[]` / `groups[]` arrays via `$ref` pointers
   - Accumulate `text` fields into a buffer; skip empty strings
   - Token budget: estimate `text.split("\\s+").length` for token count (matches Python's approximate approach)
   - When buffer exceeds `CHUNK_MAX_TOKENS`: flush as a chunk, record headings and pages
   - Heading detection: a text item is a heading if `label == "section_header"` OR `formatting.bold == true` (matches the observed DOCX output)
   - Page extraction: collect `prov[*].page_no` from all items in the chunk
   - Produce `DocChunk(text, chunkIndex, List<String> headings, List<Integer> pages)`

**Relevant Context**
- From the docling-serve JSON sample: `texts[].prov` is an empty array for DOCX; populated for PDF — handle both
- Bold text items (`formatting.bold=true`) act as visual headings in DOCX — collect the last seen bold text item before a chunk boundary as the heading
- JDK `HttpClient` multipart: construct boundary string, build body bytes manually using `String.format("--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\n...")`
- Jackson `JsonNode` is sufficient for navigating the Docling JSON without full POJO mapping of the entire schema

**Status:** `[ ] pending`

---

### Sub-Task 4 — Embedding, LLM, Classifier, and ingest endpoint

**Intent**
Implement Ollama HTTP clients, the classifier, and wire the full `POST /documents/ingest` pipeline.

**Expected Outcomes**
- `OllamaEmbeddingClient.embed(List<String> texts)` returns `List<List<Double>>`
- `OllamaLlmClient.generate(String prompt)` returns `String`
- `Classifier.classify(String textSample, String supplied)` returns a category string
- `POST /documents/ingest` accepts a multipart file upload, runs the full pipeline, returns `IngestResponse` with 201

**Todo List**
1. Create `OllamaEmbeddingClient.java` — `@ApplicationScoped`:
   - POST `{OLLAMA_URL}/api/embed` with `{"model":"...", "input": [...], "stream": false}`
   - Basic auth header from `OLLAMA_AUTH`
   - Parse response `embeddings[][]` as `List<List<Double>>`
   - Timeout: 120 seconds
2. Create `OllamaLlmClient.java` — `@ApplicationScoped`:
   - POST `{OLLAMA_URL}/api/generate` with `{"model":"...", "prompt":"...", "stream":false}`
   - Parse response `response` string
3. Create `Classifier.java` — `@ApplicationScoped`:
   - Inject `AppConfig`, `OllamaLlmClient`
   - `classify(String textSample, String supplied)`:
     - `null` → `"none"`
     - `"llm"` (case-insensitive) → call LLM with prompt, normalise response; fallback `"general"` on error
     - other → normalise against known categories; return as-is if unknown
4. Create `DocumentsResource.java` — `POST /documents/ingest`:
   - Accept `@FormParam("file") EntityPart file` (Jakarta EE 10 multipart)
   - Query param `@QueryParam("classification") String classification`
   - Call `DoclingClient.convert(bytes, filename)` → `DoclingChunker.chunk(doc)` → get chunk list
   - If empty: return 422
   - Take first chunk text sample (≤1000 chars) → `Classifier.classify(sample, classification)` → category
   - Batch embed all chunk texts via `OllamaEmbeddingClient`
   - Generate `document_id = UUID.randomUUID()`
   - Build metadata JSON per chunk: `{filename, category, chunk_index, pages, headings}`
   - Build embedding JSON string: `[f1,f2,...,f4096]`
   - Call `Db2Store.insertChunks(...)` (stored procedure)
   - Return `IngestResponse` with 201

**Relevant Context**
- Jakarta EE 10 multipart: `@POST @Consumes(MediaType.MULTIPART_FORM_DATA)` with `EntityPart` injection or `@FormParam`
- Embedding JSON string: `"[" + doubles.stream().map(Object::toString).collect(joining(",")) + "]"` — same format as Python
- Metadata JSON: use Jackson `ObjectMapper.writeValueAsString(Map.of(...))`
- On embedding error: return HTTP 502 with error message

**Status:** `[ ] pending`

---

### Sub-Task 5 — Search endpoints (semantic, keyword, hybrid)

**Intent**
Implement the three search endpoints. Semantic search uses JDBC `PreparedStatement` with `VECTOR_DISTANCE` directly — the primary motivation for this Java rewrite.

**Expected Outcomes**
- `POST /search/semantic` embeds the query, runs `VECTOR_DISTANCE` via JDBC, returns top-k chunks sorted by score
- `POST /search/keyword` runs `CONTENT LIKE ?` with AND/OR logic, returns matching chunks (score=null)
- `POST /search/hybrid` merges both result sets per AND/OR mode

**Todo List**
1. Add `semanticSearch(List<Double> embedding, int topK, String category)` to `Db2Store.java`:
   - Build embedding JSON string
   - SQL: `SELECT ID, DOCUMENT_ID, CONTENT, METADATA, VECTOR_DISTANCE(EMBEDDING, ?, COSINE) AS SCORE FROM DOCUMENTS [WHERE JSON_VALUE(...) = ?] ORDER BY SCORE ASC FETCH FIRST ? ROWS ONLY`
   - Bind embedding via `ps.setString(1, embeddingJson)` — JDBC coerces String to CLOB for VECTOR() argument, driver accepts the token `VECTOR_DISTANCE` (unlike ibm_db CLI driver)
   - If binding fails with SQL0104N (JDBC driver version issue — unlikely with `jcc:12.1.5.0`): fall back to Java-side cosine using `SELECT ID, DOCUMENT_ID, CONTENT, METADATA, EMBEDDING FROM DOCUMENTS` and compute distance from the `byte[]` VECTOR column
2. Add `keywordSearch(List<String> terms, int topK, String category, String mode)` to `Db2Store.java`:
   - Dynamic WHERE clause: `(CONTENT LIKE ? AND/OR CONTENT LIKE ? ...)`
   - Bind each term as `%term%`
   - Optional `AND JSON_VALUE(METADATA, '$.category'...) = ?`
   - `FETCH FIRST ? ROWS ONLY`
3. Create `SearchResource.java` — `@Path("/search")`:
   - `POST /semantic`: embed query → `semanticSearch` → return `List<SearchResultItem>`
   - `POST /keyword`: split query → 400 if empty → `keywordSearch` → return `List<SearchResultItem>`
   - `POST /hybrid`: run both with `subTopK = topK * 3`; merge in Java (AND = intersection by chunk_id; OR = union, semantic first with score, keyword-only with score=null); trim to topK
4. Create request/response model records: `SemanticSearchRequest`, `KeywordSearchRequest`, `HybridSearchRequest`, `SearchResultItem`

**Relevant Context**
- Db2 JDBC `VECTOR_DISTANCE` syntax: `VECTOR_DISTANCE(col, ?, COSINE)` — the metric name (`COSINE`) is a keyword, not a bind parameter
- VECTOR column comes back as `byte[]` from JDBC: `N * 4 bytes`, IEEE-754 float32 little-endian — use `ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)` to read floats
- Java cosine distance fallback (if needed): same formula as Python — `1.0 - dotProduct / (normQ * normS)`
- Hybrid merge logic is pure Java, no DB calls beyond the two sub-searches

**Status:** `[ ] pending`

---

### Sub-Task 6 — README and documentation

**Intent**
Write `README.md` for the `ingestion-openliberty` project covering prerequisites, build, run, and API usage. Must document OpenLiberty-specific aspects.

**Expected Outcomes**
- A developer can follow the README to build the Docker image and start the service with correct env vars
- OpenAPI docs location noted (`/openapi/ui`)
- Environment variable table complete
- Example curl commands for all major endpoints

**Todo List**
1. Write `ingestion-openliberty/README.md` with sections:
   - Prerequisites (Docker/Podman, running Db2 Community Edition, running docling-serve, running Ollama)
   - Environment variables table
   - Build (`docker build`)
   - Run (`docker run` with all required env vars)
   - Starting Db2 (see the "Starting Db2" section of `ingestion-openliberty/README.md`)
   - Starting docling-serve (`docker run quay.io/ds4sd/docling-serve`)
   - API endpoints table
   - OpenAPI UI: `http://localhost:9080/openapi/ui`
   - Example curl commands: ingest, list, search

**Status:** `[ ] pending`

---

## Implementation Order

```
Sub-Task 1 (scaffold)     → must be first
Sub-Task 2 (DB layer)     → depends on 1
Sub-Task 3 (Docling)      → depends on 1, parallel with 2
Sub-Task 4 (ingest pipe)  → depends on 2 and 3
Sub-Task 5 (search)       → depends on 2
Sub-Task 6 (docs)         → last
```

---

## Key Differences from Python Implementation

| Aspect | Python | Java/OpenLiberty |
|---|---|---|
| Document extraction | Embedded Docling library | HTTP call to docling-serve container |
| Chunking | `HybridChunker` (semantic boundaries) | Custom JSON walker (approximate token count) |
| Vector search | Python-side cosine, full row fetch | `VECTOR_DISTANCE` in SQL via JDBC |
| DB driver | `ibm_db` (CLI, version-limited) | `db2jcc4` (JDBC, full Db2 11.5.9+ grammar) |
| Connection pooling | Single connection + asyncio.Lock | Liberty DataSource pool (configurable min/max) |
| Config | Pydantic BaseSettings | MicroProfile Config (`@ConfigProperty`) |
| OpenAPI | FastAPI auto-generated | MicroProfile OpenAPI annotations |
| Port | 8000 | 9080 |
