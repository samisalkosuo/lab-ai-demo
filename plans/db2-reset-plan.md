# Plan: db2-reset.sh + aidemo.py db2-reset command

## Overview

Add a `db2-reset` capability that drops all application tables/view/procedure and
re-creates them from scratch — identical to what happens when the ingestion container
starts against a brand-new database.

Three files change:
1. `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2TransferCli.java` — add `--mode reset`
2. `ingestion-openliberty/src/main/scripts/db2-reset.sh` — new script, mirrors db2-export.sh / db2-import.sh
3. `ingestion-openliberty/Dockerfile` — register db2-reset.sh (line-ending fix, chmod, COPY to PATH)
4. `aidemo.py` — add `cmd_db2_reset` function, subparser, and dispatch

---

## Sub-Task 1 — Add `--mode reset` to Db2TransferCli.java

**Intent**
Extend the existing CLI so the shell script can invoke a reset through the same
mechanism used by export/import. This keeps all DB logic in one Java file and avoids
introducing a new standalone class.

**Expected Outcomes**
- `--mode reset` drops (in safe order) the view, all doc tables, DOCUMENT_CHUNKS,
  DOCUMENT_FILES, and the INSERT_CHUNK stored procedure, then re-creates everything
  using the same DDL as SchemaInit.java (parameterised on EMBEDDING_DIMENSION env var,
  default 4096).
- Drop order: VIEW_ALL_DOCUMENTS → DOC_BUILDING_INSPECTION, DOC_DOCTOR_VISIT,
  DOC_PROJECT_UPDATE, DOC_SOCIAL_SERVICES_VISIT, DOC_TRAFFIC_INCIDENT, DOC_GENERIC →
  DOCUMENT_CHUNKS → DOCUMENT_FILES → procedure INSERT_CHUNK.
- Each DROP (including INSERT_CHUNK procedure) ignores "does not exist" errors (SQLSTATE 42704 / 42809 in Db2).
- Create order mirrors SchemaInit.java exactly.
- Printed output follows the existing style (banner + per-step messages).

**Todo List**
- [ ] Add a `resetSchema(Connection conn, int dim)` static method to Db2TransferCli.java
- [ ] Wire `--mode reset` in the `main()` switch block; read EMBEDDING_DIMENSION env var (default 4096) for the dimension
- [ ] Update the help text to document `--mode reset`

**Relevant Context**
- `Db2TransferCli.java` lines 60–152: existing `main()` mode dispatch
- `SchemaInit.java` lines 75–366: full DDL for all tables, index, procedure, view
- EMBEDDING_DIMENSION is available as `System.getenv("EMBEDDING_DIMENSION")` (same env var used by Liberty)
- Db2 SQLSTATE for "object does not exist": 42704; for "cannot drop": ignore gracefully

**Status**: [ ] pending

---

## Sub-Task 2 — Create db2-reset.sh

**Intent**
Provide the shell entry-point that mirrors db2-export.sh and db2-import.sh exactly,
invoking Db2TransferCli with `--mode reset`.

**Expected Outcomes**
- New file `ingestion-openliberty/src/main/scripts/db2-reset.sh`
- Same env-var block, same classpath, same `exec java` invocation, just `--mode reset`
- No `--dir` argument (reset needs no backup directory)

**Todo List**
- [ ] Create db2-reset.sh copying the structure of db2-export.sh, replacing `--mode export` with `--mode reset` and removing the `--dir` argument

**Relevant Context**
- `db2-export.sh` and `db2-import.sh`: exact template to follow

**Status**: [ ] pending

---

## Sub-Task 3 — Register db2-reset.sh in Dockerfile

**Intent**
Make db2-reset.sh available on PATH inside the container, identical to how the other
two scripts are handled.

**Expected Outcomes**
- Builder stage: `sed -i` line extended to include db2-reset.sh + `chmod +x` for it
- Runtime stage: `COPY --from=builder ... /usr/local/bin/db2-reset.sh` line added

**Todo List**
- [ ] Extend the `sed -i` command on line 20 to include db2-reset.sh
- [ ] Extend the `chmod +x` on line 21 to include db2-reset.sh  
- [ ] Add a `COPY --from=builder .../db2-reset.sh /usr/local/bin/db2-reset.sh` line after line 44

**Relevant Context**
- `Dockerfile` lines 19–44: existing script registration pattern

**Status**: [ ] pending

---

## Sub-Task 4 — Add db2-reset command to aidemo.py

**Intent**
Expose the reset operation through the same CLI surface as db2-export / db2-import.

**Expected Outcomes**
- New `cmd_db2_reset(config: dict)` function that:
  - Checks ingestion container exists in config and is running (same guards as the other commands)
  - Prints a clear warning that all data will be deleted and prompts `"Are you sure? [y/N]: "`; exits if the user does not type `y` or `yes` (case-insensitive)
  - Runs `[eng, "exec", cname, "db2-reset.sh"]` via `run()`
  - Reports success or failure
- New `db2-reset` subparser (no arguments needed)
- Dispatch in `main()` (`elif args.command == "db2-reset"`)
- Help text updated in the top-level docstring/usage (lines 13–14 area)

**Todo List**
- [ ] Add `cmd_db2_reset` function after `cmd_db2_import`
- [ ] Add `db2-reset` subparser after the `db2-import` subparser block
- [ ] Add `elif args.command == "db2-reset": cmd_db2_reset(config)` in `main()`
- [ ] Add `db2-reset` to the usage comment at the top of the file

**Relevant Context**
- `aidemo.py` lines 464–561: `cmd_db2_export` and `cmd_db2_import` as templates
- `aidemo.py` lines 611–631: subparser definitions to extend
- `aidemo.py` lines 695–699: dispatch block to extend
- `aidemo.py` lines 13–14: usage comment to update

**Status**: [ ] pending
