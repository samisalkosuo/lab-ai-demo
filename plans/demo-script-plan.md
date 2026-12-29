# Demo Script Plan

## Overview

Create a single Python script `tools/demo.py` and an INI-format configuration file `tools/config.ini`
that together provide a unified CLI for starting, stopping, restarting, building, and tailing logs
for all containers in the AI demo stack.

The script uses only Python stdlib (`argparse`, `configparser`, `subprocess`, `threading`).
No third-party dependencies required.

Container runtime: **podman** (drop-in compatible with docker; engine name configurable in config).

> **Note on ollama-server image:** The `ollama-server` image is built from a separate repo
> [https://github.com/samisalkosuo/lab-ollama-server](https://github.com/samisalkosuo/lab-ollama-server).
> It is not buildable via `demo.py build`. If the image is not present locally, the script
> will print a clear message directing the user to that repo.

---

## Architecture Summary

```
tools/
├── demo.py        ← single script, all commands
└── config.ini     ← INI config, one [section] per container + [DEFAULT] for shared vars
```

### Commands

| Command | Syntax | Notes |
|---|---|---|
| start | `demo.py start <container\|all>` | Individual: no wait. all: ordered with Db2 readiness wait |
| stop | `demo.py stop <container\|all>` | Stops running container by name |
| restart | `demo.py restart <container\|all>` | stop + start |
| logs | `demo.py logs <container> [<container> ...] \| all` | Live, multiplexed with [NAME] prefix |
| build | `demo.py build <container>` | Must specify exactly one buildable container; only `ingestion` and `ui` are buildable |
| status | `demo.py status` | Shows running/stopped state for all containers |

### config.ini structure

```ini
[DEFAULT]
# Shared across all containers unless overridden in a section
NETWORK=lab

[db2]
IMAGE=icr.io/db2_community/db2:latest
CONTAINER_NAME=db2server
PORTS=50000:50000
VOLUMES=db2data:/database
PRIVILEGED=true
...

[ollama]
IMAGE=ollama-server
CONTAINER_NAME=ollama-server
...

[docling]
IMAGE=quay.io/docling-project/docling-serve
CONTAINER_NAME=docling-server
PORTS=5001:5001
...

[ingestion]
IMAGE=ingestion-openliberty:latest
CONTAINER_NAME=ingestion-openliberty
BUILD_CONTEXT=ingestion-openliberty
PORTS=9080:9080
...

[ui]
IMAGE=aidemo-ui:latest
CONTAINER_NAME=aidemo-ui
BUILD_CONTEXT=ui
PORTS=3000:3000
...
```

Each section is the logical name used on the CLI (e.g. `demo.py start ingestion`).
`BUILD_CONTEXT` is only present for locally-built containers and is the path relative
to the repo root. Its presence marks the container as buildable.

---

## Sub-Tasks

---

### Sub-Task 1 — Create `tools/config.ini`

**Status:** `[x] done`

**Intent**
Define all container configuration in one INI file. Each container gets its own
`[section]`. Shared values (network name, engine) live in `[DEFAULT]`. Per-container
environment variables are listed under each section with an `ENV_` prefix
(e.g. `ENV_DB2_PASSWORD=passw0rd`) so the script can extract and pass them with `-e`.

**Expected Outcomes**
- `tools/config.ini` exists with sections: `[DEFAULT]`, `[db2]`, `[ollama]`, `[docling]`, `[ingestion]`, `[ui]`
- All environment variables from `local/notes.md` and `local/db2-start.sh` are captured
- `BUILD_CONTEXT` key present only for `[ingestion]` and `[ui]`
- `VOLUMES` key uses comma-separated list for multiple mounts
- `PORTS` key uses comma-separated list for multiple port mappings

**Todo List**
- [ ] Create `tools/config.ini` with `[DEFAULT]` section (NETWORK, ENGINE=podman)
- [ ] Add `[db2]` section — image, container name, ports, volumes, privileged=true, ENV_ vars (DB2INST1_PASSWORD, DBNAME, LICENSE, ARCHIVE_LOGS, AUTOCONFIG)
- [ ] Add `[ollama]` section — image, container name, ports (8080, 11434), volumes (ollamaserver:/app/.ollama), GPU device, ENV_ vars (OLLAMA_MODEL_NAMES, OLLAMA_PASSWORD)
- [ ] Add `[docling]` section — image, container name, port 5001, ENV_ vars (DOCLING_SERVE_ENABLE_UI)
- [ ] Add `[ingestion]` section — image, container name, port 9080, BUILD_CONTEXT=ingestion-openliberty, ENV_ vars (DB2_HOST, DB2_PORT, DB2_USER, DB2_PASSWORD, DB2_DATABASE, DOCLING_URL, OLLAMA_URL, OLLAMA_AUTH, OLLAMA_EMBEDDING_MODEL, OLLAMA_CHAT_MODEL, EMBEDDING_DIMENSION)
- [ ] Add `[ui]` section — image, container name, port 3000, BUILD_CONTEXT=ui, ENV_ vars (INGESTION_API_URL, LLM_PROVIDER, OLLAMA_URL, OLLAMA_AUTH, OLLAMA_CHAT_MODEL)

**Relevant Context**
- `local/notes.md` — all `podman run` commands with their env vars
- `local/db2-start.sh` — Db2 env vars and volume/port details
- `ui/.env.example` — UI environment variables

---

### Sub-Task 2 — Create `tools/demo.py` skeleton and config loader

**Status:** `[x] done`

**Intent**
Scaffold the script with argument parsing and a config loader that reads `config.ini`
(found relative to the script's own location) and returns a structured dict per container.
This is the foundation all commands build on.

**Expected Outcomes**
- `tools/demo.py` is executable (`#!/usr/bin/env python3`)
- `argparse` subcommands: `start`, `stop`, `restart`, `logs`, `build`, `status`
- `load_config()` reads `config.ini` using `configparser`, resolves `ENV_` prefixed keys
  into an env-var list, and returns a dict keyed by section name
- Running `demo.py --help` prints usage; each subcommand also has `--help`
- Config is always loaded from `config.ini` in the same directory as the script (no override flag needed)

**Todo List**
- [ ] Add shebang, imports (argparse, configparser, subprocess, threading, sys, os, pathlib)
- [ ] Implement `load_config(path)` — parse INI, for each section build a container spec dict with keys: image, container_name, ports, volumes, network, env_vars, privileged, device, build_context (optional)
- [ ] Implement `parse_args()` with subcommands (no `--config` flag)
- [ ] Add `main()` entry point that loads config then dispatches to the correct command function
- [ ] Wire `if __name__ == "__main__": main()`

**Relevant Context**
- `tools/ingest_cli.py` — existing Python CLI style in this repo for reference
- `configparser.ConfigParser` — DEFAULT section values are automatically inherited by all sections

---

### Sub-Task 3 — Implement `start`, `stop`, `restart`, `status` commands

**Status:** `[x] done`

**Intent**
Core lifecycle commands. `start` constructs the full `podman run` command from the
container spec. `stop` runs `podman stop`. `restart` is stop+start. `status` queries
`podman ps` for all known container names.

**Expected Outcomes**
- `demo.py start db2` starts the Db2 container with all flags from config
- `demo.py start all` starts containers in dependency order: db2 → (ollama + docling in parallel) → ingestion → ui; waits for Db2 to be ready (TCP check port 50000) before starting subsequent containers; docling starts alongside ollama since it has no dependency on either
- `demo.py stop all` stops all running containers (reverse order)
- `demo.py restart ingestion` does stop then start for ingestion only (no wait)
- `demo.py status` prints a table: container logical name, container_name, status (running/stopped/not found)
- Volumes are created with `podman volume create <name>` (idempotent) before `podman run`
- Network is created with `podman network create <name>` (idempotent) before first start
- Script prints the podman command it is about to run before executing (verbose/dry-run transparency)

**Todo List**
- [ ] Implement `cmd_start(name, spec, config)` — build and run podman run command; create volume and network first
- [ ] Implement `cmd_stop(name, spec)` — run `podman stop <container_name>`; handle "not running" gracefully
- [ ] Implement `cmd_restart(name, spec, config)` — call stop then start
- [ ] Implement `cmd_status(config)` — run `podman ps -a --format json` and match against known container names; print aligned table
- [ ] Implement `wait_for_db2(spec, timeout=180)` — poll TCP port 50000 every 5 s until open or timeout; print progress dots
- [ ] Implement `start_all(config)` — start db2, wait for readiness, then start ollama + docling concurrently, then ingestion, then ui
- [ ] Implement `stop_all(config)` — iterate in reverse order

**Relevant Context**
- `local/db2-start.sh` — exact podman run flags for Db2 (privileged, volume, env vars)
- `local/notes.md` — podman run commands for all other containers
- Db2 first-boot takes 60-90 seconds; TCP check on port 50000 is reliable enough

---

### Sub-Task 4 — Implement `logs` command

**Status:** `[x] done`

**Intent**
Stream live logs from one or more containers simultaneously. Each line is prefixed with
`[CONTAINERNAME]` so output from multiple containers is identifiable in a single terminal.
Uses `threading` — one thread per container, each running `podman logs -f <name>` and
printing prefixed lines to stdout.

**Expected Outcomes**
- `demo.py logs ingestion` — streams logs for ingestion container with `[ingestion-openliberty]` prefix
- `demo.py logs ingestion ui` — streams both simultaneously, interleaved with prefixes
- `demo.py logs all` — streams all five containers
- Ctrl+C kills all log threads cleanly
- Lines are printed atomically (use a threading.Lock around print) to avoid interleaving within a single line

**Todo List**
- [ ] Implement `stream_logs(container_name, label, lock)` — runs `podman logs -f <container_name>`, reads line by line, prints `[label] <line>` under lock
- [ ] Implement `cmd_logs(names, config)` — resolves "all" to all container names, spawns one daemon thread per container using `stream_logs`, joins with `KeyboardInterrupt` catch

**Relevant Context**
- `subprocess.Popen` with `stdout=PIPE`, `stderr=STDOUT`, `text=True` for live streaming
- `threading.Thread(daemon=True)` ensures threads die when main thread exits on Ctrl+C

---

### Sub-Task 5 — Implement `build` command

**Status:** `[x] done`

**Intent**
Build a container image for a locally-developed container. Only containers that have a
`BUILD_CONTEXT` key in config are buildable. The command runs `podman build` with the
image tag from config and the build context path resolved relative to the repo root
(one level above `tools/`).

**Expected Outcomes**
- `demo.py build ingestion` — runs `podman build -t ingestion-openliberty:latest ingestion-openliberty/`
- `demo.py build ui` — runs `podman build -t aidemo-ui:latest ui/`
- `demo.py build ollama` — prints: "ollama must be built from https://github.com/samisalkosuo/lab-ollama-server"
- `demo.py build db2` — prints: "db2 is not a buildable container"
- `demo.py build docling` — prints: "docling is not a buildable container (uses pre-built image)"
- `demo.py build` (no name) — prints usage/error
- Build output streams live to terminal (no buffering)

**Todo List**
- [ ] Implement `cmd_build(name, config)` — look up spec, check BUILD_CONTEXT presence, resolve path relative to repo root, run `podman build -t <image> <context>` with live output
- [ ] Add validation: for `ollama` print the external repo URL; for other non-buildable containers print a generic "not buildable" error; exit with clear message if container name unknown

**Relevant Context**
- `ingestion-openliberty/Dockerfile` — multi-stage Maven build, no special build args needed
- `ui/Dockerfile` — multi-stage Node.js build, no special build args needed
- Repo root is `Path(__file__).parent.parent` from `tools/demo.py`

---

## Configuration Design Details

### ENV_ prefix convention

In `config.ini`, any key starting with `ENV_` is treated as a container environment variable:

```ini
[ingestion]
ENV_DB2_HOST=db2server
ENV_DB2_PASSWORD=passw0rd
```

The script strips the `ENV_` prefix and passes each as `-e DB2_HOST=db2server` to podman.

### Multi-value keys

`PORTS` and `VOLUMES` are comma-separated:

```ini
PORTS=9080:9080
VOLUMES=c:\tmp\backup:/backup
```

The script splits on `,` and emits one `-p` / `-v` flag per entry.

### Overriding shared values

Because `configparser` propagates `[DEFAULT]` into every section, a section can override
any default simply by redefining the key. For example, if one container needs a different
network it just sets `NETWORK=other` in its own section.

---

## Files Produced

| File | Purpose |
|---|---|
| `tools/demo.py` | Single Python 3 script, ~300 lines, no third-party deps |
| `tools/config.ini` | INI configuration for all five containers |
