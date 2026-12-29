# KB Home Page Performance Plan

## Overview

**Goal:** Reduce the latency users notice when the Knowledge Base (KB) home page loads its document tiles.

**Root cause:** Every page load executes a `GROUP BY` on two `JSON_VALUE(METADATA, …)` expressions over the entire `DOCUMENT_CHUNKS` table. `METADATA` is a `CLOB(64K)` column — Db2 must parse the JSON blob for every chunk row before it can group or filter. There is no index that can accelerate this. The KB home page always passes a `category` filter, but because the filter is applied on the derived table _after_ the GROUP BY, Db2 cannot prune rows before scanning.

**Approach:** Four changes in priority order:

1. Add real stored columns (`CATEGORY`, `FILENAME`) to `DOCUMENT_CHUNKS`, create an index on `CATEGORY`, backfill existing rows on startup, and keep new inserts populated.
2. Rewrite `listDocuments()` to GROUP BY and filter using those stored columns instead of `JSON_VALUE` expressions.
3. Raise `minPoolSize` in `server.xml` to eliminate the JDBC cold-start penalty.
4. Collapse the two sequential DB round-trips (main query + typed-metadata query) into a single JOIN query.

**Non-goals:** Backend pagination, client-side filter changes, UI restructuring.

---

## Sub-Tasks

---

### Sub-Task 1 — Add stored CATEGORY and FILENAME columns to DOCUMENT_CHUNKS

**Status:** [x] done

**Intent**  
Add two new columns — `CATEGORY VARCHAR(128)` and `FILENAME VARCHAR(512)` — directly to `DOCUMENT_CHUNKS`. These duplicate values already stored inside the `METADATA` JSON blob, but as first-class indexed columns that Db2 can use in a GROUP BY and WHERE clause without parsing JSON.

Because existing rows already have this data inside `METADATA`, the startup migration must backfill the new columns from `JSON_VALUE(METADATA, '$.category')` and `JSON_VALUE(METADATA, '$.filename')` in a single UPDATE statement. This one-time update runs on every startup but is gated by `WHERE CATEGORY IS NULL` so it only touches rows that need it.

**Expected Outcomes**
- `DOCUMENT_CHUNKS` has two new nullable columns `CATEGORY` and `FILENAME`.
- An index `DOCUMENT_CHUNKS_CATEGORY_IDX` on `CATEGORY` exists in Db2.
- All existing rows have `CATEGORY` and `FILENAME` populated (NULL only if the JSON value was absent).
- All new chunk inserts populate `CATEGORY` and `FILENAME` at write time.
- Schema init is idempotent: re-running on a fresh or already-migrated schema produces no error.

**Todo List**
1. In `SchemaInit.java`, add method `ensureCategoryFilenameColumns(conn)`:
   - Use `DatabaseMetaData.getColumns()` to check whether `CATEGORY` and `FILENAME` already exist on `DOCUMENT_CHUNKS`.
   - If `CATEGORY` is missing, execute `ALTER TABLE DOCUMENT_CHUNKS ADD COLUMN CATEGORY VARCHAR(128)`.
   - If `FILENAME` is missing, execute `ALTER TABLE DOCUMENT_CHUNKS ADD COLUMN FILENAME VARCHAR(512)`.
   - After adding (or if columns already exist), run a single backfill UPDATE:
     `UPDATE DOCUMENT_CHUNKS SET CATEGORY = JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)), FILENAME = JSON_VALUE(METADATA, '$.filename' RETURNING VARCHAR(512)) WHERE CATEGORY IS NULL`
2. In `SchemaInit.java`, add method `ensureCategoryIndex(conn)`:
   - Check whether `DOCUMENT_CHUNKS_CATEGORY_IDX` exists (same pattern as the existing `ensureIndex` method at line 101).
   - If missing, execute `CREATE INDEX DOCUMENT_CHUNKS_CATEGORY_IDX ON DOCUMENT_CHUNKS (CATEGORY)`.
3. Wire both new methods into the startup sequence in `SchemaInit.java`, called after the existing `ensureIndex(conn)` call.
4. Update the `INSERT_CHUNK` stored procedure in `SchemaInit.ensureProcedure()` to accept two new parameters `p_category VARCHAR(128)` and `p_filename VARCHAR(512)` and include them in the INSERT column list.
5. Update the `INSERT_CHUNK` stored procedure definition in `Db2TransferCli.java` (line 791) to match the new signature — this CLI re-creates the procedure from scratch on schema reset, so it must stay in sync.
6. In `Db2Store.insertChunks()` (line 181), update the `{call INSERT_CHUNK(?,?,?,?,?)}` call to `{call INSERT_CHUNK(?,?,?,?,?,?,?)}` (7 params), extract `category` and `filename` from `chunk.metadata()`, and pass them as parameters 6 and 7.

**Relevant Context**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/SchemaInit.java` — `ensureIndex()` at line 101 for the idempotent index creation pattern; `ensureProcedure()` at line 131 for the stored procedure definition.
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java` — `insertChunks()` at line 176 for the call site.
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2TransferCli.java` — line 791 for the second copy of the stored procedure definition that must also be updated.

---

### Sub-Task 2 — Rewrite listDocuments() to use stored columns

**Status:** [x] done

**Intent**  
Replace the `JSON_VALUE` expressions in the GROUP BY and WHERE clause of the `listDocuments()` query with the new plain `CATEGORY` and `FILENAME` columns. Push the category filter _inside_ the inner SELECT so Db2 can use `DOCUMENT_CHUNKS_CATEGORY_IDX` to filter rows before aggregation, rather than grouping everything first and filtering on the derived table.

**Expected Outcomes**
- `Db2Store.listDocuments()` groups by plain `DOCUMENT_ID, CATEGORY, FILENAME` columns.
- When a category is provided, the `WHERE CATEGORY = ?` clause is inside the inner SELECT, allowing index-seek before aggregation.
- Behaviour is unchanged for callers: same return type, same `enrichDocumentSummaries()` call follows.

**Todo List**
1. In `Db2Store.listDocuments()` (line 751), replace the inner SELECT's GROUP BY and SELECT list:
   - Replace `JSON_VALUE(METADATA, '$.filename' RETURNING VARCHAR(512)) AS filename` with `FILENAME AS filename`.
   - Replace `JSON_VALUE(METADATA, '$.category' RETURNING VARCHAR(128)) AS category` with `CATEGORY AS category`.
   - Update the GROUP BY to `GROUP BY DOCUMENT_ID, CATEGORY, FILENAME`.
2. Move the WHERE clause into the inner SELECT (before GROUP BY): `WHERE CATEGORY = ?` when a category is provided, so the filter is applied to the base table rows — not to the derived table alias.
3. Remove the outer `WHERE doc.category = ?` clause from the derived-table query (no longer needed).
4. The `enrichDocumentSummaries()` call at line 803 remains unchanged.

**Relevant Context**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java` lines 745–805.
- Sub-Task 1 must be complete before this sub-task is implemented.

---

### Sub-Task 3 — Raise minPoolSize in server.xml

**Status:** [x] done

**Intent**  
The JDBC connection pool is currently configured with `minPoolSize="1"`. After Liberty has been idle, the first request may find the pool empty and must open a fresh TCP connection to Db2, adding 200–500 ms to that first request. Raising the minimum to 3 keeps warm connections ready without wasting resources.

**Expected Outcomes**
- `server.xml` has `minPoolSize="3"`.
- Cold-start latency for the first KB page load after an idle period is reduced.

**Todo List**
1. In `ingestion-openliberty/src/main/liberty/config/server.xml` line 38, change `minPoolSize="1"` to `minPoolSize="3"`.

**Relevant Context**
- `ingestion-openliberty/src/main/liberty/config/server.xml` line 38.

---

### Sub-Task 4 — Collapse metadata enrichment into a single JOIN query

**Status:** [x] done

**Intent**  
Currently `listDocuments()` makes two sequential DB calls per page load: one for the chunk summary and one for typed metadata (title, summary, domain fields). When a specific built-in category is provided — which is always the case from the KB home page — these two calls can be collapsed into a single query by LEFT JOINing the appropriate typed table directly into the main query.

**Expected Outcomes**
- When a known built-in category is requested, `listDocuments()` executes a single query that returns `TITLE`, `SUMMARY`, and all domain-specific fields alongside the chunk aggregation.
- The `enrichDocumentSummaries()` / `fetchTypedMetadataForCategory()` post-processing loop is bypassed for built-in categories.
- For the `custom` category and for the no-category case, the existing enrichment path is retained as a fallback.
- Response shape (`DocumentSummaryResponse`) is unchanged.

**Todo List**
1. For each built-in category string (`building_inspection`, `doctor_visit`, `project_update`, `social_services_visit`, `traffic_incident`), add a JOIN variant of the main query that LEFT JOINs the appropriate typed table (e.g. `DOC_BUILDING_INSPECTION b ON doc.DOCUMENT_ID = b.DOCUMENT_ID`) and selects `b.TITLE, b.SUMMARY` plus all domain-specific fields.
2. In `Db2Store.listDocuments()`, switch on the category value: if it matches a built-in category, run the JOIN query and build the enriched `DocumentSummary` list directly from the ResultSet (populating `title`, `summary`, and `typedMetadata` in one pass). Skip the call to `enrichDocumentSummaries()` for these cases.
3. For `custom` category and the no-category case (`category == null`), keep the existing two-query path (call `listDocuments` base query then `enrichDocumentSummaries`).
4. Extract a helper method `buildTypedMetaMap(String category, ResultSet rs)` (or reuse the existing `mapTypedRow`) to avoid duplicating result-set mapping logic.
5. `DocumentSummaryResponse` mapping in `DocumentsResource.java` lines 616–629 remains unchanged.

**Relevant Context**
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2Store.java` lines 745–1052 — `listDocuments()`, `enrichDocumentSummaries()`, `fetchTypedMetadataForCategory()`, `mapTypedRow()`.
- `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/resource/DocumentsResource.java` lines 616–629 — response mapping.
- Sub-Tasks 1 and 2 must be complete first so the JOIN query uses the stored `CATEGORY` column for its WHERE clause.
