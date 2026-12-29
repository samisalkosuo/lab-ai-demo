# Plan: Migrate Ingestion API from pgvector to Db2

## Overview

Replace the pgvector/PostgreSQL backend in the ingestion API with IBM Db2 Community Edition.
The goal is to run Db2 as a fresh container (no pre-configuration required) and have the app
handle all DB setup on startup — exactly as it did for pgvector.

pgvector code is removed entirely. The existing `ingestion/` directory is reused; no new
top-level directory is needed. The existing VectorStore abstraction (`db/base.py`) and
pluggable-provider pattern are preserved, so only the DB layer changes.

Scope:
- Db2 container startup command + required environment variables
- Verify `ibm_db` pip install brings its own binary driver (no separate SDK install)
- Replace `ingestion/ingestion/db/pgvector.py` with `ingestion/ingestion/db/db2.py`
- Update config, dependencies, Dockerfile, `.env.example`, and README

---

## Sub-Task 1: Db2 Community Edition container setup

**Intent**
Document the exact `docker`/`podman` command to start a fresh Db2 Community Edition container,
and enumerate every environment variable the image supports. This becomes the reference for
developers and for the app's own connection config.

**Expected Outcomes**
- A `local/db2-start.sh` script (or equivalent README section) with the start command
- A table of Db2 image environment variables (DB2INSTANCE, DB2INST1_PASSWORD, DBNAME, etc.)
- The default port (50000) and required `--privileged` / ulimit flags documented

**Todo List**
1. Research the official `icr.io/db2_community/db2` image environment variables and required
   Docker flags (`--privileged`, `--ulimit`, volume mount path `/database`).
2. Write `local/db2-start.sh` with `podman run` command covering: image, port mapping (50000),
   volume for data persistence, all required env vars, and health-check note.
3. Add a matching entry in `local/notes.md` (or a dedicated `local/db2.md`) describing
   prerequisites and the first-start behaviour (Db2 takes ~60 s to initialise on first boot).

**Relevant Context**
- Existing reference: `local/notes.md` (active file)
- Pattern to follow: pgvector start command already in `ingestion/README.md`

**Status** [ ] pending

---

## Sub-Task 2: Verify ibm_db binary driver packaging

**Intent**
Confirm that `pip install ibm_db` on the base image (`python:3.14` Debian) installs the Db2
CLI driver without a separate IBM SDK download, and identify any build dependencies needed in
the Dockerfile.

**Expected Outcomes**
- Confirmed whether a pre-built `manylinux` wheel exists for Python 3.14 on x86_64, or whether
  source compilation is required
- If source build: list of `apt` packages needed (e.g. `gcc`, `libxml2-dev`)
- If no py3.14 wheel: decision on whether to pin the base image to Python 3.12

**Todo List**
1. Check PyPI for `ibm_db` wheels: inspect available wheel filenames for cp312/cp313/cp314
   on manylinux_x86_64.
2. If py3.14 wheel is absent: update `Dockerfile` Stage 1 `FROM` to `python:3.12` and document
   the reason in a comment.
3. Add `ibm_db` (and `ibm_db_sa` if SQLAlchemy is used) to the `apt` install list in Stage 1
   if a source build is needed.
4. Add `ibm_db` to `pyproject.toml` dependencies; remove `psycopg[binary,pool]` and `pgvector`.

**Relevant Context**
- `ingestion/Dockerfile` — two-stage build, Stage 1 installs from `pyproject.toml`
- `ingestion/pyproject.toml` — current deps include `psycopg[binary,pool]`, `pgvector`

**Status** [ ] pending

---

## Sub-Task 3: Db2 vector store implementation

**Intent**
Write `ingestion/ingestion/db/db2.py` implementing the `VectorStore` ABC using `ibm_db` /
`ibm_db_dbi` (the DB-API 2.0 wrapper). The implementation must:
- Create the target database on a fresh Db2 instance if it does not exist (equivalent to
  `_ensure_database` in pgvector.py)
- Create the `DOCUMENTS` table with a `VECTOR(4096, FLOAT32)` column (Db2 syntax)
- Use COSINE similarity for search (matching current pgvector behaviour)
- Implement all methods required by `VectorStore`: `init`, `close`, `ping`,
  `insert_chunks`, `delete_document`, `list_documents`

**Expected Outcomes**
- `ingestion/ingestion/db/db2.py` fully implements `VectorStore`
- `pgvector.py` is deleted
- `db/__init__.py` imports `Db2Store` instead of `PgvectorStore`
- App starts cleanly against a fresh Db2 container with no manual DB setup

**Todo List**
1. Read `ingestion/ingestion/db/base.py` and `db/models.py` to confirm the full interface
   contract before writing any code.
2. Create `ingestion/ingestion/db/db2.py`:
   a. `_ensure_database`: connect to the `SAMPLE` (or default) database and issue
      `CREATE DATABASE <name>` if the target database does not exist. Db2 uses
      `db2 create database` via the CLI or `CALL SYSPROC.ADMIN_CMD('CREATE DATABASE ...')`.
   b. `init`: open a connection (ibm_db_dbi), create the `DOCUMENTS` table and any
      supported indexes idempotently.
   c. Table DDL: `id` (VARCHAR 36 default GENERATE_UNIQUE or UUID function), `document_id`
      (VARCHAR 36), `content` (CLOB), `embedding` (VECTOR(4096, FLOAT32)), `metadata`
      (CLOB for JSON storage — Db2 has no native JSONB column type like Postgres, use CLOB
      with JSON functions), `created_at` (TIMESTAMP default CURRENT TIMESTAMP).
   d. No ANN vector index (4096 FLOAT32 exceeds Db2's page-size limit for vector indexes
      at any standard page size — exact search only, same as the pgvector fallback).
   e. Implement `insert_chunks`, `delete_document`, `list_documents` using ibm_db_dbi
      parameterised queries. Note: ibm_db uses `?` placeholders, not `%s`.
3. Delete `ingestion/ingestion/db/pgvector.py`.
4. Update `ingestion/ingestion/db/__init__.py` to import `Db2Store`.

**Relevant Context**
- `ingestion/ingestion/db/base.py` — interface to implement
- `ingestion/ingestion/db/models.py` — `ChunkRecord`, `DocumentSummary`
- `ingestion/ingestion/db/pgvector.py` — reference implementation to replace
- Db2 ibm_db_dbi is synchronous; the VectorStore methods are `async def` — they must use
  `asyncio.get_event_loop().run_in_executor(None, ...)` or `loop.run_in_executor` to avoid
  blocking the event loop.

**Status** [ ] pending

---

## Sub-Task 4: Config and environment variable updates

**Intent**
Replace Postgres connection settings in `config.py` with Db2 equivalents, update
`.env.example`, and update the README run command.

**Expected Outcomes**
- `config.py` has `db2_host`, `db2_port` (50000), `db2_database`, `db2_user`, `db2_password`
  (and a `db2_dsn` property) instead of `postgres_*`
- `.env.example` reflects the new variable names
- `ingestion/README.md` updated with Db2 start command and new env vars table

**Todo List**
1. Edit `ingestion/ingestion/config.py`: replace all `postgres_*` fields with `db2_*`
   equivalents; update `postgres_dsn` property to `db2_dsn` using the ibm_db DSN format
   (`DATABASE=x;HOSTNAME=y;PORT=z;PROTOCOL=TCPIP;UID=u;PWD=p`).
2. Edit `ingestion/.env.example`: replace Postgres vars with Db2 vars.
3. Edit `ingestion/README.md`: replace the pgvector start block with the Db2 start command
   from Sub-Task 1; update the environment variables table.

**Relevant Context**
- `ingestion/ingestion/config.py` — pydantic-settings, all fields and properties
- `ingestion/.env.example`
- `ingestion/README.md`

**Status** [ ] pending

---

## Sub-Task 5: Dockerfile update

**Intent**
Update the Dockerfile to install `ibm_db` correctly (handling any build-time dependencies
discovered in Sub-Task 2) and remove psycopg/pgvector references.

**Expected Outcomes**
- `ingestion/Dockerfile` builds successfully with `ibm_db` installed
- No references to psycopg or pgvector remain in the build
- Image runs and starts the FastAPI app without import errors

**Todo List**
1. Apply the Python base image version decision from Sub-Task 2 (stay on 3.14 or pin to 3.12).
2. If source build needed: add required `apt` packages to Stage 1 build dependencies.
3. Verify Stage 2 runtime does not need additional shared libraries for `ibm_db` (the bundled
   CLI driver is typically statically linked in the wheel).
4. Rebuild and smoke-test the image (`docker build` + `docker run` against a fresh Db2
   container).

**Relevant Context**
- `ingestion/Dockerfile` — two-stage build
- Sub-Task 2 findings on wheel availability

**Status** [ ] pending

---

## Key Design Decisions

| Decision | Choice | Reason |
|---|---|---|
| Reuse or new directory | Reuse `ingestion/` | Only the DB layer changes; all other code is backend-agnostic |
| Keep pgvector code | No — delete it | User confirmed Db2 is the sole target |
| ANN vector index | Not created (exact search) | 4096 FLOAT32 dims exceed Db2 page-size limit for vector indexes |
| Metadata storage | CLOB (JSON string) | Db2 has no native JSONB column; JSON scalar functions work on CLOB |
| Async strategy | run_in_executor | ibm_db is synchronous; wrapping avoids blocking the FastAPI event loop |
| Python version | TBD in Sub-Task 2 | Depends on ibm_db wheel availability for py3.14 |
