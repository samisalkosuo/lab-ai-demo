# Document Ingestion App — Plan

## Top-Level Overview

Build a Python/FastAPI document ingestion microservice that accepts arbitrary file uploads via REST API, uses **Docling** for text extraction and chunking, optionally classifies the document (via caller-supplied label or an abstracted LLM classifier), generates vector embeddings via an abstracted embedding provider (starting with Ollama), and stores chunks + metadata in a pgvector (PostgreSQL) database.

On startup the app initialises the database from scratch — creates the `vector` extension, creates the `documents` table and indexes — requiring only the Postgres connection details from environment variables. No Docker Compose is used; pgvector and Ollama containers are started and managed externally.

The embedding provider and LLM classifier provider are each hidden behind a stable abstract interface so the underlying model (Ollama today, watsonx.ai tomorrow) can be swapped by config alone.

**Out of scope (for now):** query/retrieval API, authentication, multi-tenancy.

---

## Architecture

```
POST /documents/ingest  (+ optional ?classification=<label>)
        |
        v
[Docling]              <- text extraction + chunking (PDF, DOCX, HTML, TXT, images, …)
        |
        v
[ClassificationRouter]
  ├─ no param?
  │    └─ category = "none"
  ├─ param == "LLM" (case-insensitive)?
  │    └─ [LLMClassifierProvider]   <- abstract interface
  │         └─ OllamaLLMProvider  <- /api/generate, qwen2.5:3b
  └─ otherwise?
       └─ normalise to canonical category if it matches known list, else use as-is
        |
        v
[EmbeddingProvider]    <- abstract interface
        └─ OllamaEmbeddingProvider  <- /api/embed, qwen3-embedding:8b
        |
        v
[VectorStore]          <- pgvector, single `documents` table, JSONB metadata
```

---

## Database Initialisation

The app owns full DB setup. On startup it runs (idempotently):

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS documents (
    id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id   UUID        NOT NULL,
    content       TEXT        NOT NULL,
    embedding     vector(N)   NOT NULL,
    metadata      JSONB       NOT NULL DEFAULT '{}',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_embedding_idx
    ON documents USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS documents_metadata_idx
    ON documents USING gin (metadata);
CREATE INDEX IF NOT EXISTS documents_document_id_idx
    ON documents (document_id);
```

`N` (embedding dimension) is read from config and must match the embedding model output.

---

## Database Schema

| column       | type        | notes                                                        |
|--------------|-------------|--------------------------------------------------------------|
| id           | uuid        | chunk primary key, auto-generated                            |
| document_id  | uuid        | groups all chunks from the same uploaded file                |
| content      | text        | chunk text                                                   |
| embedding    | vector(N)   | dimension from config, matches embedding model               |
| metadata     | jsonb       | category, filename, filetype, chunk_index, source_page, …   |
| created_at   | timestamptz | server default now()                                         |

---

## REST API Endpoints

| Method | Path                       | Description                                                  |
|--------|----------------------------|--------------------------------------------------------------|
| POST | `/documents/ingest` | Upload file; optional `classification` query parameter; returns document_id, category, chunk_count |
| DELETE | `/documents/{document_id}` | Remove all chunks for a document; returns deleted count      |
| GET    | `/documents`               | List ingested documents (document_id + metadata summary)     |
| GET    | `/health`                  | Liveness check — also validates DB + provider connectivity   |

FastAPI generates `/docs` (Swagger UI) and `/redoc` automatically.

---

## Configuration (Environment Variables)

```
# Postgres — only these are required; app creates everything else
POSTGRES_HOST=localhost
POSTGRES_PORT=5432
POSTGRES_USER=postgres
POSTGRES_PASSWORD=passw0rd
POSTGRES_DB=ragdb          # created by app if it does not exist

# Embedding provider
EMBEDDING_PROVIDER=ollama
EMBEDDING_DIMENSION=4096   # must match model output
OLLAMA_URL=http://localhost:8080
OLLAMA_AUTH=admin:your-secure-password
OLLAMA_EMBEDDING_MODEL=qwen3-embedding:8b

# LLM classifier provider
LLM_PROVIDER=ollama
OLLAMA_CHAT_MODEL=qwen2.5:3b

# Classification
CLASSIFICATION_CATEGORIES=technical,legal,financial,general,other

# Chunking (Docling)
CHUNK_MAX_TOKENS=512
```

All settings are defined in a `pydantic-settings` `Settings` class and validated at startup.

---

## Provider Abstraction Pattern

Both providers follow the same pattern:

```
ingestion/
  embeddings/
    base.py          <- abstract class EmbeddingProvider
                          async def embed(texts: list[str]) -> list[list[float]]
    ollama.py        <- OllamaEmbeddingProvider
    __init__.py      <- get_embedding_provider() factory

  llm/
    base.py          <- abstract class LLMProvider
                          async def generate(prompt: str) -> str
    ollama.py        <- OllamaLLMProvider
    __init__.py      <- get_llm_provider() factory
```

Adding watsonx.ai support = one new file per provider + one new `elif` in the factory.

---

## Sub-Tasks

---

### Sub-Task 1 — Project Scaffold

**Status:** [x] done

**Intent**
Set up the Python project structure, dependency management, and FastAPI application skeleton with health endpoint. This establishes conventions all other sub-tasks build on.

**Expected Outcomes**
- `ingestion/` directory with a runnable FastAPI app
- `GET /health` returns `{"status": "ok"}`
- `/docs` OpenAPI UI is accessible
- `pyproject.toml` lists all dependencies
- `.env.example` documents every environment variable

**Todo List**
1. Create `ingestion/` project directory
2. Create `pyproject.toml` with dependencies: `fastapi`, `uvicorn[standard]`, `python-dotenv`, `pydantic-settings`, `psycopg[binary,pool]`, `pgvector`, `httpx`, `python-multipart`, `docling`
3. Create `ingestion/config.py` — `pydantic-settings` `Settings` class reading all env vars above
4. Create `ingestion/main.py` — FastAPI app instance, lifespan handler placeholder, mount routers
5. Create `ingestion/routers/health.py` — `GET /health`
6. Create `ingestion/routers/documents.py` — stub router registered on app
7. Create `ingestion/.env.example` with all env vars documented
8. Add `ingestion/README.md` with local run instructions

**Relevant Context**
- All env vars listed in the Configuration section above
- Lifespan will later call `init_db()` and initialise provider singletons

---

### Sub-Task 2 — Database Layer

**Status:** [x] done

**Intent**
On startup, connect to Postgres and fully initialise the database — create the `vector` extension, the `documents` table, and all indexes. Provide async CRUD helpers the rest of the app uses.

**Expected Outcomes**
- `ingestion/db/client.py` — async connection pool, `init_db()` (idempotent), CRUD helpers
- `init_db()` creates extension, table, and all three indexes if they do not exist
- `insert_chunks()`, `delete_document()`, `list_documents()` async functions
- DB initialisation wired into FastAPI lifespan in `main.py`

**Todo List**
1. Create `ingestion/db/__init__.py` and `ingestion/db/client.py`
2. Implement async connection pool using `psycopg` async pool; DSN built from individual `POSTGRES_*` env vars
3. Implement `init_db()` — runs the four `CREATE … IF NOT EXISTS` statements (extension, table, 3 indexes); embedding dimension comes from `EMBEDDING_DIMENSION` config
4. Implement `async insert_chunks(chunks: list[ChunkRecord]) -> None`
5. Implement `async delete_document(document_id: str) -> int` — returns row count
6. Implement `async list_documents() -> list[DocumentSummary]` — `SELECT DISTINCT ON (document_id)` with metadata
7. Register pool open/close and `init_db()` in FastAPI lifespan

**Relevant Context**
- `pgvector` Python package registers the `vector` type with psycopg — must call `register_vector()` after pool creation
- `EMBEDDING_DIMENSION` drives the `vector(N)` column width; changing it requires re-creating the table

---

### Sub-Task 3 — Embedding Provider Abstraction

**Status:** [x] done

**Intent**
Define a stable `EmbeddingProvider` abstract interface and implement `OllamaEmbeddingProvider`. All other code calls only the interface.

**Expected Outcomes**
- `ingestion/embeddings/base.py` — `EmbeddingProvider` ABC with `async def embed(texts: list[str]) -> list[list[float]]`
- `ingestion/embeddings/ollama.py` — `OllamaEmbeddingProvider`; POST to `{OLLAMA_URL}/api/embed` with Basic Auth
- `ingestion/embeddings/__init__.py` — `get_embedding_provider()` factory driven by `EMBEDDING_PROVIDER` config
- A future `WatsonxEmbeddingProvider` needs only a new file + one `elif` in the factory

**Todo List**
1. Create `ingestion/embeddings/base.py` with ABC
2. Create `ingestion/embeddings/ollama.py` — `httpx` async client, Basic Auth from `OLLAMA_AUTH`, POST body `{"model": OLLAMA_EMBEDDING_MODEL, "input": texts, "stream": false}`, parse `response["embeddings"]`
3. Create `ingestion/embeddings/__init__.py` factory

**Relevant Context**
- Ollama embed endpoint: `POST {OLLAMA_URL}/api/embed`
- Auth: HTTP Basic, credentials from `OLLAMA_AUTH` (`user:password`)
- Response shape: `{"embeddings": [[0.1, 0.2, …], …]}`
- `input` accepts a list of strings for batch embedding

---

### Sub-Task 4 — LLM Provider Abstraction

**Status:** [x] done

**Intent**
Define a stable `LLMProvider` abstract interface and implement `OllamaLLMProvider`. The classifier and any future LLM feature call only this interface.

**Expected Outcomes**
- `ingestion/llm/base.py` — `LLMProvider` ABC with `async def generate(prompt: str) -> str`
- `ingestion/llm/ollama.py` — `OllamaLLMProvider`; POST to `{OLLAMA_URL}/api/generate` with Basic Auth
- `ingestion/llm/__init__.py` — `get_llm_provider()` factory driven by `LLM_PROVIDER` config

**Todo List**
1. Create `ingestion/llm/base.py` with ABC
2. Create `ingestion/llm/ollama.py` — `httpx` async client, Basic Auth, POST body `{"model": OLLAMA_CHAT_MODEL, "prompt": prompt, "stream": false}`, return `response["response"]` (stripped)
3. Create `ingestion/llm/__init__.py` factory

**Relevant Context**
- Ollama generate endpoint: `POST {OLLAMA_URL}/api/generate`
- Curl example: `curl -u admin:pass http://localhost:8080/api/generate -d '{"model":"qwen2.5:3b","prompt":"…","stream":false}'`
- Response shape: `{"response": "…", …}`

---

### Sub-Task 5 — Document Classifier

**Status:** [x] done

**Intent**
Implement classification logic that either normalises a caller-supplied label or delegates to the `LLMProvider` to assign a category. This is the only place classification decisions are made.

**Expected Outcomes**
- `ingestion/classifier.py` — `async def classify(text_sample: str, supplied: str | None) -> str`
- If `supplied` is None: category defaults to `"none"`
- If `supplied` is `"LLM"` (case-insensitive): call `LLMProvider.generate()` with a classification prompt; validate response against known categories; fallback to `"general"` on unexpected response or error
- Any other `supplied` value: compare case-insensitively against `CLASSIFICATION_CATEGORIES`; return canonical form if matched, else return `supplied` as-is

**Todo List**
1. Create `ingestion/classifier.py`
2. Load known categories from config as a normalised list
3. Implement `_normalise(label)` — case-insensitive match against known list, return canonical or original
4. Build classification prompt: *"Classify the following text into exactly one category from this list: {categories}. Reply with only the category name, nothing else.\n\nText:\n{sample}"*
5. Call `get_llm_provider().generate(prompt)`, strip and normalise result, fallback to `"general"` on failure
6. Text sample = first 1000 characters of Docling-extracted text

**Relevant Context**
- `LLMProvider` from Sub-Task 4
- `CLASSIFICATION_CATEGORIES` config (comma-separated)

---

### Sub-Task 6 — Docling Extraction and Chunking

**Status:** [x] done

**Intent**
Use Docling to extract text from any uploaded file and split it into chunks. Docling handles PDF, DOCX, HTML, images with OCR, and more — removing the need for per-format extractor code.

**Expected Outcomes**
- `ingestion/extraction.py` — `extract_and_chunk(file_bytes: bytes, filename: str, chunk_max_tokens: int) -> list[DocChunk]`
- `DocChunk` dataclass: `text: str`, `chunk_index: int`, `metadata: dict` (page number, heading, etc. from Docling)
- Uses `docling.document_converter.DocumentConverter` on a temp file
- Uses Docling's built-in `HybridChunker` (or `HierarchicalChunker`) for chunking
- Unsupported file types raise `UnsupportedFileTypeError`

**Todo List**
1. Create `ingestion/extraction.py`
2. Define `DocChunk` dataclass
3. Define `UnsupportedFileTypeError`
4. Implement `extract_and_chunk()`:
   a. Write `file_bytes` to a `tempfile.NamedTemporaryFile` with correct suffix from `filename`
   b. Run `DocumentConverter().convert(tmp_path)`
   c. Apply `HybridChunker(max_tokens=chunk_max_tokens)` to the converted document
   d. Return list of `DocChunk` with text, index, and available Docling metadata
5. Add `CHUNK_MAX_TOKENS` to config (already listed)

**Relevant Context**
- Docling docs: https://ds4sd.github.io/docling/
- `DocumentConverter` accepts a file path; write bytes to a temp file before passing
- Docling chunks carry provenance metadata (page, section heading) — propagate into `DocChunk.metadata`

---

### Sub-Task 7 — Ingest Endpoint (Wire Everything Together)

**Status:** [x] done

**Intent**
Implement all document management endpoints, wiring the full pipeline together.

**Expected Outcomes**
- `POST /documents/ingest` accepts multipart `file` (required) and `classification` as a query parameter (optional string)
- Pipeline: Docling extract+chunk → classify (supplied or LLM) → embed all chunks in one batch → insert to DB
- Returns `{"document_id": "…", "filename": "…", "category": "…", "chunk_count": N}`
- `DELETE /documents/{document_id}` returns `{"deleted_chunks": N}`
- `GET /documents` returns list of document summaries
- Full Pydantic request/response models drive the OpenAPI schema

**Todo List**
1. Define Pydantic models in `ingestion/models.py`: `IngestResponse`, `DeleteResponse`, `DocumentSummary`, `HealthResponse`
2. Implement `POST /documents/ingest` in `ingestion/routers/documents.py`:
   a. Accept `file: UploadFile`, `classification: str | None = Query(None)`
   b. Read bytes → `extract_and_chunk()`
   c. `classify(text_sample=chunks[0].text[:1000], supplied=classification)`
   d. Batch embed all chunk texts via `get_embedding_provider().embed([c.text for c in chunks])`
   e. Build `ChunkRecord` list: `document_id` (new `uuid4()`), per-chunk metadata dict with `category`, `filename`, `chunk_index`, plus Docling provenance fields
   f. `insert_chunks(records)`
   g. Return `IngestResponse`
3. Implement `DELETE /documents/{document_id}` → `delete_document()` → `DeleteResponse`
4. Implement `GET /documents` → `list_documents()` → `list[DocumentSummary]`
5. Improve `GET /health` to check DB connectivity and provider reachability

**Relevant Context**
- All pipeline components built in Sub-Tasks 2–6
- Embed the full chunk batch in a single `embed()` call to minimise Ollama round-trips
- `document_id` is generated fresh per upload (`uuid.uuid4()`)

---

### Sub-Task 8 — Containerisation

**Status:** [x] done

**Intent**
Package the ingestion app as a container image. No Compose — the container is run standalone with env vars pointing at external pgvector and Ollama containers.

**Expected Outcomes**
- `ingestion/Dockerfile` — multi-stage Python build, non-root user, `uvicorn` entrypoint
- `ingestion/.env.example` is the single reference for all required env vars
- `ingestion/README.md` documents how to build and run the container

**Todo List**
1. Write `ingestion/Dockerfile`:
   - Stage 1 (`builder`): `python:3.12-slim`, install build deps, `pip install` from `pyproject.toml`
   - Stage 2 (`runtime`): copy installed packages, create non-root user, copy app source
   - `ENTRYPOINT ["uvicorn", "ingestion.main:app", "--host", "0.0.0.0", "--port", "8000"]`
2. Add `.dockerignore`
3. Update `ingestion/README.md` with:
   - `podman build` / `docker build` command
   - `podman run` command showing all required `--env` flags
   - Note that pgvector and Ollama must be reachable from the container network

**Relevant Context**
- pgvector container run command from `vector_db.md` (host network mode)
- No `libmagic` needed — Docling handles format detection internally
- All configuration is via env vars; no config files are baked into the image
