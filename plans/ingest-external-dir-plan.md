# Plan: Add Required External Directory CLI Argument to ingest_sample_data.py

## Overview

Modify `tools/ingest_sample_data.py` so that the external data directory is
supplied as a required positional CLI argument instead of being auto-discovered
relative to the working directory. If the argument is omitted, the tool must
print a clear error and exit with a non-zero code.

The external directory structure matches the image provided:

```
reports-by-llm/
├── building_inspections/
│   ├── docs/        ← document files live here
│   └── metadata.json
├── doctor_visits/
│   ├── docs/
│   └── metadata.json
├── project_updates/
│   ├── docs/
│   └── metadata.json
├── social_services_visit/
│   ├── docs/
│   └── metadata.json
└── traffic_incidents/
    ├── docs/
    └── metadata.json
```

Each `metadata.json` record's `"document"` field already contains the relative
path including the `docs/` prefix (e.g. `"docs/building_inspection_01.md"`), so
the existing `file_path = directory / doc_name` resolution in
`discover_ingestion_tasks()` already handles this correctly — no change to that
function is needed.

## Sub-Tasks

---

### Sub-Task 1 — Replace auto-discovery with a required CLI argument

**Intent**  
Replace the multi-heuristic directory resolution in `main()` with a simple
`argparse`-based CLI that requires one positional argument: the external
directory path. If the argument is missing, `argparse` prints usage and exits
automatically. If the supplied path does not exist or is not a directory, the
script prints a clear error and exits with code 1.

**Expected Outcomes**
- `python tools/ingest_sample_data.py` → prints usage/error, exits non-zero.
- `python tools/ingest_sample_data.py /nonexistent/path` → prints path error,
  exits non-zero.
- `python tools/ingest_sample_data.py /path/to/reports-by-llm` → discovers and
  ingests all documents as before.
- The docstring at the top of the file is updated to reflect the new usage.

**Todo List**
1. Add `import argparse` to the imports section.
2. Update the module-level docstring to show the new usage:
   `python tools/ingest_sample_data.py <external_dir>`.
3. Replace the heuristic `if/elif/else` block in `main()` (lines 136–144) with
   `argparse` parsing:
   - Define a parser with a positional argument `external_dir` (help text
     describing the expected directory layout).
   - Parse args; assign `documents_dir = Path(args.external_dir).resolve()`.
   - Validate that `documents_dir` exists and is a directory; if not, print
     `Error: '<path>' is not a valid directory.` to stderr and `sys.exit(1)`.
4. Keep all downstream logic (`discover_ingestion_tasks`, upload, progress
   display, summary) unchanged.

**Relevant Context**
- File: `tools/ingest_sample_data.py`
- Target lines to replace: 134–145 (`main()` preamble / directory resolution)
- `discover_ingestion_tasks(documents_root: Path)` at line 93 already handles
  recursive `metadata.json` scanning and `docs/`-prefixed filenames correctly.
- `sys` is already imported.

**Status:** [x] done
