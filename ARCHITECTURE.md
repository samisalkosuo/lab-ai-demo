# Architecture

This document describes the components of lab-ai-demo, how they are deployed, how data is stored, and how the main flows work. For setup and day-to-day commands, see [`README.md`](README.md).

## Contents

1. [System overview](#1-system-overview)
2. [Deployment and runtime](#2-deployment-and-runtime)
3. [UI component](#3-ui-component)
4. [Ingestion API component](#4-ingestion-api-component)
5. [Data model (Db2)](#5-data-model-db2)
6. [Supporting services](#6-supporting-services)
7. [Key flows](#7-key-flows)
8. [Configuration reference](#8-configuration-reference)
9. [Security notes](#9-security-notes)
10. [Extension points](#10-extension-points)
11. [Known limitations](#11-known-limitations)

---

## 1. System overview

The system has two application components that the project builds itself, and five third-party services.

| Kind | Component | Responsibility |
|---|---|---|
| Built here | **UI** (`ui/`) | Web pages, login, backend-for-frontend (BFF) route handlers, LLM calls (chat, translation, metadata extraction, document generation). |
| Built here | **Ingestion API** (`ingestion-openliberty/`) | Document conversion, chunking, embedding, storage, vector search, Explore documents, transcripts, Knowledge Bases, Db2 export and import. |
| Third party | **Db2** | Stores documents, chunks, files and vectors. Runs vector search. |
| Third party | **docling-serve** | Converts PDF and other documents to structured JSON and markdown. |
| Third party | **Ollama** | Creates embeddings. Also serves local chat models and does optional LLM classification. |
| Third party | **Speaches** | Whisper speech-to-text. |
| Third party | **OpenLDAP** | User directory for login. |
| External | **LLM provider** | watsonx.ai, Ollama, RHAI or OpenAI. Called by the UI only. |

```mermaid
flowchart TB
    Browser[Browser]

    subgraph UI[UI container - Next.js - port 3000]
        Pages[React pages]
        Proxy[proxy.ts - session gate]
        BFF[BFF route handlers /api/*]
        Auth[Auth.js + ldapts]
        LLMLib[lib/llm - provider abstraction]
    end

    subgraph ING[Ingestion container - OpenLiberty - port 9080]
        Res[JAX-RS resources]
        Clients[Docling, Ollama, Speaches clients]
        Store[Db2Store + SchemaInit]
    end

    Browser --> Proxy --> Pages
    Browser --> BFF
    BFF --> Auth
    BFF --> LLMLib
    BFF -->|REST| Res
    Res --> Clients
    Res --> Store

    Auth -->|LDAP bind| LDAP[(OpenLDAP 1389)]
    Store -->|JDBC| DB[(Db2 50000)]
    Clients -->|HTTP| Docling[docling-serve 5001]
    Clients -->|HTTP| Ollama[Ollama 8080]
    Clients -->|HTTP| Speaches[Speaches 8000]
    LLMLib -->|HTTPS or HTTP| Provider[LLM provider: watsonx.ai, Ollama, RHAI, OpenAI]
```

Design points:

- **The browser never talks to the Ingestion API or the LLM provider.** Every call goes through the UI route handlers, which hold the secrets and take the user identity from the session.
- **The Ingestion API owns all data and all embeddings.** The UI sends text queries. The Ingestion API embeds them and searches Db2.
- **Chat models and embedding models are separate choices.** The UI picks the LLM provider (`ENV_LLM_PROVIDER`). The Ingestion API always uses Ollama for embeddings.
- **No state lives in the containers.** Db2 data is in the `db2data` volume. Ollama models are in the `ollamaserver` volume.

---

## 2. Deployment and runtime

### 2.1 Containers

[`aidemo.py`](aidemo.py) starts one container per section of `config.ini`. Container names and ports below are the values in [`config.ini.sample`](config.ini.sample).

| Section | Container | Image | Ports | Volume | Notes |
|---|---|---|---|---|---|
| `db2` | `db2server` | `icr.io/db2_community/db2:latest` | `50000` | `db2data:/database` | Privileged. Creates database `ragdb`. |
| `ollama` | `ollama-server` | `docker.io/kazhar/ollama-server:latest` | `8080`, `11434` | `ollamaserver:/app/.ollama` | GPU device `nvidia.com/gpu=all`. Pulls the models listed in `ENV_OLLAMA_MODEL_NAMES`. |
| `docling` | `docling-server` | `quay.io/docling-project/docling-serve:v1.37.0` | `5001` | – | `ENV_DOCLING_SERVE_ENABLE_UI=1`. |
| `speaches` | `speaches-server` | `docker.io/kazhar/lab-speaches:latest` | `8000` | – | CPU only. |
| `openldap` | `openldap-demo` | `docker.io/kazhar/openldap-demo:latest` | `1389` | – | Creates the groups and users from `ENV_LDAP_*`. |
| `ingestion` | `ingestion-openliberty` | `ingestion-openliberty:latest` (local build) | `9080` | – | `BUILD_CONTEXT=ingestion-openliberty`. |
| `ui` | `aidemo-ui` | `aidemo-ui:latest` (local build) | `3000` | – | `BUILD_CONTEXT=ui`. |

Containers run detached with `--rm`, on the network named by `NETWORK` (default `lab`). They reach each other by container name, for example `http://ingestion-openliberty:9080`. `aidemo.py` creates the network and the named volumes if they are missing.

### 2.2 Start order

```mermaid
flowchart LR
    A[db2] -->|wait for TCP 50000, up to 180 s| B
    B[openldap + ollama + docling + speaches in parallel] --> C[ingestion] --> D[ui]
```

If Db2 does not become ready in time, `aidemo.py` prints a warning and continues. The Ingestion API creates the schema when it starts. If Db2 is not reachable yet, schema creation logs a warning and is skipped (see [4.6](#46-startup-and-schema-initialization)).

### 2.3 Configuration flow

```mermaid
flowchart LR
    Ini[config.ini] -->|aidemo.py load_config| Spec[container spec]
    Spec -->|keys ENV_X=value become -e X=value| Env[container environment]
    Env --> UICfg[UI: ui/lib/config.ts]
    Env --> IngCfg[Ingestion: AppConfig via MicroProfile Config]
```

`aidemo.py` reads only `config.ini`. There is no second configuration file. See [section 8](#8-configuration-reference) for the variables each component reads.

### 2.4 Database export and import

`aidemo.py db2-export`, `db2-import` and `db2-reset` run the scripts `db2-export.sh`, `db2-import.sh` and `db2-reset.sh` inside the running `ingestion` container (`exec`). The scripts call `Db2TransferCli` with `/backup` as the data directory. `aidemo.py` copies the files between that directory and a local zip file. See [4.7](#47-db2-export-import-and-reset).

---

## 3. UI component

Location: [`ui/`](ui). Detailed feature documentation is in [`ui/README.md`](ui/README.md).

### 3.1 Technology

| Area | Choice |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript, standalone output |
| Design system | Carbon Design System (`@carbon/react`, `@carbon/charts-react`, `@carbon/icons-react`). Carbon SCSS is pre-compiled by `npm run build:carbon` before `next build`. |
| Authentication | Auth.js v5 (`next-auth` beta) with the Credentials provider, JWT sessions, and `ldapts` for LDAP |
| Internationalization | `next-intl`, no language prefix in URLs |
| PDF viewing | `react-pdf` |
| Container | Two-stage build on `node:24-alpine`. Runs as non-root user `nextjs`. Starts `node server.js` on port 3000. |

### 3.2 Source layout

| Path | Content |
|---|---|
| `app/` | Pages (App Router) and API route handlers (`app/api/**/route.ts`) |
| `app/(main)/` | Pages behind the application shell (sidebar and header) |
| `app/login/` | Login page |
| `components/` | UI components, grouped by area: `layout`, `documents`, `chat`, `charts`, `explore`, `translate`, `knowledge-bases`, `stt`, `system` |
| `lib/llm/` | LLM provider abstraction |
| `lib/ingestion/` | Ingestion API client (`client.ts`) and the background job manager (`jobManager.ts`) |
| `lib/rag/` | RAG request and event types, prompt builders |
| `lib/explore/` | Explore helpers: owner from session, error mapping, chat state, translation chunking |
| `lib/knowledge-bases/`, `lib/documents/` | Knowledge Base configuration, document types, statistics |
| `lib/generation/` | Report templates and metadata builders used to generate sample documents |
| `lib/config.ts` | All server-side environment variables |
| `auth.ts`, `auth.config.ts`, `proxy.ts` | Authentication (see 3.5) |
| `i18n/`, `messages/` | Language registry and one JSON file per language |

### 3.3 Pages

| Route | Purpose |
|---|---|
| `/` | Redirects to `/stats` |
| `/login` | Sign-in form |
| `/stats` | Statistics across all Knowledge Bases |
| `/knowledge-bases/[slug]` | Document list with filter bar, RAG chat side panel and upload |
| `/knowledge-bases/[slug]/[id]` | Document detail: metadata, original PDF, markdown, chunks, single-document chat |
| `/knowledge-bases/[slug]/stats` | Statistics for one Knowledge Base |
| `/documents/[type]` | Redirects to `/knowledge-bases/[type]` |
| `/documents/[type]/[id]`, `/documents/[type]/stats` | Redirect to the equivalent `/knowledge-bases/...` routes (kept for older links) |
| `/chat` | General chat without retrieval |
| `/tools/explore` | Single-document workspace |
| `/tools/translate` | Text translation |
| `/tools/speech-to-text` | Audio and video transcription |
| `/system` | Service health, LLM provider, Knowledge Base management |

`proxy.ts` (the Next.js 16 name for middleware) runs on every path except Next.js assets and `/api/auth`. It redirects users without a session to `/login`.

### 3.4 BFF route handlers

| Route | Methods | Calls | Purpose |
|---|---|---|---|
| `/api/auth/[...nextauth]` | GET, POST | LDAP | Auth.js endpoints |
| `/api/health` | GET | Ingestion `/health` | Health status, `503` when unreachable |
| `/api/system` | GET | – | Active provider, model, URLs, whether model listing is supported |
| `/api/llm/test` | POST | LLM | Smoke test of the provider configuration |
| `/api/ollama/models` | GET | LLM | Models of the active provider, if it supports listing |
| `/api/chat` | POST | LLM | General chat |
| `/api/chat/rag` | POST | Ingestion + LLM | Streaming RAG chat (NDJSON) |
| `/api/documents` | GET | Ingestion | List documents, optional `category` |
| `/api/documents/[id]`, `/file`, `/chunks` | GET | Ingestion | Detail, original file, chunks |
| `/api/documents/[id]/translate` | POST | Ingestion + LLM | Translate a stored document |
| `/api/knowledge-bases` | GET, POST | Ingestion | List and create Knowledge Bases |
| `/api/knowledge-bases/[id]` | GET, DELETE | Ingestion | Detail and delete |
| `/api/knowledge-bases/[id]/ingest` | POST | Job manager | Start a background ingestion job (`202`) |
| `/api/knowledge-bases/[id]/generate` | POST | Job manager | Start a background document generation job (`202`) |
| `/api/knowledge-bases/ingest/status` | GET | Job manager | State of the current and last job |
| `/api/explore/documents` | GET, POST | Ingestion | List and upload Explore documents |
| `/api/explore/documents/[id]` | GET, DELETE | Ingestion | Metadata and delete |
| `/api/explore/documents/[id]/file`, `/markdown` | GET | Ingestion | Original file, markdown |
| `/api/explore/chat` | POST | Ingestion + LLM | Streaming chat over one Explore document (NDJSON) |
| `/api/explore/translate` | POST | LLM | Translate text |
| `/api/explore/transcripts` | GET, POST | Ingestion | List and upload audio or video |
| `/api/explore/transcripts/[id]`, `/file` | GET, DELETE | Ingestion | Transcript, media file, delete |
| `/api/explore/transcripts/[id]/translations` | GET, POST | Ingestion | Cached translations of a transcript |

Conventions:

- Error responses have the shape `{ "error": "<translated message>" }`. The text comes from the `errors.*` message namespace.
- Explore and transcript routes take the owner from the session through `getSessionOwner()` in `lib/explore/route-helpers.ts`. An owner sent by the browser is ignored.
- `lib/ingestion/client.ts` is the only code that calls the Ingestion API. Its base URL is `INGESTION_API_URL`.

### 3.5 Authentication and roles

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as proxy.ts
    participant A as auth.ts
    participant L as OpenLDAP

    B->>P: request any page
    P-->>B: redirect to /login when no session
    B->>A: POST credentials
    A->>L: bind as admin, search uid in ou=users
    L-->>A: user DN
    A->>L: bind as user DN with password
    L-->>A: success or failure
    A->>L: bind as admin, check member in writers group
    L-->>A: writer or reader
    A-->>B: JWT session cookie with name and role
```

- `auth.config.ts` is edge-safe and is the only auth file imported by `proxy.ts`. `auth.ts` imports `ldapts` and runs on Node.js only.
- Users in the group `LDAP_WRITERS_GROUP` (`cn=admins,...`) get the role `writer`. Everyone else who authenticates gets `reader`.
- The role check is in `auth.config.ts`. It currently covers `POST /api/documents` and `DELETE /api/documents/*` only. Other routes need a session but no particular role.
- The admin bind DN is fixed in `lib/config.ts` as `cn=admin,dc=sirius,dc=com`. `LDAP_URL`, `LDAP_BASE_DN`, `LDAP_ADMIN_PASSWORD`, `LDAP_USERS_OU`, `LDAP_WRITERS_GROUP` and `LDAP_READERS_GROUP` can be overridden.

### 3.6 LLM provider abstraction

`lib/llm/types.ts` defines the `LLMProvider` interface (`chat`, `chatStream`, `translate`, `transcribe`) and the optional `ModelListingProvider` interface (`listModels`).

| Provider (`LLM_PROVIDER`) | File | Endpoint used | Lists models |
|---|---|---|---|
| `watsonx` | `watsonx.ts` | `/ml/v1/text/chat` and `/ml/v1/text/chat_stream`, with an IAM token exchange | Yes |
| `ollama` | `ollama.ts` | `/api/chat`, and `/admin/api/models` for listing | Yes |
| `rhai` | `rhai.ts` | `{endpoint}/chat/completions` | Yes |
| `openai` | `openai.ts` | `https://api.openai.com/v1/chat/completions` | No |

- `getLLMProvider()` returns one cached provider built from the environment. The default provider is `watsonx`.
- `getLLMProviderForModel(model)` returns a fresh provider for one model. Route handlers use it when the request names a model.
- The model chosen in the UI is stored in the browser cookie `SELECTED_MODEL_<PROVIDER>`. Chat requests send it in the body. Knowledge Base ingestion and generation read the cookie on the server.
- There is one provider for the whole UI. There are no per-feature provider settings.
- `transcribe` exists on the interface, but the UI does not call it. Speech-to-text goes through the Ingestion API and Speaches.

### 3.7 RAG chat pipeline

Two route handlers stream answers as NDJSON (`application/x-ndjson`, one JSON object per line).

- `/api/chat/rag` searches a Knowledge Base or one stored document.
- `/api/explore/chat` searches one Explore document.

```mermaid
sequenceDiagram
    participant B as Browser
    participant R as /api/chat/rag
    participant L as LLM provider
    participant I as Ingestion API

    B->>R: messages, scope, top_k, analyze, model
    alt more than one user message
        R-->>B: step rewriting
        R->>L: rewrite follow-up as standalone query
        L-->>R: search query
    end
    R-->>B: step searching
    R->>I: POST /search/semantic
    I-->>R: ranked chunks with metadata
    R-->>B: sources
    R-->>B: step generating
    R->>L: grounded prompt with numbered context
    loop each token
        L-->>R: chunk of text
        R-->>B: token
    end
    R-->>B: done with model and provider
```

- **Scope.** A scope is either a single document (`documentId`) or a Knowledge Base `category` with optional `filters` and `text`. The Ingestion API validates filter keys against a whitelist per category.
- **Grounded prompt.** Prompts are built in `lib/rag/prompts.ts`. Context chunks are numbered so the model can cite `[1]`, `[2]`. The UI turns the citations into links to the source documents.
- **Analyze scope.** With `analyze.mode` set to `on`, or `auto` when the whole scope fits in `max_docs`, the route retrieves up to `max_docs` documents (capped at 100, the semantic search maximum), keeps one entry per document, and sends full text or summaries depending on `detail` and `full_text_limit`. A character budget limits the prompt. The `sources` event carries an `analysis` object (read, total, sampled, detail, approximate tokens). Analyze is ignored for single-document scope.
- **Limits.** `LLM_RAG_TOP_K_DEFAULT`, `LLM_RAG_TOP_K_MAX`, `LLM_RAG_ANALYZE_MAX_DOCS`, `LLM_RAG_ANSWER_MAX_TOKENS` and `LLM_RAG_ANALYZE_MAX_TOKENS` control retrieval and answer size.
- **Events.** `step`, `sources`, `token`, `done` and `error`. `error` carries a translated message and a status.

### 3.8 Background jobs (Knowledge Base ingestion and generation)

`lib/ingestion/jobManager.ts` is a singleton inside the UI server process. It allows one job at a time (`409` when busy). Job state is held in memory, so it is lost when the UI container restarts.

| Job | Stages |
|---|---|
| Ingest into a Knowledge Base | extract text (Ingestion `POST /documents/extract-text`), extract metadata with the LLM, index (Ingestion `POST /knowledge-bases/{id}/ingest`) |
| Generate a document for a built-in Knowledge Base | generate text with the LLM from a report template, extract metadata, index through the typed ingest endpoint |

If text extraction or metadata extraction fails, the job continues with empty text or default metadata. The browser polls `/api/knowledge-bases/ingest/status`.

### 3.9 Internationalization

- Languages: English (`en`, default), Finnish, Swedish, Norwegian and Danish. The registry is `i18n/config.ts`.
- The language is stored in the `NEXT_LOCALE` cookie. Without the cookie the UI uses English.
- Every user-visible string comes from `messages/<locale>.json`. `npm run i18n:check` verifies that all files have the same keys and placeholders. The rules are in [`AGENTS.md`](AGENTS.md).

### 3.10 Browser-side state

Filters, chat conversations, RAG settings and unsent input are kept in `sessionStorage`, keyed by user name, per browser tab. They are cleared on sign-out. Nothing is stored on the server (`lib/usePersistentState.ts`).

---

## 4. Ingestion API component

Location: [`ingestion-openliberty/`](ingestion-openliberty). Endpoint details and examples are in [`ingestion-openliberty/README.md`](ingestion-openliberty/README.md). Swagger UI is at `/openapi/ui` and the OpenAPI document at `/openapi`.

### 4.1 Technology

| Area | Choice |
|---|---|
| Runtime | Java 21, Open Liberty `26.0.0.9-full-java21-openj9-ubi-minimal` |
| APIs | Jakarta RESTful Web Services 3.1, JSON-B, CDI 4.0, MicroProfile Config 3.1, OpenAPI 3.1, Rest Client 3.0, JDBC 4.2 |
| Database access | Db2 JCC driver `12.1.5.0`, Liberty data source `jdbc/ingestion` (pool min 3, max 10) |
| Packaging | Two-stage build. Maven builds the WAR (context root `/`). The runtime stage adds the JDBC driver, a pre-exploded copy of the WAR for the CLI, and three shell scripts. |

### 4.2 Package layout

Base package `lab.aidemo.ingestion`.

| Package | Role |
|---|---|
| `resource` | JAX-RS resources: `HealthResource`, `DocumentsResource`, `SearchResource`, `ExploreResource`, `TranscriptsResource`, `KnowledgeBasesResource`, plus `ContentDispositions` |
| `db` | `Db2Store` (all SQL), `SchemaInit` (schema creation at startup), `Db2TransferCli` (export, import, reset) |
| `docling` | `DoclingClient` (HTTP), `DoclingChunker` (Docling JSON to chunks), `TextChunker` (markdown and text to chunks) |
| `embedding` | `OllamaEmbeddingClient` (`/api/embed`) |
| `llm` | `OllamaLlmClient` (used for classification) |
| `speaches` | `SpeachesClient` (`/v1/audio/transcriptions`, model discovery through `/v1/models`) |
| `classifier` | `Classifier` |
| `config` | `AppConfig` (environment variables) |
| `model` | Request, response and record types |

### 4.3 REST resources

| Resource | Endpoints | Purpose |
|---|---|---|
| `HealthResource` | `GET /health` | Liveness and readiness |
| `DocumentsResource` | `POST /documents/extract-text` | Convert and chunk a file and return the text. Nothing is stored. |
| | `POST /documents/ingest` | Generic ingest with optional `?classification=` |
| | `POST /documents/ingest/{building-inspection, doctor-visit, project-update, social-services-visit, traffic-incident}` | Typed ingest with a `metadata` JSON part |
| | `GET /documents`, `GET /documents/{id}`, `/file`, `/chunks`, `/chunks/{chunkId}`, `DELETE /documents/{id}` | List, detail, original file, chunks, delete |
| `SearchResource` | `POST /search/semantic`, `/search/keyword`, `/search/hybrid` | Search over `DOCUMENT_CHUNKS` |
| `KnowledgeBasesResource` | `GET`, `POST /knowledge-bases`, `GET`, `DELETE /knowledge-bases/{id}`, `POST /knowledge-bases/{id}/ingest` | Knowledge Base registry and ingestion into a custom Knowledge Base |
| `ExploreResource` | `/explore/documents` (`POST`, `GET`), `/explore/documents/{id}` (`GET`, `DELETE`), `/file`, `/markdown`, `POST /search` | Per-owner single-document workspace |
| `TranscriptsResource` | `/explore/transcripts` (`POST`, `GET`), `/explore/transcripts/{id}` (`GET`, `DELETE`), `/file`, `/translations` (`GET`, `POST`) | Per-owner transcripts |

Common status codes: `400` invalid input, `403` document owned by another user (Explore), `404` not found, `415` unsupported file type (Explore), `422` no extractable text or transcription failed, `502` embedding service failed, `500` database error.

### 4.4 Ingestion pipeline

```mermaid
flowchart LR
    F[Uploaded file] --> C{type}
    C -->|PDF and other| D[DoclingClient.convert]
    C -->|md or txt - Explore only| T[TextChunker]
    D --> K[DoclingChunker]
    T --> K2[chunks]
    K --> E[OllamaEmbeddingClient.embed]
    K2 --> E
    E --> S[Db2Store inserts]
    M[Typed metadata JSON] -->|toTextForEmbedding| E
    S --> DB[(Db2)]
```

1. **Convert.** `DoclingClient` posts the file to docling-serve `POST /v1/convert/file`. For Explore it also requests markdown (`convertWithMarkdown`).
2. **Chunk.** `DoclingChunker` walks the Docling JSON in reading order and fills chunks up to `CHUNK_MAX_TOKENS` (default 512, approximated by word count). It tracks the heading path and page numbers per chunk and turns each table row into its own text line. `TextChunker` splits markdown and plain text by headings and paragraphs.
3. **Classify (generic ingest only).** `Classifier` returns `none` when no hint is given, asks the Ollama chat model when the hint is `llm` (falls back to `general`), and otherwise normalizes the hint against `CLASSIFICATION_CATEGORIES`.
4. **Embed.** `OllamaEmbeddingClient` calls Ollama `POST /api/embed` with `OLLAMA_EMBEDDING_MODEL`. For typed documents the metadata is also embedded (`METADATA_EMBEDDING`).
5. **Store.** `Db2Store` writes the original file (`DOCUMENT_FILES`), the metadata row (`DOC_*`), and the chunks (`DOCUMENT_CHUNKS`).

Typed documents:

| Category (`stored_category`) | Table | Metadata fields |
|---|---|---|
| `building_inspection` | `DOC_BUILDING_INSPECTION` | inspection date, country, municipality, address, inspector, building type, construction year, floors, primary materials |
| `doctor_visit` | `DOC_DOCTOR_VISIT` | visit date, location, patient gender and age, severity level |
| `project_update` | `DOC_PROJECT_UPDATE` | report date, project title, company, reporting period, quarter, project manager |
| `social_services_visit` | `DOC_SOCIAL_SERVICES_VISIT` | visit date, location, address, visit type, client name, case severity |
| `traffic_incident` | `DOC_TRAFFIC_INCIDENT` | incident date, location, municipality, incident type, reporting officer, weather and road conditions |
| custom (per Knowledge Base) | `DOC_CUSTOM` | title, summary, language, content date, end date, document type, authors, organizations, location, reference number, keywords, persons mentioned |
| `generic` | `DOC_GENERIC` | name and category only |

The full column lists are in `SchemaInit.java`.

### 4.5 Search

- **Semantic.** `POST /search/semantic` embeds the query, then runs `VECTOR_DISTANCE(EMBEDDING, ?, COSINE)` over `DOCUMENT_CHUNKS` and orders by distance ascending (smaller is closer). `top_k` is limited to 1–100 (default 5). If Db2 rejects the SQL with a `42…` state, the code falls back to a Java cosine computation. `SchemaInit` creates no vector index, so the distance is computed over the rows that pass the filters.
- **Scope parameters.** `category` (matches `METADATA.category`), `document_id` (one document), `filters` (whitelisted keys, case-insensitive contains, needs `category`), `text` (contains on title, summary and document name, needs `category`). Unknown filter keys return `400`. The whitelist is in [`ingestion-openliberty/README.md`](ingestion-openliberty/README.md#scoped-semantic-search--filter-whitelist).
- **Enrichment.** When `category` is set, results include `title` and `typed_metadata` from the typed table.
- **Keyword and hybrid.** `POST /search/keyword` uses `LIKE` over chunk text (mode `and` or `or`, top_k 1–100, default 20). `POST /search/hybrid` merges a semantic and a keyword search (top_k 1–50, default 10).
- **Explore search.** `POST /explore/documents/{id}/search` searches only `EXPLORE_CHUNKS` of that document.

### 4.6 Startup and schema initialization

`SchemaInit` runs when the application scope starts. Each step creates an object only if it is missing, so restarting against an existing database is safe. It creates, in order: `DOCUMENT_CHUNKS` and its indexes, the `INSERT_CHUNK` procedure, `DOCUMENT_FILES`, `DOC_GENERIC`, the five typed tables, `DOC_CUSTOM`, the view `VIEW_ALL_DOCUMENTS`, `KNOWLEDGE_BASES` (and seeds the five built-in rows), the Explore tables and the transcript tables.

Vector columns use `EMBEDDING_DIMENSION` at creation time. An existing table keeps its dimension. Changing the dimension requires `aidemo.py db2-reset` (which recreates all tables with the current value) or a new database.

### 4.7 Db2 export, import and reset

`Db2TransferCli` has three modes. The container ships scripts for them.

| Script | Action |
|---|---|
| `db2-export.sh` | Writes one JSONL file per table to `/backup`. Vector columns are written as JSON number arrays. Files from `DOCUMENT_FILES` are written as binary files in `DOCUMENT_FILES/<document_id>`. |
| `db2-import.sh` | Reads that layout back. Inserts in batches of 100 rows, files one at a time. |
| `db2-reset.sh` | Drops all application tables and recreates them with the current `EMBEDDING_DIMENSION`. |

Exported tables: `KNOWLEDGE_BASES`, `DOC_GENERIC`, the five typed `DOC_*` tables, `DOC_CUSTOM`, `DOCUMENT_CHUNKS` and `DOCUMENT_FILES`. Explore documents, Explore chunks and transcripts are not exported. Reset does drop them.

---

## 5. Data model (Db2)

Database name `ragdb`, created by the Db2 container. Tables are created by `SchemaInit`.

```mermaid
erDiagram
    KNOWLEDGE_BASES ||--o{ DOC_CUSTOM : holds
    DOC_TYPED ||--|| DOCUMENT_FILES : has_file
    DOC_TYPED ||--o{ DOCUMENT_CHUNKS : has_chunks
    DOC_CUSTOM ||--o{ DOCUMENT_CHUNKS : has_chunks
    EXPLORE_DOCUMENTS ||--o{ EXPLORE_CHUNKS : has_chunks
    EXPLORE_TRANSCRIPTS ||--o{ EXPLORE_TRANSCRIPT_TRANSLATIONS : has_translations
```

`DOC_TYPED` stands for `DOC_GENERIC` and the five typed tables. Relations are logical. The schema defines no foreign keys, and delete operations remove the child rows themselves.

| Table | Key columns | Purpose |
|---|---|---|
| `DOCUMENT_CHUNKS` | `ID`, `DOCUMENT_ID`, `CONTENT` (CLOB 1M), `EMBEDDING` (`VECTOR(dim, FLOAT32)`), `METADATA` (JSON text, includes `category`, `filename`, `chunk_index`, `pages`, `headings`), `CATEGORY`, `FILENAME` | Chunks of all Knowledge Base documents |
| `DOCUMENT_FILES` | `DOCUMENT_ID`, `FILENAME`, `MIME_TYPE`, `FILE_SIZE`, `CONTENT` (BLOB 100M) | Original files |
| `DOC_GENERIC` | `DOCUMENT_ID`, `DOCUMENT_NAME`, `CATEGORY`, `METADATA` | Generic documents |
| `DOC_BUILDING_INSPECTION`, `DOC_DOCTOR_VISIT`, `DOC_PROJECT_UPDATE`, `DOC_SOCIAL_SERVICES_VISIT`, `DOC_TRAFFIC_INCIDENT` | `DOCUMENT_ID`, `DOCUMENT_NAME`, typed fields, `TITLE`, `SUMMARY`, `METADATA_EMBEDDING` | Typed metadata |
| `DOC_CUSTOM` | `DOCUMENT_ID`, `KNOWLEDGE_BASE_ID` (indexed), common document fields, `METADATA_EMBEDDING` | Documents of custom Knowledge Bases |
| `KNOWLEDGE_BASES` | `ID`, `SLUG` (unique), `STORED_CATEGORY` (unique), `NAME`, `DESCRIPTION`, `ICON`, `IS_SEEDED`, `IS_SHARED`, `CREATED_BY` | Knowledge Base registry. The five built-in rows have `IS_SEEDED=1` and cannot be deleted. |
| `VIEW_ALL_DOCUMENTS` | `DOCUMENT_ID`, `DOCUMENT_NAME`, `DOC_TYPE`, `TITLE`, `SUMMARY`, `CREATED_AT` | Union of all document tables |
| `EXPLORE_DOCUMENTS` | `DOCUMENT_ID`, `OWNER`, `CONTENT_HASH` (unique with `OWNER`), `ORIGINAL_FILE` (BLOB 100M), `MARKDOWN` (CLOB 50M), `CHUNK_COUNT`, `EMBEDDING_MODEL`, `EMBEDDING_DIM`, `LAST_OPENED_AT` | Per-user documents |
| `EXPLORE_CHUNKS` | `CHUNK_ID`, `DOCUMENT_ID` (indexed), `CHUNK_INDEX`, `CONTENT`, `HEADINGS`, `PAGES`, `EMBEDDING` | Chunks of Explore documents |
| `EXPLORE_TRANSCRIPTS` | `TRANSCRIPT_ID`, `OWNER`, `CONTENT_HASH` (unique with `OWNER`), `DURATION_SECONDS`, `LANGUAGE`, `ORIGINAL_FILE` (BLOB 500M, optional), `TEXT`, `SRT`, `VTT`, `RAW_JSON`, `MODEL` | Per-user transcripts |
| `EXPLORE_TRANSCRIPT_TRANSLATIONS` | `TRANSLATION_ID`, `TRANSCRIPT_ID`, `OWNER`, `TARGET_LANGUAGE`, `FORMAT`, `CONTENT` (unique on transcript, language and format) | Cached translations |

Dimension: `config.ini.sample` sets `ENV_OLLAMA_EMBEDDING_MODEL=embeddinggemma-2:270m` and `ENV_EMBEDDING_DIMENSION=768`. The code and Dockerfile defaults are `qwen3-embedding:8b` and `4096`. The model and the dimension must match.

---

## 6. Supporting services

| Service | How it is used |
|---|---|
| **Db2 Community Edition** | Only the Ingestion API connects (JDBC). Vector search uses `VECTOR_DISTANCE`. |
| **docling-serve** | Ingestion API calls `POST /v1/convert/file`. Its own web UI is enabled by `ENV_DOCLING_SERVE_ENABLE_UI=1`. |
| **Ollama server** (`kazhar/ollama-server`) | Ingestion API calls `/api/embed` (embeddings) and uses the chat model for optional classification. The UI calls it as an LLM provider when `LLM_PROVIDER=ollama`, and uses `/admin/api/models` to list models. Calls use HTTP Basic authentication (`OLLAMA_AUTH`). Models listed in `ENV_OLLAMA_MODEL_NAMES` are prepared by the image. |
| **Speaches** (`kazhar/lab-speaches`) | Ingestion API calls `/v1/audio/transcriptions`. If `SPEACHES_DEFAULT_MODEL` is empty or `auto`, it uses the first model from `GET /v1/models`, and falls back to `whisper-1`. |
| **OpenLDAP** (`kazhar/openldap-demo`) | The UI binds as admin to find the user and group membership, then binds as the user to check the password. Base DN `dc=sirius,dc=com`. Groups `admins` and `users`. Demo users come from `ENV_LDAP_USERS_*`. |

---

## 7. Key flows

### 7.1 Ingest a document into a Knowledge Base (UI)

```mermaid
sequenceDiagram
    participant B as Browser
    participant U as UI BFF
    participant J as jobManager
    participant L as LLM provider
    participant I as Ingestion API
    participant D as docling-serve
    participant O as Ollama
    participant DB as Db2

    B->>U: POST /api/knowledge-bases/id/ingest (file)
    U->>J: start job
    U-->>B: 202 Accepted
    J->>I: POST /documents/extract-text
    I->>D: convert
    I-->>J: text
    J->>L: extract metadata as JSON
    L-->>J: metadata
    J->>I: POST /knowledge-bases/id/ingest (file + metadata)
    I->>D: convert and chunk
    I->>O: embed chunks and metadata text
    I->>DB: insert file, DOC row, chunks
    I-->>J: document id, chunk count
    B->>U: poll /api/knowledge-bases/ingest/status
```

For built-in Knowledge Bases the typed endpoints (`/documents/ingest/<type>`) are used instead. They are called by `tools/*.py` and by the generate job.

### 7.2 Explore a document

1. The browser uploads a file to `/api/explore/documents`. The UI adds the session user as `owner`.
2. The Ingestion API computes SHA-256 of the file. If this owner already has the hash, it returns the stored document with `200`.
3. Otherwise it converts PDFs with Docling (JSON and markdown), or reads `.md` and `.txt` directly, chunks, embeds, and stores the file, markdown and chunks. It returns `201`.
4. Chat uses `/api/explore/chat`. It searches `EXPLORE_CHUNKS` of this document. If the stored embedding model or dimension differs from the current configuration (`needs_reembedding`), the search first re-chunks and re-embeds from the stored markdown.

### 7.3 Speech-to-text

1. The browser uploads audio or video to `/api/explore/transcripts`.
2. The Ingestion API hashes the file. A known hash for this owner returns the stored transcript (`200`).
3. Otherwise it sends the file to Speaches, stores text, SRT, VTT, raw JSON, language, duration and model (`201`). The original media is stored only when `STORE_MEDIA_FILES=true`.
4. Translations are produced by the UI with the LLM and saved through `/api/explore/transcripts/{id}/translations`. The cache key is transcript, target language and format.

### 7.4 General chat and translation

`/api/chat` and `/api/explore/translate` call the LLM provider directly. They do not touch the Ingestion API. Long texts are split into chunks of at most 6 000 characters for translation, with `LLM_TRANSLATE_MAX_CHARS` as the total limit.

---

## 8. Configuration reference

Variables set in `config.ini` with the `ENV_` prefix. Defaults are the code defaults.

### 8.1 UI (`[ui]`)

| Variable | Default | Purpose |
|---|---|---|
| `INGESTION_API_URL` | `http://localhost:8000` | Ingestion API base URL (set to `http://ingestion-openliberty:9080` in the sample) |
| `LLM_PROVIDER` | `watsonx` | `watsonx`, `ollama`, `rhai` or `openai` |
| `WATSONX_URL`, `WATSONX_API_KEY`, `WATSONX_PROJECT_ID`, `WATSONX_MODEL_ID` | model `ibm/granite-3-3-8b-instruct` | watsonx.ai |
| `OLLAMA_URL`, `OLLAMA_AUTH` | `http://localhost:8080`, empty | Ollama as LLM provider (`user:password`) |
| `RHAI_API_KEY`, `RHAI_PROJECT_ID`, `RHAI_ENDPOINT` | empty | RHAI. The endpoint is derived from the project ID when empty. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | model `gpt-4o-mini` | OpenAI |
| `AUTH_SECRET`, `AUTH_URL` | – | Auth.js signing secret and public URL. `AUTH_TRUSTED_HOSTS` can list trusted host names. |
| `LDAP_URL`, `LDAP_BASE_DN`, `LDAP_ADMIN_PASSWORD`, `LDAP_USERS_OU`, `LDAP_WRITERS_GROUP`, `LDAP_READERS_GROUP` | container-network defaults | LDAP |
| `LLM_EXTRACT_MAX_CHUNKS`, `LLM_EXTRACT_MAX_CHARS` | `0`, `8000` | Text sent to the LLM for metadata extraction (`0` means no limit) |
| `LLM_TRANSLATE_MAX_CHARS` | `100000` | Translation size limit |
| `LLM_RAG_TOP_K_DEFAULT`, `LLM_RAG_TOP_K_MAX` | `10`, `20` | Retrieval size |
| `LLM_RAG_ANALYZE_MAX_DOCS` | `50` | Default document count for Analyze scope (hard cap 100) |
| `LLM_RAG_ANSWER_MAX_TOKENS`, `LLM_RAG_ANALYZE_MAX_TOKENS` | `1024`, `2500` | Answer length |
| `MAX_UPLOAD_SIZE_MB` | `500` | Upload limit |
| `NEXT_PUBLIC_APP_TITLE` | `AI Demo` | Browser tab title |

### 8.2 Ingestion API (`[ingestion]`)

| Variable | Default | Purpose |
|---|---|---|
| `DB2_HOST`, `DB2_PORT`, `DB2_USER`, `DB2_PASSWORD`, `DB2_DATABASE` | `localhost`, `50000`, `db2inst1`, required, `ragdb` | Db2 connection |
| `DOCLING_URL` | `http://localhost:5001` | docling-serve |
| `SPEACHES_URL`, `SPEACHES_DEFAULT_MODEL` | `http://localhost:8000`, auto | Speaches |
| `STORE_MEDIA_FILES` | `false` | Keep the uploaded audio or video in Db2 |
| `OLLAMA_URL`, `OLLAMA_AUTH` | `http://localhost:8080`, `admin:password` | Ollama |
| `OLLAMA_EMBEDDING_MODEL`, `OLLAMA_CHAT_MODEL` | `qwen3-embedding:8b`, `qwen2.5:3b` | Embedding model and classification model |
| `EMBEDDING_DIMENSION` | `4096` | Vector size. Must match the embedding model. Fixed when tables are created. |
| `CHUNK_MAX_TOKENS` | `512` | Chunk size budget |
| `CLASSIFICATION_CATEGORIES` | `technical,legal,financial,general,other` | Categories for generic classification |

---

## 9. Security notes

- **Secrets.** API keys and passwords are in `config.ini`, which is git-ignored. They are passed to the containers as environment variables. The sample file only has placeholders.
- **Browser access.** Only the UI port needs to be reachable by users. The UI route handlers hold the provider keys and the session.
- **Ingestion API has no authentication of its own.** It trusts the caller. Explore and transcript endpoints scope data by an `owner` parameter that the UI sets from the session. Publishing port `9080` to untrusted networks bypasses that. The sample publishes all container ports to the host.
- **Roles.** Roles are read from LDAP groups but are enforced for only two routes (see 3.5).
- **Explore ownership.** The Ingestion API returns `403` when an owner asks for another owner's document or transcript.
- **Filters.** Filter keys are checked against a whitelist per category and values are bound as SQL parameters.
- **Session.** JWT sessions are signed with `AUTH_SECRET`. Set it to a generated value. `AUTH_URL` must match the URL browsers use.
- **Demo defaults.** The LDAP admin password defaults in `lib/config.ts` and the Ollama credentials in the Ingestion API are demo values. Change them for anything beyond a lab.

---

## 10. Extension points

| Change | Where |
|---|---|
| Add a UI language | `node ui/scripts/add-language.mjs <code> "<nativeName>"`, then write the translations. See [`AGENTS.md`](AGENTS.md). |
| Add an LLM provider | New class in `ui/lib/llm/` that implements `LLMProvider`, a `case` in `lib/llm/index.ts` (both factory functions), settings in `lib/config.ts` and the `[ui]` section of `config.ini.sample`. Implement `listModels()` to appear in the model selector. |
| Add a built-in typed document type | Metadata model in `model/`, table in `SchemaInit`, filter whitelist and insert code in `Db2Store`, an ingest endpoint in `DocumentsResource`, an entry in `KNOWLEDGE_BASES` in `ui/lib/knowledge-bases/types.ts`, the seed row in `SchemaInit`, and `Db2TransferCli` table lists. |
| Add a custom Knowledge Base | No code change. Create it in the UI. It uses `DOC_CUSTOM`. |
| Change the embedding model | Set `ENV_OLLAMA_EMBEDDING_MODEL` and `ENV_EMBEDDING_DIMENSION`, then run `db2-reset` and re-ingest. Explore documents re-embed on demand. |
| Add another supporting container | New section in `config.ini` and an entry in `START_ORDER` in `aidemo.py`. |

---

## 11. Known limitations

- **Aggregate questions.** Counting and sorting questions ("how many") cannot be answered reliably by top-K vector retrieval.
- **Analyze scope samples large scopes.** With more documents than `max_docs`, results describe the most relevant documents only.
- **Job state is in memory.** The Knowledge Base job manager keeps one job in the UI process. A UI restart loses the status.
- **Backups do not include Explore data.** Explore documents, chunks and transcripts are not in the export.
- **Vector dimension is fixed per table.** Changing the embedding dimension needs a reset.
- **Roles are mostly informational.** Only the two document write routes check the role.
