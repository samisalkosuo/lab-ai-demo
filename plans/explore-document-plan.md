# Explore Document and Translate Tools Plan

## Top-Level Overview

The `Tools` section of the sidebar ([`ui/components/layout/AppSidebar.tsx`](../ui/components/layout/AppSidebar.tsx:187)) has three "Soon" items. This plan covers two of them. Speech to Text is deferred and will be planned afterwards.

| Sidebar item | Becomes | Summary |
|---|---|---|
| Upload Document | **Explore Document** | A self-contained, single-document workspace. The user opens one PDF, Markdown or text file, reads it, translates it and chats with it. The document, its markdown and its vector embeddings are stored, so reopening it later needs no re-processing. |
| Translate | **Translate** (standalone) | A lightweight pasted-text translator. No file and no storage. Source and target language selectors and a side-by-side view. Built after Explore Document. |
| Speech to Text | unchanged (stays "Soon") | Deferred. The `transcribe()` provider gap (only OpenAI is implemented, the active provider is `rhai`) must be resolved first. |

### Decisions already made

- **Name:** "Upload Document" is renamed to "Explore Document".
- **Self-contained:** everything happens on one page (`/tools/explore`). The user never navigates elsewhere while exploring.
- **Single document only.**
- **Supported inputs:** PDF, Markdown and plain text.
- **Storage:** two new tables replace the idea of reusing `DOC_GENERIC`. `DOC_GENERIC` and the generic ingest path (`POST /documents/ingest`) are left untouched. Explore Document reads and writes only the new tables.
  - `EXPLORE_DOCUMENTS`: one row per document.
  - `EXPLORE_CHUNKS`: one row per chunk, holding the vector embedding.
- **Persistence:** the document table is persistent. A content hash lets a returning user reopen the same document with its embeddings already computed.
- **Tabs:**
  - `Original` tab, shown for PDFs only.
  - `Content` tab, showing markdown. PDFs are converted to markdown for better reading and translation.
  - One tab per translation language.
- **Chat:** a chat panel on the same page. Retrieval is a vector search restricted to this document's chunks.
- **Translate tool:** kept as a separate lightweight tool for pasted text.

### Assumptions to confirm

- Documents are private to the uploading user (owner column, same idea as `CREATED_BY` on `KNOWLEDGE_BASES`).
- The maximum file size is the existing 100 MB BLOB limit used by `DOCUMENT_FILES`.
- `.md` and `.txt` files skip Docling and use a simple heading/paragraph chunker, because the existing chunker ([`DoclingChunker.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/DoclingChunker.java)) only reads Docling JSON.
- Translations are generated on demand and cached in the browser at first. Persisting translations is out of scope.
- Docling can return markdown in the same call. [`DoclingClient.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/DoclingClient.java:106) currently sends `to_formats=json` only. The first backend sub-task must verify that `docling-serve` accepts `md` alongside `json` and returns `md_content`.

### Architecture (reference)

- Backend (Open Liberty, `ingestion-openliberty/`): new `ExploreResource` under `/explore/*`, new tables in `SchemaInit`, new methods in `Db2Store`. It reuses `DoclingClient`, `DoclingChunker` and `OllamaEmbeddingClient`.
- BFF (Next.js, `ui/app/api/explore/*`): thin routes that pass the logged-in user and call the backend through `ui/lib/ingestion/client.ts`.
- UI: page `ui/app/(main)/tools/explore/`, components in `ui/components/explore/`.
- Chat: a new streaming route modelled on [`ui/app/api/chat/rag/route.ts`](../ui/app/api/chat/rag/route.ts). It searches only this document.

### Project rules that apply to every sub-task

From [`AGENTS.md`](../AGENTS.md):

- Every user-visible string in `ui/` comes from `ui/messages/<locale>.json`. This includes `aria-label`, `title`, placeholders, toasts and API error messages (`errors.*`).
- New keys go into **all** registered languages (`en`, `fi`, `sv`, `no`, `da`) in the same change, with real translations.
- Done means: `npm run i18n:check`, `npm run build` and `npm run lint` in `ui/` pass, and no English literals are left in JSX.

---

## Sub-Task 1: Database schema and data access

**Intent:** Create the persistent storage for Explore Document and the Java methods to use it.

**Expected Outcomes:**
- On startup the service creates `EXPLORE_DOCUMENTS` and `EXPLORE_CHUNKS` if they are missing. The vector dimension follows the configured embedding dimension, as other tables do.
- `Db2Store` can insert a document with its chunks, find a document by owner and content hash, list recent documents for an owner, load a document, run a vector search restricted to one document, update last-opened, and delete a document with its chunks.
- Delete and reset/export tooling know about the new tables.

**Todo List:**
- [x] Define `EXPLORE_DOCUMENTS`:
  - `DOCUMENT_ID` (PK) and `OWNER`.
  - `CONTENT_HASH` (SHA-256), with a unique constraint on `OWNER` + `CONTENT_HASH`.
  - `FILENAME`, `MIME_TYPE`, `FILE_SIZE`, `PAGE_COUNT`.
  - `ORIGINAL_FILE` (BLOB), `MARKDOWN` (CLOB).
  - `LANGUAGE`, `CHUNK_COUNT`, `EMBEDDING_MODEL`, `EMBEDDING_DIM`.
  - `CREATED_AT`, `LAST_OPENED_AT`.
- [x] Define `EXPLORE_CHUNKS`: `CHUNK_ID` (PK), `DOCUMENT_ID`, `CHUNK_INDEX`, `CONTENT`, `HEADINGS`, `PAGES`, `EMBEDDING VECTOR(dim, FLOAT32)`. Add an index on `DOCUMENT_ID`.
- [x] Add `ensureExploreTables` to `SchemaInit.initSchema()` following the existing `tableExists` and index-check pattern.
- [x] Add records for the new rows in `model/` and the `Db2Store` methods listed above. Use a vector search query shaped like the existing `semanticSearch` with a `DOCUMENT_ID` filter.
- [x] Handle model change: if a stored `EMBEDDING_MODEL`/`EMBEDDING_DIM` differs from the current configuration, flag the document so it is re-embedded rather than searched with mismatched vectors.
- [x] Check which tools list tables (`Db2TransferCli.java`, `plans/db2-reset-plan.md`, any reset script) and add the new tables where needed.

**Relevant Context:**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java` (`ensureDocCustomTable`, `ensureDocumentFilesTable`, `tableExists`, `getEmbeddingDimension`)
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java` (`insertChunks`, `insertDocumentFile`, `semanticSearch`, `deleteDocument`)
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2TransferCli.java`
- `plans/dynamic-embedding-dimension-plan.md`

**Status:** [x] done

**Notes for Sub-Task 2 (what was built):**

Build check: `mvn -q -o compile` in `ingestion-openliberty/` passes (there is no Maven/Gradle wrapper in the project, plain `mvn` was used). Not tested against a live Db2.

*Schema* (`SchemaInit.ensureExploreTables`, called last in `initSchema()`):
- `EXPLORE_DOCUMENTS`: `DOCUMENT_ID` VARCHAR(36) PK, `OWNER` VARCHAR(128), `CONTENT_HASH` VARCHAR(64), `FILENAME` VARCHAR(512), `MIME_TYPE` VARCHAR(128), `FILE_SIZE` BIGINT, `PAGE_COUNT` INTEGER (nullable), `ORIGINAL_FILE` BLOB(100M), `MARKDOWN` CLOB(50M), `LANGUAGE` VARCHAR(16), `CHUNK_COUNT` INTEGER, `EMBEDDING_MODEL` VARCHAR(256), `EMBEDDING_DIM` INTEGER, `CREATED_AT`, `LAST_OPENED_AT`.
- Indexes: `EXPLORE_DOCUMENTS_OWNER_HASH_UNQ` (unique on `OWNER, CONTENT_HASH`), `EXPLORE_DOCUMENTS_OWNER_IDX` (`OWNER, LAST_OPENED_AT`), `EXPLORE_CHUNKS_DOCUMENT_ID_IDX`.
- `EXPLORE_CHUNKS`: `CHUNK_ID` PK, `DOCUMENT_ID`, `CHUNK_INDEX`, `CONTENT` CLOB(1M), `HEADINGS` VARCHAR(2048) and `PAGES` VARCHAR(256) (both stored as JSON arrays, e.g. `["Intro","Scope"]`, `[1,2]`), `EMBEDDING` VECTOR(dim, FLOAT32).
- No foreign key; `Db2Store.deleteExploreDocument` deletes chunks first. `Db2TransferCli.resetSchema` drops and recreates both tables.
- `Db2TransferCli` export/import (`JSONL_TABLES`) was deliberately **not** extended: it cannot stream the 100 MB `ORIGINAL_FILE` BLOB, and Explore documents are user data that can be re-uploaded. Revisit only if the user wants Explore documents in backups.
- The `VIEW_ALL_DOCUMENTS` view and `DocumentsResource` / generic delete are untouched.

*Model records* (package `lab.aidemo.ingestion.model`):
- `ExploreDocument(documentId, owner, contentHash, filename, mimeType, fileSize, pageCount, language, chunkCount, embeddingModel, embeddingDim, createdAt, lastOpenedAt, needsReembedding)`. JSON names are snake_case via `@JsonbProperty` (`document_id`, `needs_reembedding` and so on). Timestamps are ISO-8601 strings. No BLOB or markdown.
- `ExploreChunkRecord(chunkIndex, content, headings List<String>, pages List<Integer>, embedding List<Double>)`: input for inserts. Build these from `DocChunk` (`text`, `chunkIndex`, `headings`, `pages`) plus the embedding.
- `ExploreChunkResult(chunkId, documentId, chunkIndex, content, headings, pages, score)`: search output. `score` is cosine distance, lower is closer.
- The original file is returned as the existing `DocumentFile` record.

*`Db2Store` methods* (all throw `SQLException`):
- `String insertExploreDocument(owner, contentHash, filename, mimeType, fileSize, Integer pageCount, byte[] originalFile, String markdown, language, embeddingModel, List<ExploreChunkRecord> chunks)`: one transaction, returns the new document ID. Dimension is taken from `AppConfig`. A duplicate `OWNER` + `CONTENT_HASH` fails with SQLSTATE 23505, so call `findExploreDocumentByHash` first.
- `Optional<ExploreDocument> findExploreDocumentByHash(owner, contentHash)`
- `List<ExploreDocument> listExploreDocuments(owner, limit)`: ordered by `LAST_OPENED_AT` descending.
- `Optional<ExploreDocument> getExploreDocument(documentId)`: no owner check. **The caller (`ExploreResource`) must compare `owner()` with the caller and reject mismatches.**
- `Optional<String> getExploreMarkdown(documentId)`, `Optional<DocumentFile> getExploreOriginalFile(documentId)`
- `void touchExploreDocument(documentId)`: sets `LAST_OPENED_AT`.
- `List<ExploreChunkResult> searchExploreChunks(documentId, List<Double> queryEmbedding, int topK)`: throws `IllegalStateException` if the document `needsReembedding()`. No Java cosine fallback was added.
- `void replaceExploreChunks(documentId, embeddingModel, List<ExploreChunkRecord> chunks)`: deletes the old chunks, inserts new ones, and updates `CHUNK_COUNT`, `EMBEDDING_MODEL`, `EMBEDDING_DIM` in one transaction. Use it to re-embed from the stored markdown.
- `boolean deleteExploreDocument(documentId)`: removes chunks then the document, returns whether the row existed.

*Re-embedding flag:* not a stored column. `needsReembedding` is computed on every read in `Db2Store.exploreNeedsReembedding` and is true when `EMBEDDING_MODEL` or `EMBEDDING_DIM` is null or differs from `AppConfig.getOllamaEmbeddingModel()` / `getEmbeddingDimension()`. Caveat for Sub-Task 2: if `EMBEDDING_DIMENSION` is changed, the `EXPLORE_CHUNKS` column was created with the old dimension (as with the other vector tables, `SchemaInit` does not migrate it), so `replaceExploreChunks` will only work after a schema reset. The endpoint should surface `needs_reembedding` to the UI and, for a model-only change, call `replaceExploreChunks` with fresh embeddings of the chunks (re-chunk the stored markdown).

---

## Sub-Task 2: Backend ingestion and explore endpoints

**Intent:** Turn an uploaded file into markdown, chunks and embeddings, store them once, and serve them back.

**Expected Outcomes:**
- `POST /explore/documents` accepts a file and an owner. If the owner already has the same content hash, it returns the existing document without calling Docling or the embedding service. Otherwise it converts, chunks, embeds, stores and returns the new document.
- PDFs are converted to markdown by Docling. `.md` and `.txt` files are stored as they are and chunked by a simple chunker.
- Other endpoints list, fetch (metadata, markdown, original file), search and delete documents, always scoped to the owner.
- Unsupported file types and extraction failures return clear errors.

**Todo List:**
- [x] Verify with `docling-serve` that requesting `md` together with `json` returns `md_content` in the same response. Extend `DoclingClient` with a method that returns both JSON and markdown, leaving the existing `convert` untouched for current callers.
- [x] Add a simple chunker for `.md` and `.txt` that splits on headings and paragraphs and returns `DocChunk`s.
- [x] Create `ExploreResource` with these endpoints:
  - `POST /explore/documents` (multipart `file`, `owner`)
  - `GET /explore/documents?owner=` (recent documents)
  - `GET /explore/documents/{id}`, `GET /explore/documents/{id}/file`, `GET /explore/documents/{id}/markdown`
  - `POST /explore/documents/{id}/search`
  - `DELETE /explore/documents/{id}`
- [x] Reject any request where the document's owner does not match the caller.
- [x] Reuse the existing embedding client. Record the embedding model and dimension on the document.
- [x] Add the endpoints to the service README and OpenAPI annotations if the other resources have them.

**Relevant Context:**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/DocumentsResource.java` (`extractText` at line 100 and `ingestDocument` at line 146 show the Docling, chunk, embed and store flow)
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/DoclingClient.java`, `DoclingChunker.java`
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/KnowledgeBasesResource.java` (the `user` parameter pattern)
- `ingestion-openliberty/README.md`

**Status:** [x] done

**Notes for Sub-Task 3 (what was built):**

Build check: `mvn -q -o compile` in `ingestion-openliberty/` passes.

Live verification (ingestion redeployed with `python .\aidemo.py redeploy ingestion`; docling, Db2, Ollama running): docling-serve returns `md_content` alongside `json_content` when `to_formats` is sent twice. Against `http://localhost:9080/explore/documents`: `.md` upload returns 201, same file again returns 200 with the same `document_id` (dedupe); PDF upload returns 201 with `page_count` and docling markdown; get, `/markdown`, `/file` (correct content type) and `/search` return 200 (search body must be valid JSON, e.g. sent from a file in PowerShell); wrong owner returns 403; unsupported type returns 415; missing owner returns 400; delete returns 200 and the list is empty afterwards.

*Classes added/updated:*
- `DoclingResult(JsonNode jsonContent, String markdown)` in `lab.aidemo.ingestion.docling`.
- `DoclingClient.convertWithMarkdown(byte[] fileBytes, String filename)`: posts multipart with both `to_formats=json` and `to_formats=md`, returns `DoclingResult`. The original `convert(...)` method remains untouched.
- `TextChunker` in `lab.aidemo.ingestion.docling`: splits `.md` and `.txt` by markdown headings (`#` to `######`) and paragraphs respecting `CHUNK_MAX_TOKENS`, returning `List<DocChunk>`. *Heading bug fixed (see Sub-Task 6 notes):* `headings` is now the level-based heading path at the start of each chunk (last element = nearest heading) instead of every heading seen so far; documents stored before the fix keep the old headings until deleted and re-uploaded.
- `ExploreResource` in `lab.aidemo.ingestion.resource` (path `/explore`): handles ingestion, lookup, content download, search and deletion with owner-scoping.
- `ingestion-openliberty/README.md`: updated API Endpoints table with all 7 `/explore` endpoints.

*Endpoints specification:*
- `POST /explore/documents`:
  - Multipart with form parts `file` (binary) and `owner` (text) or query `?owner=`.
  - Deduplication: computes SHA-256 hash. If document with same content hash already exists for this owner, returns existing `ExploreDocument` (status 200 OK) after updating `last_opened_at`.
  - Otherwise parses PDF (via Docling) or Markdown/Text (via TextChunker), embeds chunks via `OllamaEmbeddingClient`, inserts into Db2, and returns 201 Created with `ExploreDocument`.
  - Errors: 400 (missing owner/file or empty file), 415 (unsupported type), 422 (extraction failed or no text), 502 (embedding service error), 500 (database error).
- `GET /explore/documents?owner=<owner>&limit=<limit>`:
  - Returns `List<ExploreDocument>` ordered by `last_opened_at` DESC. Default limit 20 (clamped 1..100).
  - Errors: 400 (owner missing), 500 (database error).
- `GET /explore/documents/{id}?owner=<owner>`:
  - Returns `ExploreDocument` and touches `last_opened_at`.
  - Errors: 400 (owner missing), 403 (owner mismatch), 404 (not found).
- `GET /explore/documents/{id}/file?owner=<owner>`:
  - Streams original raw file with original MIME type and `Content-Disposition: inline; filename="..."`.
  - Errors: 400 (owner missing), 403 (owner mismatch), 404 (not found).
- `GET /explore/documents/{id}/markdown?owner=<owner>`:
  - Returns JSON `{"markdown": "..."}` (`ExploreMarkdownResponse`).
  - Errors: 400 (owner missing), 403 (owner mismatch), 404 (not found).
- `POST /explore/documents/{id}/search`:
  - Request body `{"query": "...", "top_k": 5, "owner": "..."}` (or `?owner=` query parameter).
  - Runs vector search over document chunks and returns `List<ExploreChunkResult>` (`chunk_id`, `document_id`, `chunk_index`, `content`, `headings`, `pages`, `score`). If model changed, auto re-chunks and re-embeds from stored markdown.
  - Errors: 400 (missing query/owner), 403 (owner mismatch), 404 (not found), 502 (embedding error).
- `DELETE /explore/documents/{id}?owner=<owner>`:
  - Deletes document and all its chunks.
  - Returns `{"deleted": true}` (`DeleteExploreDocumentResponse`).
  - Errors: 400 (owner missing), 403 (owner mismatch), 404 (not found).

---

## Sub-Task 3: BFF client and API routes

**Intent:** Expose the explore backend to the browser through Next.js routes that add the logged-in user and use the project's error and i18n conventions.

**Expected Outcomes:**
- `ui/lib/ingestion/client.ts` has typed functions for every explore endpoint.
- `ui/app/api/explore/*` routes read the session, pass the user to the backend and return translated errors.
- A streaming explore chat route retrieves chunks from this document only and streams the answer. It follows the NDJSON pattern of the existing RAG route.
- A text translate route accepts raw text (no document ID) and returns the translation. It respects `LLM_TRANSLATE_MAX_CHARS` and the model override. It is shared by the translation tabs and, later, the Translate tool.

**Todo List:**
- [x] Add client functions and types to `ui/lib/ingestion/client.ts`.
- [x] Add routes under `ui/app/api/explore/` that mirror the backend endpoints, including a file proxy for the original PDF.
- [x] Add the explore chat route. Reuse the prompt, stream and message types in `ui/lib/rag/` where they apply, and ground the answer in this document's chunks.
- [x] Add the text-based translate route. Do not change the existing `/api/documents/[id]/translate`.
- [x] Add error keys to `errors.*` in all five message files.

**Relevant Context:**
- `ui/app/api/chat/rag/route.ts`, `ui/lib/rag/prompts.ts`, `ui/lib/rag/types.ts`
- `ui/app/api/documents/[id]/translate/route.ts`
- `ui/app/api/knowledge-bases/[id]/ingest/route.ts` (multipart handling and user)
- `ui/lib/ingestion/client.ts`, `ui/lib/config.ts`, `ui/auth.ts`

**Status:** [x] done

**Notes for Sub-Task 4+ (what was built):**

Checks: `npm run i18n:check` passes (5 languages, 459 keys each) and `npm run build` passes. `npm run lint` still reports 8 errors and 9 warnings, all in files this sub-task did not touch (`CreateKnowledgeBaseDialog.tsx`, `UploadToKnowledgeBaseDialog.tsx`, `useKnowledgeBases.ts`, `lib/llm/index.ts`, `lib/llm/*.ts` and others). `npx eslint lib/explore app/api/explore lib/ingestion/client.ts` is clean.

Live verification: the `ui` container was rebuilt with `python .\aidemo.py redeploy ui` and the routes were called through `http://localhost:3000` with curl and real LDAP logins (`admin` / `user1`, passwords from `config.ini`; the `ui/README.md` passwords are out of date). No Java code was changed, so the ingestion container was not redeployed.

*Owner:* every route takes the owner from `auth()` (`session.user.name`) via `getSessionOwner()` in `ui/lib/explore/route-helpers.ts`. Any `owner` in the body, query or form is ignored (verified: an upload sent with `owner=user1` while logged in as `admin` was stored for `admin`). The `proxy.ts` middleware already redirects unauthenticated requests to `/login` (307); the in-route `401` (`errors.unauthorized`) is a second line of defence.

*Client* (`ui/lib/ingestion/client.ts`): types `ExploreDocument` (snake_case, same fields as the backend record, `page_count: number | null`) and `ExploreChunkResult`; class `ExploreApiError { status, detail }`; functions `uploadExploreDocument(owner, file)` returns `{ document, created }`, `listExploreDocuments(owner, limit?)`, `getExploreDocument(id, owner)`, `getExploreMarkdown(id, owner)`, `getExploreFile(id, owner)` (raw `Response`), `searchExploreChunks(id, owner, query, topK?)`, `deleteExploreDocument(id, owner)`.

*Routes* (all JSON errors are `{ "error": "<translated text>" }`; the browser sends no owner):

| Route | Request | Success response |
|---|---|---|
| `GET /api/explore/documents?limit=` | `limit` optional positive integer | `200` `ExploreDocument[]`, most recently opened first |
| `POST /api/explore/documents` | `multipart/form-data`, part `file` | `201` new document, `200` same content already stored (no re-processing), body `ExploreDocument` |
| `GET /api/explore/documents/{id}` | | `200` `ExploreDocument` (also updates `last_opened_at`) |
| `DELETE /api/explore/documents/{id}` | | `200` `{ "deleted": true }` |
| `GET /api/explore/documents/{id}/markdown` | | `200` `{ "markdown": string }` |
| `GET /api/explore/documents/{id}/file` | | `200` original bytes with the stored `content-type` and `content-disposition: inline; filename="…"`, `cache-control: private, no-store`. Use it as the PDF viewer URL |
| `POST /api/explore/chat` | `{ documentId, messages, top_k?, model? }` | `200` NDJSON stream (below) |
| `POST /api/explore/translate` | `{ text, targetLanguage, sourceLanguage?, model? }` | `200` `{ "content": string }` |

*Chat route* (`ui/app/api/explore/chat/route.ts`, types in `ui/lib/explore/types.ts`): `messages` are `{ role: "system"|"user"|"assistant", content }` with the new question last (must be `user`). `top_k` defaults to `LLM_RAG_TOP_K_DEFAULT`, clamped to 1..`LLM_RAG_TOP_K_MAX`. `model` is the optional per-request override (the page should send the model from `ModelContext`, as the RAG chat does). Ownership and existence are checked **before** streaming, so a wrong document gives a plain JSON `403`/`404`/`400`/`401`, not a stream. Otherwise the response is `application/x-ndjson`, one JSON object per line:
- `{"event":"step","step":"rewriting"}` (only when the history has more than one user message), then `{"event":"step","step":"searching"}`, then `{"event":"step","step":"generating"}`. Steps carry **no English text**; translate `step` by key in the UI (`rewriting`, `searching`, `generating`).
- `{"event":"sources","sources":[ExploreSource…]}` once, after search. `ExploreSource = { chunk_id, document_id, chunk_index, title (filename), score (cosine distance, lower is closer), snippet, headings: string[], pages: number[] }`. The answer cites sources as `[1]`, `[2]` = 1-based position in this array.
- `{"event":"token","token":"…"}` repeated.
- `{"event":"done","model","provider","documentId"}` at the end.
- `{"event":"error","message":"<translated>","status"?}` on a failure inside the stream (search or LLM); no `done` follows.
The `step`, `token` and `error` event types are reused from `ui/lib/rag/types.ts`; `ExploreSourcesEvent`, `ExploreDoneEvent`, `ExploreStreamEvent` and `encodeExploreEvent` are in `ui/lib/explore/types.ts`. The prompt comes from `buildRewriteMessages` and `buildGroundedMessages` in `ui/lib/rag/prompts.ts`. Verified: first question (steps searching, generating), follow-up question (adds rewriting), tokens and a grounded answer with a `[1]` citation.

*Translate route* (`ui/app/api/explore/translate/route.ts`): `targetLanguage` must pass `isLocale` (`en`, `fi`, `sv`, `no`, `da`); `sourceLanguage` is optional, `"auto"` (default) or a locale code, which the standalone Translate tool (Sub-Task 8) can use. `text` must be non-empty and at most `LLM_TRANSLATE_MAX_CHARS` characters (`0` = unlimited), otherwise `413` with `errors.translateTextTooLarge`. `model` overrides the model like the existing document translate route. `/api/documents/[id]/translate` is unchanged. Translation is one LLM call over the whole text, so a long document can be slow; Sub-Task 7 should show a progress state and support cancelling (abort the fetch).

*Error mapping* (`exploreErrorMessage` in `route-helpers.ts`), all under `errors.*` in the five message files. Backend status to HTTP status and key: `400` `exploreInvalidRequest {error}`, `403` `exploreForbidden`, `404` `documentNotFound` (existing key), `415` `exploreUnsupportedType`, `422` `exploreExtractionFailed {error}`, `502` `exploreEmbeddingFailed {error}`, other `exploreFailed {status, error}` (returned as `500`), backend unreachable `upstreamUnreachable` (`502`). `{error}` is the untranslated backend text shown after the translated prefix. Other new keys: `unauthorized` (401), `exploreLimitInteger`, `exploreFileRequired` (no `file` part, `400`), `exploreDocumentIdRequired`, `exploreLastMessageUser`, `translateTextRequired`, `translateInvalidSourceLanguage`, `translateTextTooLarge {max}`. In the chat stream, a search failure is `errors.searchFailed` with the mapped message as `{error}`. The UI should show `body.error` as returned and never map from the English wording.

*Verified live (through the redeployed UI container):* upload `.md` (201) and again (200, same `document_id`); upload a PDF (201, `page_count: 1`, markdown extracted); list per user (another user sees `[]`); get, markdown, file proxy (correct content type and disposition); wrong user gets `403` on get, file, delete and chat; missing document `404`; bad `limit` `400`; missing file `400`; `.exe` upload `415`; delete (`200`, list empty afterwards); chat streams (first question and follow-up); translate `en`→`fi`, `sv`→`en`, invalid language, empty text, and over-limit text (`413`, Finnish message with the `NEXT_LOCALE=fi` cookie).

*Not verified:* the in-route `401` (the proxy redirects first), the `422` and `502` error paths (no failing Docling or embedding service was provoked), a re-embedding case (`needs_reembedding`), uploads near 100 MB (check the Next.js body-size limit in Sub-Task 5 if large PDFs fail), and the `model` override on the chat and translate routes.

---

## Sub-Task 4: Page shell and sidebar entry

**Intent:** Make "Explore Document" a real, navigable tool and provide the page frame.

**Expected Outcomes:**
- The sidebar shows **Explore Document** as a normal link to `/tools/explore`, highlighted when active. Translate and Speech to Text stay as "Soon" items until their own sub-tasks.
- `/tools/explore` renders a two-pane layout: document tabs on the left, chat on the right. With no document open, it shows a drop zone and a list of recent documents.
- Labels exist in all five languages.

**Todo List:**
- [x] Replace the Upload `DisabledMenuItem` with a `SideNavMenuItem` link. Rename the `sidebar.uploadDocument` key to `sidebar.exploreDocument` in all message files, and leave `knowledgeBases.uploadDocument` alone.
- [x] Create `ui/app/(main)/tools/explore/page.tsx` (and loading/error files if other routes have them).
- [x] Create the explore components in `ui/components/explore/` with an SCSS module that uses Carbon tokens.
- [x] Add an `explore.*` namespace to all message files.

**Relevant Context:**
- `ui/components/layout/AppSidebar.tsx`, `AppSidebar.module.scss`
- `ui/app/(main)/chat/page.tsx` and `ui/components/chat/ChatPage.tsx` (layout reference)
- `ui/messages/*.json`

**Status:** [x] done

**Notes for Sub-Task 5+ (what was built):**

Checks: `npm run i18n:check` passes (5 languages, 474 keys each), `npm run build` passes (`/tools/explore` is listed), `npx eslint components/explore components/layout/AppSidebar.tsx "app/(main)/tools"` is clean. `npm run lint` over the whole project was not re-run (pre-existing failures in untouched files, see Sub-Task 3).

Live verification: `python .\aidemo.py redeploy ui`, then logged in as `admin` with PowerShell `Invoke-WebRequest` (NextAuth csrf + credentials callback) and fetched the server-rendered HTML: `/tools/explore` returns 200 with the `<h1>`, drop zone label, recent-documents empty state and chat empty state; the sidebar link `<a href="/tools/explore">` has `aria-current="page"` and `cds--side-nav__link--current` on `/tools/explore` and neither on `/stats`; Translate and Speech to Text are still the two `aria-disabled` "Soon" items; with the `NEXT_LOCALE=fi` cookie the title, sidebar label and drop zone label are Finnish; unauthenticated `/tools/explore` gives `307` (login redirect). **Not checked:** visual rendering and layout (no browser was used), the drop zone and focus behaviour, narrow-screen stacking, and the dark theme.

*Sidebar:* [`AppSidebar.tsx`](../ui/components/layout/AppSidebar.tsx) has a `SideNavMenuItem as={Link} href="/tools/explore"` (icon `DocumentView`, same `styles.kbItem` markup as the knowledge-base links, active via `isActive("/tools/explore")`). Key `sidebar.exploreDocument` replaced `sidebar.uploadDocument` in all five files. `knowledgeBases.uploadDocument` is untouched. The unused `Upload` icon import was removed.

*Route:* `ui/app/(main)/tools/explore/page.tsx` (server component, renders `<ExplorePage />`) and `error.tsx` (copy of the knowledge-base one, reuses `documents.failedToLoad` and `documents.tryAgain`). No `loading.tsx`: the page has no server-side data fetch, so there is nothing to wait for. The `ModelProvider` and `SessionUserProvider` from `app/(main)/layout.tsx` are available to child components (`useModelSelector`, `useSessionUser`).

*Components* (all `"use client"`, in `ui/components/explore/`, sharing one SCSS module `ExplorePage.module.scss` with Carbon tokens):
- `ExplorePage`: root, no props. Layout: `.page` (column, min-height `calc(100vh - 3rem)`) > `<header>` (h1 `explore.title`, description) and `.body` (flex row, gap `--cds-spacing-05`) > `<section .documentPane>` (flex 1, `min-inline-size: 0`) + `<ExploreChatPanel>` (`<aside .chatPane>`, fixed `26rem`, stacks below the document pane under `65.98rem`). The document pane currently renders `ExploreDropZone disabled` then `ExploreRecentDocuments`.
- `ExploreDropZone({ disabled? })`: Carbon `FileUploaderDropContainer`, `accept` from the exported `EXPLORE_ACCEPTED_EXTENSIONS` (`.pdf`, `.md`, `.txt`), `multiple={false}`, **no `onAddFiles` handler yet**. Shows `dropZoneSoon` when disabled, `dropZoneHint` otherwise. Sub-Task 5 should add an `onFilesSelected` prop, remove `disabled` in `ExplorePage` and the `dropZoneSoon` text (and its key in all five files).
- `ExploreRecentDocuments()`: no props, always shows the empty state (`recentEmpty`). Sub-Task 5 should give it the document list, open and delete callbacks. Do not import types from `@/lib/ingestion/client` into client components without checking it stays server-only; define a client-side type or import type-only.
- `ExploreChatPanel()`: placeholder, no props. Header `chatTitle`, empty state `chatEmpty`, disabled `TextInput` (`id="explore-chat-input"`, label `chatInputLabel` hidden, placeholder `chatInputPlaceholder`) and disabled icon-only Send button (`chatSend`) inside a form whose `onSubmit` only calls `preventDefault()`. Sub-Task 6 replaces the body.
- **There is no tabs component yet.** The spec's "document tabs on the left" appears only once a document is open, so Sub-Task 5 should switch the document pane between (drop zone + recent) and a tabbed viewer (Carbon `Tabs`: Original for PDFs, Content, then translation tabs). The open document ID state belongs in `ExplorePage`, so the chat panel can receive it.
- The Carbon `Content` wrapper in `AppShell` is already a `<main>`, so the page uses `<section>` and `<aside>` rather than another `<main>`.

*i18n keys* (`explore.*`, identical in `en`, `fi`, `sv`, `no`, `da`): `title`, `description`, `documentAriaLabel`, `dropZoneAriaLabel`, `dropZoneLabel`, `dropZoneHint`, `dropZoneSoon`, `recentTitle`, `recentEmpty`, `chatAriaLabel`, `chatTitle`, `chatEmpty`, `chatInputLabel`, `chatInputPlaceholder`, `chatSend`. Add further explore keys to this namespace (for example `explore.tabs.*`, upload progress and error strings) in all five files.

Note: the message files use CRLF line endings. Keep them when editing (`no.json` was briefly LF after an edit and was converted back; `i18n:check` passes).

---

## Sub-Task 5: Open a document, Original and Content tabs

**Intent:** Let the user open a file and read it, with reopening handled transparently.

**Expected Outcomes:**
- Dropping or choosing a file uploads it, shows progress (conversion and embedding), then opens it.
- Uploading a file the user has already processed opens it immediately with no repeated processing.
- A recent-documents list lets the user reopen a document without uploading it again, and delete one.
- PDFs show an **Original** tab (existing PDF viewer) and a **Content** tab (markdown). Markdown and text files show only the **Content** tab.
- Content has copy and download actions.

**Todo List:**
- [x] Build the upload drop zone and progress state, and handle errors (unsupported type, extraction failure, embedding failure).
- [x] Build the recent documents list and delete action.
- [x] Build the Original tab using the existing PDF viewer against the new file route.
- [x] Build the Content tab with a markdown renderer. Check whether the existing document detail view already renders markdown and reuse that component. Only add a dependency if none exists.
- [x] Keep the open document ID in the URL or page state so a browser refresh keeps the document open.

**Relevant Context:**
- `ui/components/documents/PdfViewer.tsx`, `PdfViewerLazy.tsx`, `DocumentDetail.tsx` (tabs and content view)
- `ui/components/knowledge-bases/UploadToKnowledgeBaseDialog.tsx` (upload pattern)
- `plans/pdf-viewer-plan.md`, `plans/content-tab-original-file-plan.md`

**Status:** [x] done

**Notes for Sub-Tasks 6 & 7 (what was built):**

Checks:
- `npm run i18n:check` passes (5 languages: `da`, `en`, `fi`, `no`, `sv`, 492 keys each).
- `npm run build` passes.
- `npx eslint components/explore components/documents/PdfViewer.tsx lib/explore "app/(main)/tools/explore/page.tsx"` is clean (0 errors, 0 warnings).

Live verification:
- Container `aidemo-ui` redeployed (`python .\aidemo.py redeploy ui`).
- Live BFF and SSR flow verified end-to-end via automated test:
  1. Login with credentials (`admin`).
  2. SSR `/tools/explore` returns 200 with title, drop zone and recent documents.
  3. Uploading `.md` returns 201 Created with metadata (`ExploreDocument`) and 1 chunk.
  4. Uploading duplicate `.md` returns 200 OK (deduped, same `document_id`).
  5. `GET /api/explore/documents` returns the document in recent list.
  6. `GET /api/explore/documents/{id}/markdown` returns the stored markdown content.
  7. `GET /api/explore/documents/{id}/file` returns raw file with correct content type (`text/markdown`).
  8. Uploading a PDF document parses via Docling, embeds chunks, and returns 201 Created with `page_count: 1`.
  9. `GET /api/explore/documents/{id}/markdown` returns Docling extracted markdown for the PDF.
  10. `GET /api/explore/documents/{id}/file` returns raw PDF with `application/pdf` content type.
  11. `GET /tools/explore?doc={id}` returns 200 HTML with open document state.
  12. Deleting both documents via `DELETE /api/explore/documents/{id}` returns 200 `{ "deleted": true }`, and subsequent list is empty (`[]`).
- *Note:* Interactive browser/visual rendering was not tested in a headless browser because Playwright browser binaries are not installed in the environment; all server-rendered HTML, BFF routes, and client build type-checks were verified live.

*Components and integration points for Sub-Tasks 6 & 7:*
- `ExplorePage` (`ui/components/explore/ExplorePage.tsx`):
  - Manages `currentDoc` (`ExploreDocument | null`), `recentDocs` (`ExploreDocument[]`), upload and delete dialog states.
  - URL state: `?doc=<id>` query parameter. When a document is opened, `router.push('/tools/explore?doc=' + id)` is called; when closed, `router.push('/tools/explore')`. Refreshing `/tools/explore?doc=<id>` fetches `GET /api/explore/documents/{id}` and restores the open document.
  - Exposes `currentDoc?.document_id` to `ExploreChatPanel` (Sub-Task 6).
- `ExploreDocumentView` (`ui/components/explore/ExploreDocumentView.tsx`):
  - Props: `doc: ExploreDocument`, `onClose: () => void`, `pdfTarget?: PdfTarget | null`, `onClearHighlight?: () => void`, `onMarkdownLoaded?: (markdown: string) => void`.
  - Header: document title, tags (type badge, file size, page count if PDF, chunk count), and a close button (`explore.closeDocument`) returning to the drop zone.
  - Tabs:
    - PDFs show **Original** tab (`PdfViewerLazy` with `fileUrl="/api/explore/documents/{id}/file"`, `target={pdfTarget}`) and **Content** tab (`RagMarkdown`).
    - Markdown / text files show only the **Content** tab.
    - Content tab includes a toolbar with "Copy markdown" (copies to clipboard, shows checkmark feedback) and "Download markdown" (downloads `<name>.md`).
    - Sub-Task 7 can add translation tabs directly into `Tabs` / `TabPanels`.
- `PdfViewer` (`ui/components/documents/PdfViewer.tsx`):
  - Added optional `fileUrl?: string` prop to `PdfViewerProps` with default fallback to `/api/documents/${documentId}/file`. Reused by `ExploreDocumentView` with `/api/explore/documents/${id}/file`.
- `ExploreDropZone` (`ui/components/explore/ExploreDropZone.tsx`):
  - Props: `onFileSelected: (file: File) => void`, `uploading?: boolean`, `error?: string | null`, `onClearError?: () => void`.
  - Uses Carbon `FileUploaderDropContainer`, displays `InlineLoading` with `explore.uploading` during conversion/embedding, and `InlineNotification` upon error.
- `ExploreRecentDocuments` (`ui/components/explore/ExploreRecentDocuments.tsx`):
  - Props: `documents: ExploreDocument[]`, `loading?: boolean`, `onOpenDocument: (doc) => void`, `onDeleteDocument: (doc) => void`.
  - Displays document list with type tag, formatted size, page count, chunk count, formatted last opened date, and a delete action.
- `DeleteExploreDocumentDialog` (`ui/components/explore/DeleteExploreDocumentDialog.tsx`):
  - Danger modal confirming deletion of document and its embeddings.

---

## Sub-Task 6: Chat panel

**Intent:** Let the user ask questions about the open document.

**Expected Outcomes:**
- A chat panel on the explore page streams answers grounded in the open document's chunks.
- Answers show their sources (chunk, page or heading) where available. Clicking a source moves the viewer to it when possible.
- The user's selected model is used, as in the existing chat.
- Conversation state is kept per document in the browser, and stores keys, not translated strings.

**Todo List:**
- [x] Reuse the existing chat hook and message components where practical, or parameterise them for a document-only scope.
- [x] Wire the panel to the explore chat route.
- [x] Render sources and map them to Content tab headings and PDF pages.
- [x] Add suggested prompts (summary, key points) as translated strings.

**Relevant Context:**
- `ui/components/chat/RagChat.tsx`, `ui/components/chat/rag/useRagChat.ts`
- `ui/components/documents/DocumentsWithChat.tsx`
- `ui/lib/context/ModelContext`
- `plans/rag-chat-plan.md`, `plans/preserve-single-document-view-plan.md`

**Status:** [x] done

**Notes for Sub-Tasks 7 & 8 (what was built):**

*Reuse, not a copy.* The explore chat is the existing `RagChat` view and `useRagChat` hook with a document-only scope.
- `useRagChat(persistKey?, endpoint = "rag")` (`ui/components/chat/rag/useRagChat.ts`): `endpoint: "explore"` posts `{ documentId, messages, top_k, model }` to `/api/explore/chat` instead of `/api/chat/rag`. The `model` is the one from `ModelContext`, as before. The NDJSON parsing and message state are shared. Explore `sources` are mapped to `RagSource` (`typed_metadata: {}`, `category`/`slug` empty) so `SourceChips`, `RetrievedContextPanel` and `RagMarkdown` citations work unchanged. In `explore` mode the error text of a failed answer is not written to sessionStorage (it arrives already translated); after a reload the view shows `rag.answerFailed`. The default `"rag"` behaviour is unchanged.
- `RagSource` (`ui/lib/rag/types.ts`) has two new optional fields, `headings?: string[]` and `chunk_index?: number`. `SourcesPanel.tsx` shows explore sources (the ones with `headings`) as "last heading (or `Chunk n`) + `Page n` / `Page a–b`" instead of the document title. `RagChat.tsx` shows `rag.answerFailed` when a failed message has no text. `RagMarkdown.tsx` marks heading lines with `data-md-heading` (used to find them in the Content tab).
- `usePersistentState` (`ui/lib/usePersistentState.ts`) has a new optional 4th argument `serialize` (maps the state to what is written).

*Components:*
- `ExploreChatPanel` (`ui/components/explore/ExploreChatPanel.tsx`): props `{ doc: ExploreDocument | null; onSourceClick?: (source: RagSource) => void }`. With `doc === null` it shows the old disabled empty state. With a document it renders `<ExploreChat key={doc.document_id}>`, which calls `useRagChat(exploreChatPersistKey(id), "explore")` and renders `RagChat` with `scope={{ documentId }}`, `scopeLabel={doc.filename}` and the suggested prompts `explore.suggestedSummary` and `explore.suggestedKeyPoints` (shown while the conversation is empty; clicking one sends it). The `key` gives each document its own hook instance: switching or closing a document aborts a running answer and loads that document's own stored conversation. Loading, streaming (step indicator, skeleton, Stop button), stopped and error states come from the shared view and use `rag.*` keys. The pane has a fixed height (sticky, `calc(100vh - 6rem)`; 32rem when stacked) so a long conversation scrolls inside it.
- Per-document state: `ui/lib/explore/chat-state.ts`. `exploreChatPersistKey(id)` is `explore:doc:<id>`; sessionStorage keys (namespaced per user and wiped on logout) are `<key>:messages`, `:draft`, `:topK`, `:analyze`. Messages hold ids, step codes, sources and the user and model text, no UI strings. `clearExploreChatState(username, id)` is called by `ExplorePage.handleDeleted`.
- Source clicks: `ExplorePage` keeps `navTarget: ExploreNavTarget | null` (type in `ui/lib/explore/types.ts`: `{ documentId, nonce, chunkId, pages, headings, text }`), set by `handleSourceClick` and passed to `ExploreDocumentView` as the `navTarget` prop. The view is now keyed by `document_id`. In the view (handled during render by comparing `nonce`): for a PDF source with pages it selects the **Original** tab and sets the `PdfTarget` (lowest page, `pages`, chunk text to highlight); otherwise it selects the **Content** tab and, once the markdown has rendered, scrolls to and briefly flashes (`.sourceFlash`) the element found by `findContentElement`. That function first matches the first line of the chunk text against paragraphs and list items, and falls back to walking the heading path in order (`[data-md-heading]`).
- **Changed props of `ExploreDocumentView`:** `pdfTarget` and `onClearHighlight` were removed (the view now owns the `PdfTarget` state); `navTarget?: ExploreNavTarget | null` was added; `onMarkdownLoaded` is still there and unused. Sub-Task 7 adds its tabs after the Content tab: use `contentTabIndex` (0 for text and Markdown, 1 for PDF) for index maths, and keep the `[]` (not `false`) trick below for conditional tabs.
- **Bug fixed in Sub-Task 5 code:** for a Markdown or text document, `{docIsPdf && <Tab>}` / `{docIsPdf && <TabPanel>}` left a `false` child, Carbon counts it as a position, so the Content panel had index 1 while the only tab had index 0 and the panel stayed `hidden`: the Content tab was empty in a real browser (invisible to the earlier SSR-only check). Now `docIsPdf ? <Tab> : []` and `docIsPdf ? <TabPanel> : []`. Any conditional tab added in Sub-Task 7 must do the same.
- New keys (all 5 languages, 497 keys each): `explore.suggestedSummary`, `explore.suggestedKeyPoints`, `rag.answerFailed`, `rag.sourceChunk`, `rag.sourcePage`.

*Known limitation, backend (Sub-Task 2): FIXED in `TextChunker`.* Before, `TextChunker` (Markdown and text files) put **every heading seen so far** in each chunk's `headings` and never reset the list, so the "last heading" in a source chip of a `.md` file was not the heading of that chunk. The Content tab navigation never depended on it (it matches the chunk text first).
- *What changed* ([`TextChunker.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/TextChunker.java) only, chunk boundaries unchanged): it keeps a heading stack by markdown level (a heading of level N pops all headings with level >= N, then pushes itself). A chunk's `headings` is the path in effect where the chunk **starts**, including the heading line if the chunk begins with one; last element = nearest heading. A heading in the middle of a chunk does not change that chunk's path, the next chunk gets the new path. Text before the first heading gives `[]`. Pieces of one over-long line share the path in effect at that line.
- *`DoclingChunker` (PDF, Word, etc.): FIXED too.* Before, it appended every heading it saw (`section_header` items and bold `text` items) and never popped, so `headings` was cumulative. Now [`DoclingChunker.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/DoclingChunker.java) (only that file, chunk boundaries unchanged) keeps the same heading stack as `TextChunker`: a heading of level N pops all headings with level >= N, then pushes itself. A chunk's `headings` is the path in effect where the chunk **starts** (including its own heading if it begins with one; last element = nearest heading). Level comes from the `level` field of `section_header` items (1 = top; default 1 if missing). Bold `text` items have no level, so they rank below every section header and only pop other bold text. `title` items are still not treated as headings (unchanged). Callers (`DocumentsResource` generic and typed ingest, `KnowledgeBasesResource`, `ExploreResource`) all just store `headings`; no consumer relied on the cumulative list (UI only joins the list with ` › ` or uses the last element; `findContentElement` walks it in order).
- *Docling limitation:* for **PDFs**, Docling sets `level` = 1 on every `section_header` (checked on a real PDF with H1/H2/H3-sized headings), so a PDF chunk's `headings` is a single element, its nearest heading, not a nested path. Real nesting only comes from formats where Docling reports levels (checked with a `.docx` using Heading 1/2/3 styles: levels 1/2/3 are returned).
- *`collectTexts`: FIXED.* It used to stop at any item with a `text` field and never visit its `children`, so for hierarchical bodies (e.g. `.docx` with Heading styles, where paragraphs, lists and nested headings sit in the `children` of a `section_header`) the content under nested headings was dropped. Now [`DoclingChunker.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/DoclingChunker.java) (only that file) adds the item and then descends into its `children` in document order, with a visited set of `self_ref`s against cycles/double visits. The heading stack and chunk size policy are unchanged. Verified: `mvn -q -o compile` passes; old vs new compiled classes on the real Docling JSON of a generated 6-page PDF gave byte-identical chunks (text, index, headings, pages) at several token budgets, and the deployed service at the default 512 matched the old class exactly; a generated `.docx` (H1/H2/H3, paragraphs, bullets, table) went from one chunk `Alpha Handbook Beta Reference` to all paragraph and list text in order. After `redeploy ingestion`, a generic `POST /documents/ingest?classification=general` of a larger `.docx` gave 3 chunks with paths `[Alpha Handbook]`, `[Alpha Handbook, Alpha Setup, Alpha Setup Network]`, `[Alpha Handbook, Alpha Operations]`; a `.md` via `/explore/documents` is unchanged (`TextChunker` path). Caveats: (1) `.docx` cannot be uploaded to `/explore/documents` (415, only PDF/.md/.txt), so it was checked through the generic ingest. (2) Table cell text was still missing at that point; now FIXED, see the next note. (3) Documents ingested before this fix (`.docx` and other hierarchical documents) were stored with missing content and must be deleted and re-uploaded; there is no migration code.
- *Table cell text: FIXED* (only [`DoclingChunker.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/docling/DoclingChunker.java)). *Shape found* (real Docling JSON, PDF and `.docx`): a table is in `tables[]`, label `table`, no `text`, empty `children`/`captions`; cells are in `data.table_cells[]` (`text`, `start/end_row_offset_idx`, `start/end_col_offset_idx`, `row_span`, `col_span`, `column_header`, `row_header`) and in `data.grid` (rows of cell objects, a spanning cell repeats at each position it covers), plus `data.num_rows`/`num_cols`. `prov` has the page for PDFs and is empty for `.docx`. For long PDF tables Docling returns one table item per page. *Rendering:* `collectTexts` turns a table into one synthetic `table_row` item per non-empty row (from `data.grid`, `table_cells` as fallback; a spanning cell's text is used once at its start; empty cells skipped), cells joined with ` | `, carrying the table's `prov`; rows go through the normal token-budget logic, so long tables split between rows, and keep the heading path in effect. In the chunk text each row is on its own line (`\n` before a row and after the last row); other items are still joined with a space. Chunk size policy unchanged. *Verified:* `mvn -q -o compile`; old vs new compiled chunker on the real Docling JSON of a no-table 4-chapter PDF gave identical output (20 chunks at a 120-word budget), and after `redeploy ingestion` the uploaded copy at the default 512 (8 chunks) was identical to the old class (text, index, headings, pages); a PDF with headings, text, a 4x3 table and text after gave one chunk `Introduction Text before the table about staff members. Staff\nName | Role | City\nAlice | Engineer | Helsinki\n...\nText after the table concluding the section. ...`, `headings` `[Introduction]`, `pages` `[1, 2]` (via `/explore/documents` and `/search`, `top_k` 50); the same table in a `.docx` via generic `POST /documents/ingest?classification=general` gave the same chunk text (`pages` `[]`); a 120-row table over 4 PDF pages was split between rows into 4 chunks in the harness (no row cut). Not verified through the deployed service: the 120-row split and spanning cells (no test file with merged cells). Docling quirk (not changed): in that long PDF it put the last table part after the text that follows the table in `body.children`, so the chunker (which follows body order) shows that text before the last rows. LLM extraction: `extract-text` joins chunks with `\n`, and the BFF cuts at `LLM_EXTRACT_MAX_CHARS` (default 8000), so table text cannot exceed the limit; `LLM_EXTRACT_MAX_CHUNKS` (default 0 = off) splits on `\n`, so with a value above 0 it now counts lines, including table rows, not chunks. Classification uses the first 1000 characters of chunk 0. *Existing documents with tables were ingested without table text; delete and upload them again (no migration code).*

- *Verified (DoclingChunker):* `mvn -q -o compile` passes. After `python .\aidemo.py redeploy ingestion`, a real upload of a generated 6-page PDF (reportlab, H1/H2/H3 headings) to `POST /explore/documents` (owner `bobtest`) and `POST /explore/documents/{id}/search` (`top_k` 50) gave 6 chunks with `headings` `[Alpha Handbook]`, `[Alpha Setup Storage]`, `[Beta Reference]`, `[Beta Limits Memory]` (twice, one section split over two chunks), `[Beta Troubleshooting]`: no longer cumulative. A generic `POST /documents/ingest?classification=general` upload of a hand-built `.docx` still worked (201, chunks listed, `DELETE /documents/{id}` 200). The nested stack was checked by running the compiled `DoclingChunker` in a throwaway Java harness on the real Docling JSON of that `.docx` (body flattened so nested items are reachable; 300-token budget): paths such as `[Alpha Handbook, Alpha Setup, Alpha Setup Network]`, sibling `[Alpha Handbook, Alpha Setup, Alpha Setup Storage]`, pop to `[Alpha Handbook, Alpha Operations]`, jump back to `[Beta Reference]`, `[Beta Reference, Beta Limits, Beta Limits Memory]`. Not verified through the deployed service: nested paths (it cannot produce them because of the `collectTexts` limitation above); bold-text headings (no test file produced them); the UI. Test documents deleted, temp files removed.
- *Existing documents keep the old cumulative headings* (explore and knowledge-base documents ingested before this fix). They are not migrated; delete and upload them again.
- *Verified:* `mvn -q -o compile` passes (the module has no test setup, so no unit test was added). After `python .\aidemo.py redeploy ingestion`, real uploads to `POST /explore/documents` (owner `bobtest`) and `POST /explore/documents/{id}/search` (`top_k` 20) returned the expected `headings` per chunk for a Markdown file with text before the first heading, nested headings (`# Title` > `## A` > `### A1`), a sibling (`## B`), a level jump back up (`# Second`), and a long section split into 3 chunks (all `Second > Long`); a second Markdown file where chunks start with a heading gave `Top`, `Top > Sched`, `Top > Sched > Deep`, `Top > Sib` (sibling pops two levels) and `Back` (jump to level 1); a `.txt` upload still works (1 chunk, `[]`). The test documents were deleted afterwards (list empty).
- *Existing documents keep the old wrong headings.* They are not migrated (no migration code). To fix one, delete it and upload it again: uploading the same file again without deleting returns the old row because of the same-hash dedupe.

*Checks:*
- `npm run i18n:check` passes (5 languages, 497 keys); `npm run build` passes (the `@position-try` CSS parse warning is pre-existing); `npx eslint` on all changed and new files (`components/chat/RagChat.tsx`, `components/chat/rag/*`, `components/explore`, `lib/explore`, `lib/usePersistentState.ts`, `lib/rag/types.ts`) is clean.
- Live API (redeployed `ui`, real logins, a Markdown test document): first question and a follow-up with history stream (`steps` → `sources` with `headings`/`pages`/`chunk_index` → `token`s → `done`); the other user gets `403`, a missing document `404`; `model: "granite-4-1-30b"` is honoured (`done.model` says so), a bogus model gives a streamed `error` event (`502`).
- Real browser (Playwright core driving the installed Microsoft Edge, headless; 21 checks passed): chat disabled without a document; upload; Content tab visible; suggested prompts; Stop button while streaming; answer with citation badges; Sources panel; source click flashes the right element in the Content tab and it is on screen; per-document keys in sessionStorage with step codes only; reload restores the conversation; HTTP error (intercepted `500`) shown, and not stored as text, generic translated message after reload; closing a document returns to the disabled chat; a second (PDF) document starts with an empty conversation, its sources show `Page 1–2`, a source click while on the Content tab selects the Original tab (page input `1`); re-opening the first document restores its own conversation; with `NEXT_LOCALE=fi` the steps, source and settings text are Finnish. The selected model from the header selector reached the request (answers show `gemma-4-31b-it`).
- **Not verified:** the PDF text highlight and page jump visually (only that the Original tab is selected and the page input is `1`; the test PDF has one chunk over pages 1–2); a heading-based fallback in the Content tab (no PDF was converted to a heading-bearing chunk with no pages); dark theme and the stacked narrow layout; the Stop button's effect on a running answer; the Swedish, Norwegian and Danish UI in a browser (`i18n:check` only); `needs_reembedding` and long chats. The test documents were deleted afterwards (API `200`, list empty).

---

## Sub-Task 7: Translation tabs

**Intent:** Let the user read the document in another language without leaving the page.

**Expected Outcomes:**
- The user can add a translation tab for any supported language other than the document's own. Each tab shows the translated markdown with copy and download.
- Translation is on demand, shows a progress state, and is cached in the browser per document and language.
- Files over `LLM_TRANSLATE_MAX_CHARS` give a clear message.

**Todo List:**
- [x] Add a language picker and dynamic tabs. Take the language list from `ui/i18n/config.ts`, never a hardcoded list. Show language names in their own language.
- [x] Call the text-based translate route from Sub-Task 3 with the document's markdown.
- [x] Cache results (store the language code and text only) and handle errors and cancellation.

**Relevant Context:**
- `ui/components/documents/DocumentDetail.tsx` (existing translation UI and caching, lines 212-253)
- `ui/i18n/config.ts`
- `ui/lib/llm/types.ts` (`translate`)

**Status:** [x] done

**Notes for Sub-Task 8 (what was built):**

Checks:
- `npm run i18n:check` passes (5 languages: `da`, `en`, `fi`, `no`, `sv`, 505 keys each).
- `npm run build` passes.
- `npx eslint components/explore lib/explore "app/(main)/tools/explore/page.tsx"` is clean (0 errors, 0 warnings).

Live verification:
- Container `aidemo-ui` redeployed (`python .\aidemo.py redeploy ui`).
- Full live flow tested end-to-end with Microsoft Edge headless (playwright-core):
  1. Login as `admin`.
  2. Upload Markdown document (`.md`): opens with only Content tab (index 0).
  3. Language picker dropdown lists all supported locales from `ui/i18n/config.ts` with native names (`Suomi`, `Svenska`, `Norsk`, `Dansk`, `English`).
  4. Adding Finnish (`fi`) tab: tab is created at index 1 and activated; in-progress skeleton is shown while translating; `/api/explore/translate` is called with `{ text, targetLanguage: "fi", sourceLanguage: "auto", model }`; rendered Finnish markdown is shown with `RagMarkdown`.
  5. Copy and Download buttons in the translation toolbar copy to clipboard and trigger `.md` file download.
  6. Reloading the page (`/tools/explore?doc=<id>`) automatically restores the cached translation tab from sessionStorage without re-fetching.
  7. Closing the translation tab removes the tab and safely resets active tab index to Content tab; closed language reappears in the add-translation picker.
  8. Error handling: intercepted 413 "The text is too large" and 500 responses render translated error message in the tab body with a "Try again" button.
  9. Translation cancellation: in-flight request can be aborted with the "Cancel" button, which cancels the fetch via `AbortController`.
  10. PDF document: opens with Original (index 0) + Content (index 1) tabs; adding translation tab creates index 2; TabList and TabPanels stay strictly in sync with no `false` children.
  11. Localized UI: verified with `NEXT_LOCALE=fi` (Finnish labels: "Sisältö", "Alkuperäinen", "Lisää käännös…", "Sulje asiakirja", etc.).
  12. Switching/deleting documents clears/resets translation tabs and cleans up sessionStorage via `clearExploreTranslationState`.

*Reusable helpers and components for Sub-Task 8 (Standalone Translate tool):*
- Route: `POST /api/explore/translate` takes `{ text: string, targetLanguage: string, sourceLanguage?: "auto" | string, model?: string }` and returns `{ content: string }`.
- Config & Locales: `locales` and `isLocale` in `ui/i18n/config.ts`.
- Model: `useModelSelector` from `@/lib/context/ModelContext` to pass `selectedModel`.
- Error messages: `errors.translateTextRequired`, `errors.translateInvalidSourceLanguage`, `errors.translateMissingLanguage`, `errors.translateTextTooLarge`, `errors.translateFailed`.

*Fix after review: long documents were cut short.* Cause: `POST /api/explore/translate` made one `provider.translate()` call for the whole text, and every provider caps a call at 4096 output tokens and returns the partial text with no error. Reproduced with a 28,828-character Finnish markdown (150 numbered paragraphs, 16 headings): HTTP 200, output stopped mid-sentence at paragraph 84 (83 of 150 paragraphs, 10 of 16 headings). Fix: [`ui/lib/explore/translate-chunks.ts`](../ui/lib/explore/translate-chunks.ts) (`splitForTranslation`, chunks of at most 6000 characters, split at blank lines, a heading stays with the block after it, fenced code blocks stay whole, over-long blocks fall back to lines, then sentences, then a hard split); the route translates the chunks one after another, joins them with a blank line, and stops between chunks if the request is aborted. Verified: a scratch check of the splitter (size limit, no text lost, headings not left at a chunk end, code fence whole, table split by rows, empty input), `npm run build` and eslint on the changed files, and after `redeploy ui` the same 28,828-character text returned 150 of 150 paragraphs and 16 of 16 headings (about 75 s against 38 s before, because it is several calls); a 60-paragraph text (about 11,000 characters) and a 40-paragraph `sv` text also returned all headings. Not verified: a text near `LLM_TRANSLATE_MAX_CHARS` (100,000 characters, many minutes), the browser tab with a long document, and the Cancel button during a multi-chunk translation. The older `/api/documents/[id]/translate` route had the same single-call limit and now uses the same `splitForTranslation` loop; verified after `redeploy ui` by ingesting the same 28,828-character Finnish `.md` through `POST /documents/ingest?classification=general`, translating it through that route (HTTP 200, 150 of 150 paragraphs, 16 of 16 headings, about 77 s) and deleting it (`DELETE /documents/{id}` 200). The regular document page in the browser was not tested.

---

*Fix after review: PDF failed to open (502 on `/api/explore/documents/{id}/file`).* Cause: the file endpoints put the stored filename straight into `Content-Disposition`. Java writes each header character as one byte, so a character outside Latin-1 (here an en dash, U+2013, in the file name `HUS 579-2025 TIETOPYYNTÃ–- Kielimallien ...pdf`; the name on disk already contains `Ã` and `–`) was cut to the control byte `0x13`. That is an invalid header, so the UI container's `fetch` rejected the response and the route returned 502 (`upstreamUnreachable`). The upload and storage were correct (stored name equals the name on disk). Fix: new [`ContentDispositions.java`](../ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/ContentDispositions.java) builds an ASCII-only header (RFC 6266: ASCII fallback `filename` plus percent-encoded UTF-8 `filename*`), used by `ExploreResource.getOriginalFile` (inline) and `DocumentsResource.getDocumentFile` (attachment, same bug). The UI proxy routes were not changed. Verified: `mvn -q -o compile`, `redeploy ingestion`, then the real PDF uploaded through the UI as `admin` returned 201, `/file` through the UI route returned 200 with a valid `%PDF` body of 63,785 bytes and an ASCII header, `/markdown` returned 200; the generic `/api/documents/{id}/file` returned 200 for a name with en dash, curly quotes and `Ö`, and for a plain name; test documents were deleted. Not verified: opening the PDF in the browser viewer, and other characters such as emoji or non-Latin scripts (the same encoding path covers them). The user's own copy of this document in the explore list was no longer present when I looked (not deleted by me), so it has to be uploaded again.

---

## Sub-Task 8: Standalone Translate tool

**Intent:** Provide a quick pasted-text translator that is separate from document exploration.

**Expected Outcomes:**
- The sidebar **Translate** item links to `/tools/translate`.
- The page has a source language selector (auto-detect or chosen), a target language selector and a side-by-side input and output view with copy.
- No file upload and nothing stored.

**Todo List:**
- [x] Create the page and components, reusing the text-based translate route from Sub-Task 3.
- [x] Replace the Translate `DisabledMenuItem` with a link. Leave Speech to Text as "Soon".
- [x] Add `translateTool.*` keys to all five message files.

**Relevant Context:**
- `ui/components/layout/AppSidebar.tsx`
- `ui/app/api/explore/*` translate route from Sub-Task 3
- `ui/lib/llm/types.ts`

**Status:** [x] done

**Notes for Sub-Task 9 (what was built):**

Checks:
- `npm run i18n:check` passes (5 languages: `da`, `en`, `fi`, `no`, `sv`, 529 keys each).
- `npm run build` passes (`/tools/translate` generated).
- `npx eslint components/translate components/layout/AppSidebar.tsx "app/(main)/tools/translate"` is clean (0 errors, 0 warnings).

*Sidebar:*
- [`ui/components/layout/AppSidebar.tsx`](../ui/components/layout/AppSidebar.tsx): replaced `DisabledMenuItem` for Translate with `SideNavMenuItem as={Link} href="/tools/translate"` (icon `Translate`, `styles.kbItem`, active state `isActive("/tools/translate")`, `aria-current="page"`). Speech to Text stays as a disabled "Soon" item. Reused existing `sidebar.translate` key.

*Page and components:*
- Route: [`ui/app/(main)/tools/translate/page.tsx`](../ui/app/(main)/tools/translate/page.tsx) and [`error.tsx`](../ui/app/(main)/tools/translate/error.tsx).
- Component: [`ui/components/translate/TranslatePage.tsx`](../ui/components/translate/TranslatePage.tsx) and styles in [`TranslatePage.module.scss`](../ui/components/translate/TranslatePage.module.scss) using Carbon design tokens.
- Layout & features:
  - Source language selector (Auto-detect or locale from `ui/i18n/config.ts` shown in native name).
  - Target language selector (locales from `ui/i18n/config.ts` shown in native name).
  - Swap languages button (disabled when source is auto-detect; swaps source/target and input/output when present).
  - Side-by-side input and output panes that stack vertically on narrow viewports (`< 65.98rem`).
  - Textarea with character counter.
  - Action buttons: Translate (primary), Cancel (secondary, visible during in-flight translation), Clear (ghost with TrashCan icon).
  - Output pane: rendered with `RagMarkdown` for clean formatted output, copy button (with checkmark confirmation feedback), download `.md` button, error notification with retry button.
  - Zero persistence: no sessionStorage or localStorage used for translation input or output.
  - Model passed from `ModelContext` (`useModelSelector`).

*i18n keys:*
- Added `translateTool.*` namespace (24 keys) across all five message files (`en`, `fi`, `sv`, `no`, `da`) with CRLF line endings.

*Live verification:*
- Redeployed UI container (`python .\aidemo.py redeploy ui`).
- Verified BFF route directly with `POST /api/explore/translate`: auto-source (`auto` -> `fi`), explicit source (`fi` -> `en`), and long text (> 6000 chars, verifying chunking loop across multiple boundaries).
- Verified full interactive browser flow with Microsoft Edge headless (`playwright-core`):
  1. Login as `admin`.
  2. Sidebar Translate link navigation and active state (`aria-current="page"`).
  3. Initial button states (Translate disabled on empty, Clear disabled on empty, Swap disabled on auto-detect).
  4. Character counter updating accurately.
  5. Same-language rejection: disabled Translate button when source === target (non-auto).
  6. Swap button: exchanges source and target.
  7. Translation execution (`fi` -> `en`): loading indicator -> rendered `RagMarkdown` output.
  8. Copy button feedback.
  9. Clear button: resets input and output.
  10. Cancel button: aborts in-flight fetch and displays "Translation cancelled." message.
  11. 413 error handling: intercepted response displays translated error notification with retry button.
  12. Finnish localization: verified with `NEXT_LOCALE=fi` cookie ("Käännä", "Tunnista kieli", "Tyhjennä", etc.).
  13. Responsive layout: panes stack vertically on narrow viewport (500x800).
  14. Storage check: confirmed no translation keys or data written to `sessionStorage` or `localStorage`.
- All temporary scratch files removed.

---

## Sub-Task 9: Validation and documentation

**Intent:** Confirm everything works end to end and meets project rules.

**Expected Outcomes:**
- `npm run i18n:check`, `npm run build` and `npm run lint` pass in `ui/`.
- No hardcoded English strings remain in the new code.
- The backend builds, and the schema is created on a fresh database and on an existing one.
- Manual walkthrough passes: PDF upload, reopen without re-processing, chat with sources, translation tab, Markdown file upload, and the standalone Translate tool.
- Docs are updated.

**Todo List:**
- [x] Run the checks above and search changed files for English literals in JSX and in `aria-label`, `title` and `placeholder` attributes.
- [x] Walk through the manual scenarios, including a user who cannot see another user's document.
- [x] Update `ingestion-openliberty/README.md` and any UI docs for the new endpoints, tables and pages.

**Relevant Context:**
- `AGENTS.md`
- `ui/scripts/check-i18n.mjs`

**Status:** [x] done

**Results note (what was run for real, and what was not):**

*Checks in `ui/`:*
- `npm run i18n:check`: pass (5 languages, 529 keys each). `npm run build`: pass (`/tools/explore` and `/tools/translate` listed).
- `npm run lint`: 8 errors and 9 warnings, **all in files this feature did not touch** (checked against `git status`, none of them is modified or new), so they were left alone: `components/documents/DocumentList.tsx` (`react-hooks/set-state-in-effect`, 2 errors), `components/knowledge-bases/CreateKnowledgeBaseDialog.tsx`, `components/knowledge-bases/UploadToKnowledgeBaseDialog.tsx` and `lib/knowledge-bases/useKnowledgeBases.ts` (1 `set-state-in-effect` error each), `lib/llm/index.ts` (3 `no-require-imports` errors), and 9 unused-argument warnings in `lib/llm/ollama.ts`, `rhai.ts`, `watsonx.ts`. No lint problem in any file of this feature.
- Hardcoded text search over all new and changed UI files (JSX text, `aria-label`, `title`, `placeholder`, `alt`, `label`/`labelText`/`iconDescription`, `new Error(...)`, `toLocale*`, API route error strings, sessionStorage contents): **no violation found, nothing changed**. Remaining English-looking strings are Carbon `kind="..."` variants, `HTTP <status>` fallbacks and browser exception text (e.g. a failed `fetch`), which are always shown under a translated title or prefix (`explore.uploadError`, `explore.contentLoadError`, `translateTool.errorTitle`), the same pattern as the existing dialogs. All dates and numbers use `useFormatter()`. Pre-existing, not changed: `SourcesPanel.tsx` formats the cosine distance with `toFixed(4)` (`.` as the decimal separator in every language).
- Translation spot check: 85 new keys compared with `HEAD`. None is empty. Identical to English in fi/sv/no/da: only `explore.tabOriginal` ("Original", sv/no/da), `explore.chatSend` ("Send", no/da) and `explore.downloadContent` ("Download markdown", da). All are correct words in those languages (the existing da file already uses "Download"), so no change.

*Backend:* `mvn -q -o compile` passes. `python .\aidemo.py redeploy ingestion` against the running (existing) database: `messages.log` shows `EXPLORE_DOCUMENTS`, `EXPLORE_CHUNKS` and their three indexes as `already exists` and `Db2 schema initialization complete.`, no warning or error. `SchemaInit.ensureExploreTables` was read: every step is guarded by `tableExists` or an index lookup (and SQLSTATE 42710 is ignored), so it is idempotent. **Not run:** the fresh-database path (an empty `ragdb`). No scratch Db2 was available and nothing may be reset on the running one; the creation DDL ran once on the running database during Sub-Tasks 1 and 2, but not in this validation.

*Walkthrough* (real requests plus headless Microsoft Edge driven by `playwright-core`, admin and user1 logins, a real 2-page Finnish PDF from `local/`; Docling, Ollama and Db2 live):
- a. **Pass.** PDF upload `201` in 16.5 s (2 pages, 1 chunk); Original and Content tabs (4,445 characters of markdown); refresh keeps the document open via `?doc=`; uploading the same file again returned `200`, the same id, in 97 ms; the recent list showed it.
- b. **Pass.** Grounded answer with `[1]` badges in about 4 s; a follow-up question was answered; expanding **Sources (1)** shows `Chunk 1 Page 1–2`, and clicking it while on the Content tab selected the Original tab, page 1, with the text highlighted and a "Clear highlight" link. (My first script run reported a failure only because it did not expand the collapsed Sources panel.)
- c. **Pass.** Adding English created a tab and showed the translation (4,726 characters); after a reload the tab came back from the cache with 0 calls to `/api/explore/translate`; closing the tab removed it.
- d. **Pass.** A `.md` file gives only a Content tab, the content renders, and the chat answered "Tuesday, 03:00 UTC" from the file.
- e. **Pass.** `/tools/translate`: Translate disabled when empty; `fi` to `en` translated; same source and target disables Translate; Cancel during a 26,350-character translation aborted the request (`ERR_ABORTED`), showed "Translation cancelled." and the UI was usable again; nothing in sessionStorage or localStorage. Note: the cancel message is shown in the red error box titled "Translation failed", which reads slightly odd for a user-initiated cancel (as designed in Sub-Task 8, not changed).
- f. **Pass.** user1's upload was not in admin's list; admin got `403` ("You do not have access to this document.") on `GET /api/explore/documents/{id}`, `/file`, `/markdown`, `POST /api/explore/chat` and `DELETE`; the document was still there for user1 afterwards; admin opening `?doc=<foreign id>` showed nothing and fell back to `/tools/explore`; unauthenticated requests to all six API routes and both pages got `307` to `/login`.
- g. **Pass.** Deleting through the dialog returned `200`, removed the row, and removed the `:messages`, `:draft` and `:trans:<lang>` sessionStorage keys of that document; a later `GET` returned `404`.
- h. **Pass with remarks.** No horizontal overflow at 600 px or in dark theme; dark theme text and pills are readable; at 600 px the document pane stacks above the chat and the Translate panes stack, with the buttons wrapping to a second row. Swedish, Norwegian and Danish: sidebar, titles, tabs, chat texts, aria labels and placeholders are in the right language and no raw message key appears on either page (`NEXT_LOCALE` = `sv`, `no`, `da`). Remarks, **not fixed** (visual, not a project-rule violation, and they follow the project's existing styling convention): (1) every `var(--cds-spacing-*)` in the new SCSS modules, like in the existing modules, computes to nothing in this build (`--cds-spacing-03` is empty on the elements and `padding` of `.header` computes to `0px`), so gaps and padding are missing; most visible as the document meta row running together (`PDF 62.3 KB2 pages1 chunk`, same in sv/no/da) and the character counter touching the "Translation" header. (2) `className="cds--productive-heading-0N"` has no effect here, so the headings render at the browser/Carbon default (the page `h1` is 42 px, weight 300), which looks large next to the body text. Both come from global CSS that the older pages share; a fix would be global (emit the spacing tokens, or use the `cds--type-*` classes) and was left out of this validation. Not done: a check of the dark theme on the Original/Content/translation tabs beyond the Original tab.
- Cleanup: all test documents were deleted through the explore API. The before and after lists match (admin 0 and 0, user1 5 and 5 with identical ids; user1's 5 existing documents were never touched). The scratch folder `tmp-validate/` was deleted.

*Not verified:* the fresh-database schema creation; `needs_reembedding`; uploads near 100 MB; the `422` and `502` upload error paths; a text near `LLM_TRANSLATE_MAX_CHARS`; the heading-based fallback of source navigation in the Content tab; a PDF where Docling returns nested headings. Docs: `ingestion-openliberty/README.md` got an "Explore Document" section (tables, owner scoping, dedupe, supported types, status codes, `Content-Disposition`, backup note) and the schema list; `ui/README.md` got the two tools, the BFF routes and message namespaces, the supported-language line (it listed only en, fi, sv) and the architecture list. `ui/README.md` still lists outdated demo credentials (`STRONGpassw0rd`, `passw0rd`; `config.ini` has different ones); left alone as instructed.

**Styling fix after Sub-Task 9 (remarks (1) and (2) above):**
- *Cause:* `ui/app/carbon.css` (pre-built by `build-carbon-css.mjs`, see `next.config.ts`) defines `--cds-spacing-01..13` only on `.cds--guidebanner` and `.cds--chart-holder`, not on `:root` or the theme classes. Colour tokens (`--cds-layer-01`, `--cds-text-primary`, `--cds-border-subtle`) are defined on the `cds--white`/`cds--g100` theme root, so they work. The type classes (`cds--productive-heading-0N`, `cds--body-short-01`) are not in `carbon.css` either, so headings and text fall back to browser defaults (`h1` 42 px, weight 300).
- *Files changed (SCSS only; no TSX, no i18n, no `globals.scss`):* `ui/components/explore/ExplorePage.module.scss`, `ui/components/translate/TranslatePage.module.scss`, `ui/components/documents/DocumentCard.module.scss`. Every `var(--cds-spacing-NN)` is now the fixed rem value of Carbon's spacing scale. Page `h1` is 2rem/400/2.5rem, section heading, document title and chat title 1.25rem/400/1.75rem, set through element selectors (`.header h1`, `.chatHeader h2`) and the existing heading classes; description, hint and chat empty text are 0.875rem. The drop zone's `.cds--file-browse-btn` label (Carbon `max-inline-size: 20rem`) now fills the pane and its `.cds--file__drop-container` centres the label with `padding: 2rem 1.5rem`.
- *Chat pane overflow:* it did **not** overflow. At 1920, 1280 and 600 px `scrollWidth` equalled `innerWidth` and the pane's right edge was inside the viewport (416 px wide, right edge 1224/1864 after; 440 px at 600 px), so no change was needed; the clipped look in the reported screenshot is most likely the missing padding (and possibly a cropped screenshot).
- *Verified (real):* `npm run build` passes; `python .\aidemo.py redeploy ui`; headless Edge with `playwright-core`, logged in as user1, white and g100 theme at 1920, 1280 and 600 px, before and after screenshots of `/tools/explore` (empty state with recent list, md document with Content tab and a short chat, PDF Original and Content tabs, translation tab), `/tools/translate` (empty; a result was seen in g100 at 1280) and `/knowledge-bases/building-inspection` (DocumentCard grid). Computed values after: `h1` 32 px/400, recent meta gap 8 px, drop zone 480 px wide at 1280 and 1120 px at 1920, padding `32px 24px`. Test documents (`style-test.pdf`, `style-test.md`) were deleted through the explore API; the explore, `/api/documents` and knowledge-base lists match the lists from before; scratch folder deleted.
- *Not verified:* every combination of screenshots was captured but not each one was opened (about 12 were viewed); the white-theme Translate result and the Translate page at 600 px after a translation; Swedish/Finnish/Norwegian/Danish after the fix.
- *Still using the undefined variables (not changed):* `ui/app/login/login.module.scss` (7), `ui/components/documents/DocumentDetail.module.scss` (11), `ui/components/documents/DocumentList.module.scss` (8), `ui/components/layout/AppSidebar.module.scss` (12), `ui/components/layout/Header.module.scss` (10). Still using the missing type classes (`cds--productive-heading-0N`, `cds--body-short-01`): charts cards, `DocumentDetail`, `DocumentsWithChat`, `SystemPage`, `ChatPage`, login, and others. A global fix would be to emit the spacing tokens in `globals.scss` (not done, as instructed). Also seen, unchanged: headings inside rendered Markdown (`RagMarkdown`) look like plain text lines, and at 600 px the content column keeps a left offset of about 80 px.



---

## Deferred: Speech to Text

Not part of this plan. Before planning it, decide where transcription comes from. Today only `OpenAIProvider.transcribe()` ([`ui/lib/llm/openai.ts`](../ui/lib/llm/openai.ts:149)) is implemented. Ollama and `rhai` throw, and watsonx has a placeholder. The sidebar item stays "Soon".
