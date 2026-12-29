# Ingestion API Extension Plan

## Top-Level Overview

Extend the existing Document Ingestion API with three capabilities:

1. **Chunk listing** — list all chunks for a given document, returning full metadata per chunk.
2. **Chunk metadata detail** — retrieve the full metadata for a single chunk by its chunk ID.
3. **Search endpoints** — three dedicated endpoints covering semantic (vector) search, keyword (LIKE) search, and a hybrid endpoint that combines both with an optional category filter.

The name **Ingestion API** is kept as-is; the new endpoints are additive and do not change existing behaviour.

### Scope boundaries
- No changes to the ingestion pipeline, embedding pipeline, or classification logic.
- No new dependencies added (search uses `ibm_db` raw SQL; no Db2 Text Search / Net Search Extender — not available in the Community Edition Docker image by default).
- Keyword search uses `CONTENT LIKE '%term%'` — straightforward, zero-setup, works on all Db2 editions. Adequate for the lab/demo scale this project targets.
- Vector (semantic) search uses `VECTOR_DISTANCE` (or equivalent Db2 11.5.9+ vector function) with a `TOP N` / `FETCH FIRST N ROWS` limit.
- Hybrid search combines both result sets: intersection by default (`AND`), union optional via `?mode=or` query parameter.
- Category filter is the only supported filter for now (matches `metadata->category` JSON value).

---

## Sub-Tasks

---

### Sub-Task 1 — Chunk listing and chunk metadata endpoints

**Intent**  
Expose the per-chunk data that already exists in the `DOCUMENTS` table. Consumers need to inspect what was extracted and stored for a given document — both as a list and as individual chunk detail.

**Expected Outcomes**
- `GET /documents/{document_id}/chunks` returns a paginated list of chunk summaries (chunk ID, chunk_index, pages, headings, content preview, created_at).
- `GET /documents/{document_id}/chunks/{chunk_id}` returns the full metadata object for a single chunk (all metadata fields + full content text, no embedding).
- Both endpoints return `404` when the `document_id` does not exist.

**Todo List**
1. Add `ChunkSummaryResponse` and `ChunkDetailResponse` Pydantic models to `ingestion/models.py`.
2. Add `list_chunks(document_id)` and `get_chunk(document_id, chunk_id)` methods to `VectorStore` ABC in `ingestion/db/base.py`.
3. Implement both methods in `Db2Store` (`ingestion/db/db2.py`):
   - `list_chunks`: `SELECT ID, METADATA, CREATED_AT FROM DOCUMENTS WHERE DOCUMENT_ID = ? ORDER BY JSON_VALUE(METADATA, '$.chunk_index') ASC`
   - `get_chunk`: `SELECT ID, CONTENT, METADATA, CREATED_AT FROM DOCUMENTS WHERE DOCUMENT_ID = ? AND ID = ?`
4. Add the two route handlers to `ingestion/routers/documents.py` under the `documents` tag.
5. Confirm 404 is raised when no rows are returned.

**Relevant Context**
- Existing pattern: `list_documents()` in `ingestion/db/db2.py` uses `JSON_VALUE(METADATA, '$.filename')` — same pattern applies here.
- `ID` column is the chunk-level UUID; `DOCUMENT_ID` groups chunks.
- `METADATA` JSON shape: `{ filename, category, chunk_index, headings, pages }`.
- Response must NOT include the embedding vector (large, not useful to callers).

**Status:** `[ ] pending`

---

### Sub-Task 2 — Semantic (vector) search endpoint

**Intent**  
Allow callers to find the most semantically similar chunks to a natural-language query using vector distance. This is the primary RAG retrieval path.

**Expected Outcomes**
- `POST /search/semantic` accepts `{ "query": "...", "top_k": 5, "category": null }` in the request body.
- The service embeds the query text using the existing `EmbeddingProvider`, then queries Db2 with vector distance.
- Returns a ranked list of `SearchResultItem` objects: chunk ID, document_id, score, content, full metadata.
- Optional `category` field filters results to chunks whose metadata category matches.
- `top_k` defaults to 5, max 50.

**Todo List**
1. Add `SemanticSearchRequest` and `SearchResultItem` Pydantic models to `ingestion/models.py`.
2. Add `semantic_search(embedding, top_k, category)` method to `VectorStore` ABC in `ingestion/db/base.py`.
3. Implement `semantic_search` in `Db2Store`:
   - Embed the query via `EmbeddingProvider` (in the router, before calling the store).
   - SQL: `SELECT ID, DOCUMENT_ID, CONTENT, METADATA, VECTOR_DISTANCE(EMBEDDING, VECTOR(?, 4096, FLOAT32)) AS SCORE FROM DOCUMENTS [WHERE JSON_VALUE(METADATA,'$.category') = ?] ORDER BY SCORE ASC FETCH FIRST ? ROWS ONLY`
   - The embedding parameter is passed as the same `[-0.1, 0.2, ...]` string format already used by `INSERT_CHUNK`.
4. Create `ingestion/routers/search.py` with the `POST /search/semantic` route; inject the embedding provider and vector store via `request.app.state`.
5. Register the new router in `ingestion/main.py`.

**Relevant Context**
- `EmbeddingProvider.embed(texts)` returns `list[list[float]]` — pass a single-element list and take index `[0]`.
- The existing `INSERT_CHUNK` procedure casts the embedding string with `VECTOR(p_embedding, 4096, FLOAT32)` — the same cast applies in the search query.
- `EMBEDDING_DIMENSION` is read from `Settings` — use it rather than hardcoding `4096`.
- `VECTOR_DISTANCE` returns a distance (lower = more similar for cosine/L2). Check actual Db2 11.5 vector function name — it may be `VECTOR_DISTANCE` or `AI_SIMILARITY` depending on the fix pack. Read `ingestion/db/db2.py` before implementing.
- Providers are stored on `app.state` (see `main.py` lifespan).

**Status:** `[ ] pending`

---

### Sub-Task 3 — Keyword (full-text) search endpoint

**Intent**  
Allow callers to search chunk content by keyword using SQL `LIKE`. No external text-search engine is required, making this work on all Db2 editions including the Community Edition Docker image.

**Expected Outcomes**
- `POST /search/keyword` accepts `{ "query": "...", "top_k": 20, "category": null }` in the request body.
- Returns a list of `SearchResultItem` objects (same schema as semantic search, `score` field is `null` or omitted).
- `query` is split into terms; all terms must appear in CONTENT (`AND` logic by default); a `?mode=or` query parameter switches to any-term (`OR`) matching.
- Optional `category` filter narrows results to a specific category.

**Todo List**
1. Add `KeywordSearchRequest` Pydantic model to `ingestion/models.py` (reuse `SearchResultItem` from Sub-Task 2).
2. Add `keyword_search(terms, top_k, category, mode)` method to `VectorStore` ABC in `ingestion/db/base.py`.
3. Implement `keyword_search` in `Db2Store`:
   - Split `query` string into terms on whitespace.
   - Build a dynamic `WHERE` clause: `CONTENT LIKE '%term1%' AND/OR CONTENT LIKE '%term2%'` depending on `mode`.
   - Add `AND JSON_VALUE(METADATA,'$.category') = ?` if category is supplied.
   - Use `?` placeholders; pass term values as `%term%` bind parameters.
   - Apply `FETCH FIRST ? ROWS ONLY`.
4. Add `POST /search/keyword` route to `ingestion/routers/search.py` (created in Sub-Task 2).

**Relevant Context**
- `LIKE` on a CLOB column is a full-scan residual predicate — acceptable at lab scale; document this limitation in the endpoint description.
- No stemming or ranking with `LIKE`; results are unordered (or optionally ordered by `CREATED_AT DESC`).
- Reuse `SearchResultItem` response model from Sub-Task 2.

**Status:** `[ ] pending`

---

### Sub-Task 4 — Hybrid search endpoint

**Intent**  
Provide a single endpoint that runs both semantic and keyword search and merges results. Intersection (`AND`, default) returns only chunks that appear in both result sets — high precision. Union (`OR`) returns the combined set — higher recall.

**Expected Outcomes**
- `POST /search/hybrid` accepts `{ "query": "...", "top_k": 10, "category": null, "mode": "and" }`.
- `mode` is `"and"` (default) or `"or"`.
- `"and"` mode: returns only chunk IDs present in both the semantic top-k and keyword result sets, ordered by semantic score.
- `"or"` mode: returns the union of both sets; semantic-matched chunks first (with score), keyword-only chunks appended (score null), deduplicated by chunk ID.
- Returns the same `SearchResultItem` schema.

**Todo List**
1. Add `HybridSearchRequest` Pydantic model to `ingestion/models.py`.
2. The hybrid logic lives in the router (not the store) — call `semantic_search` and `keyword_search` as separate store methods, then merge in Python:
   - Collect semantic results as `dict[chunk_id → SearchResultItem]`.
   - Collect keyword result chunk IDs as a set.
   - `AND`: filter semantic results to only those whose ID appears in keyword set.
   - `OR`: semantic results first, then keyword results whose ID is not already in semantic set (score set to null).
3. Add `POST /search/hybrid` route to `ingestion/routers/search.py`.
4. `top_k` for internal sub-calls: use `top_k * 3` for semantic and `top_k * 3` for keyword to give the merge step enough candidates, then trim to `top_k` after merging.

**Relevant Context**
- No new DB methods needed — this sub-task depends on Sub-Tasks 2 and 3 being complete.
- `mode` parameter on the hybrid endpoint is separate from the `mode` parameter on the keyword endpoint — do not confuse them.
- `SearchResultItem.score` should be typed `float | None` to accommodate keyword-only results in OR mode.

**Status:** `[ ] pending`

---

## Dependency Order

```
Sub-Task 1  (chunks listing/detail)   — independent
Sub-Task 2  (semantic search)         — independent
Sub-Task 3  (keyword search)          — independent, shares router file with Sub-Task 2
Sub-Task 4  (hybrid search)           — depends on Sub-Tasks 2 and 3
```

Recommended implementation order: **1 → 2 → 3 → 4**.

---

## New Endpoints Summary

| Method | Path | Description |
|--------|------|-------------|
| GET | `/documents/{document_id}/chunks` | List all chunks for a document |
| GET | `/documents/{document_id}/chunks/{chunk_id}` | Full metadata for a single chunk |
| POST | `/search/semantic` | Vector similarity search |
| POST | `/search/keyword` | Keyword LIKE search (`AND` default, `?mode=or`) |
| POST | `/search/hybrid` | Hybrid: semantic ∩/∪ keyword (`mode` body param) |

---

## API Name

**Document Ingestion API** is kept. The `info.title` in the OpenAPI spec may optionally be updated to **Document Ingestion & Search API** to better reflect the extended scope, but this is cosmetic and not a code change.
