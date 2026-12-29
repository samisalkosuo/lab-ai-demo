# Db2 Export and Import in aidemo.py Plan

## Top-Level Overview
Add `db2-export` and `db2-import` commands to `aidemo.py` to allow seamless exporting and importing of Db2 data (table JSONL records and binary document BLOBs) packaged as a single portable `.zip` archive. The solution uses the existing running `ingestion` container and its built-in `db2-export.sh` / `db2-import.sh` scripts via container execution and file copy commands (`podman/docker exec` and `cp`), without adding any Db2-specific Python code or database drivers to `aidemo.py`.

## Sub-Tasks

### Sub-Task 1: Add Container Running Check and Zip Path Validation Helpers
- **Intent**: Provide reusable validation utilities to ensure the target container is running before attempting operations, and validate destination/source `.zip` file paths.
- **Expected Outcomes**:
  - `is_container_running(spec)` reliably determines whether a container is currently active.
  - Zip path helper validates that the path is non-empty, ends with `.zip`, has a valid filename, and resolves parent directories appropriately.
  - Fails fast with descriptive error messages if the `ingestion` container is not running or if an invalid zip file path is supplied.
- **Todo List**:
  - [x] Implement `is_container_running(spec)` using the container engine CLI (`inspect`).
  - [x] Implement `validate_export_zip_path` and `validate_import_zip_path` to validate file extensions, filename presence, parent directory existence, and readability for imports.
  - [x] Generate default timestamped filename (e.g., `db2-export-YYYYMMDD-HHMMSS.zip`) in the current working directory if no export filename is specified.
- **Relevant Context**:
  - `aidemo.py`: `engine(spec)`, `run(cmd)`, `is_container_running(spec)`
  - `config.ini`: `[ingestion]` container configuration
- **Status**: [x] done

---

### Sub-Task 2: Implement `cmd_db2_export` in `aidemo.py`
- **Intent**: Execute the database export workflow inside the running `ingestion` container, copy the exported data to host, and pack it into a `.zip` archive.
- **Expected Outcomes**:
  - Checks if the `ingestion` container is running; aborts with an error if it is stopped.
  - Runs `db2-export.sh` inside the container via `podman exec`.
  - Uses `podman cp` to copy exported files from the container into a temporary directory on the host.
  - Packages JSONL files and the `DOCUMENT_FILES/` directory into the specified `.zip` archive using Python standard `zipfile` module.
  - Cleans up container `/backup` directory and host temporary directory.
- **Todo List**:
  - [x] Check if `ingestion` container is running.
  - [x] Trigger `db2-export.sh` inside the container using `subprocess.run([engine, "exec", container_name, "db2-export.sh"])`.
  - [x] Copy the contents of `/backup` from the container into a host `tempfile.TemporaryDirectory()`.
  - [x] Archive all files from the temporary directory into the destination `.zip` file.
  - [x] Clean up temporary export files inside the container's `/backup` folder.
  - [x] Report export summary (target zip path, file size, status).
- **Relevant Context**:
  - `ingestion-openliberty/src/main/scripts/db2-export.sh`
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2TransferCli.java`
- **Status**: [x] done

---

### Sub-Task 3: Implement `cmd_db2_import` in `aidemo.py`
- **Intent**: Unpack a `.zip` export archive on the host, transfer files into the running `ingestion` container, and execute the database import workflow.
- **Expected Outcomes**:
  - Validates that the provided `.zip` archive exists, is a valid zip file, and that the `ingestion` container is running.
  - Unzips the archive into a host temporary directory.
  - Prepares container `/backup` directory (clearing prior files) and copies unzipped files into `/backup` via `podman cp`.
  - Runs `db2-import.sh` inside the container via `podman exec`.
  - Cleans up temporary files on host and inside the container.
  - Reports import outcome.
- **Todo List**:
  - [x] Validate `.zip` file existence and container running status.
  - [x] Extract archive contents into a host `tempfile.TemporaryDirectory()` using Python `zipfile`.
  - [x] Clear container `/backup` directory and copy extracted files into `/backup` using `podman cp`.
  - [x] Trigger `db2-import.sh` inside the container using `subprocess.run([engine, "exec", container_name, "db2-import.sh"])`.
  - [x] Clean up host and container temporary files.
  - [x] Report import summary and completion status.
- **Relevant Context**:
  - `ingestion-openliberty/src/main/scripts/db2-import.sh`
  - `ingestion-openliberty/src/main/java/lab/aidemo/ingestion/db/Db2TransferCli.java`
- **Status**: [x] done

---

### Sub-Task 4: Add CLI Arguments and Update Documentation
- **Intent**: Expose `db2-export` and `db2-import` in `aidemo.py`'s argument parser and document their usage.
- **Expected Outcomes**:
  - `python aidemo.py db2-export [zipfile]` and `python aidemo.py db2-import <zipfile>` are accessible with proper `--help` documentation.
  - Module docstrings in `aidemo.py` updated to list the new commands.
- **Todo List**:
  - [x] Add `db2-export` subparser with optional `zipfile` positional argument (defaulting to timestamped zip).
  - [x] Add `db2-import` subparser with required `zipfile` positional argument.
  - [x] Wire up CLI dispatching in `main()`.
  - [x] Update header docstring and usage notes in `aidemo.py`.
- **Relevant Context**:
  - `aidemo.py`: `parse_args()`, `main()`
- **Status**: [x] done
