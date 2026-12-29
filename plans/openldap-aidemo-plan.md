# Plan: Add OpenLDAP Container to aidemo.py and config.ini

## Top-Level Overview

**Goal:** Integrate the OpenLDAP demo container (`docker.io/kazhar/openldap-demo:latest`) into the AI Demo container management system (`aidemo.py` and `config.ini`) so that it can be started, stopped, restarted, logged, and monitored consistently alongside the other services.

**Scope:**
- Add `[openldap]` container specification and environment variables to `config.ini`
- Update `aidemo.py` container startup order and parallel initialization to include `openldap`
- Verify CLI command dispatch (`start`, `stop`, `restart`, `logs`, `status`) includes `openldap`
- Update documentation in `README.md` if applicable

---

## Sub-Tasks

---

### Sub-Task 1 — Configure OpenLDAP Container in config.ini

**Status:** `[x] done`

**Intent:**
Define the OpenLDAP container configuration in `config.ini` with all required parameters and environment variables.

**Expected Outcomes:**
- `config.ini` contains an `[openldap]` section specifying:
  - `IMAGE=docker.io/kazhar/openldap-demo:latest`
  - `CONTAINER_NAME=openldap-demo`
  - `PORTS=1389:1389`
  - `ENV_LDAP_ADMIN_PASSWORD=passw0rd`
  - `ENV_LDAP_GROUPS=admins,users`
  - `ENV_LDAP_USERS_ADMINS=admin=STRONGpassw0rd`
  - `ENV_LDAP_USERS_USERS=user1=passw0rd`
- `load_config()` correctly parses the `[openldap]` section and translates `ENV_*` variables into container environment arguments.

**Todo List:**
1. Open [`config.ini`](../config.ini).
2. Insert the `[openldap]` section before or after the independent service blocks (such as `[ollama]` / `[docling]`).
3. Add all specified image, container name, port mapping, and `ENV_*` entries.

**Relevant Context:**
- [`config.ini`](../config.ini) — container definitions and `ENV_*` naming conventions
- [`aidemo.py`](../aidemo.py:46) — `load_config()` parsing logic

---

### Sub-Task 2 — Update Container Lifecycle & Startup Order in aidemo.py

**Status:** `[x] done`

**Intent:**
Include `openldap` in `aidemo.py`'s lifecycle management so it participates in global operations (`start all`, `stop all`, `status`, `logs all`) and can be targeted directly.

**Expected Outcomes:**
- `START_ORDER` includes `"openldap"`.
- `start_all()` runs `openldap` concurrently alongside other independent service containers (`ollama`, `docling`).
- `stop_all()`, `cmd_status()`, and `cmd_logs()` recognize and process `openldap`.
- Targeted commands (`python aidemo.py start openldap`, etc.) work as expected.

**Todo List:**
1. Open [`aidemo.py`](../aidemo.py).
2. Add `"openldap"` to `START_ORDER` (e.g. `START_ORDER = ["db2", "openldap", "ollama", "docling", "ingestion", "ui"]`).
3. Update `start_all()` parallel thread group to include `"openldap"`.

**Relevant Context:**
- [`aidemo.py:40`](../aidemo.py:40) — `START_ORDER` definition
- [`aidemo.py:214`](../aidemo.py:214) — `start_all()` implementation
- [`aidemo.py:243`](../aidemo.py:243) — `stop_all()` implementation
- [`aidemo.py:254`](../aidemo.py:254) — `cmd_status()` table output

---

### Sub-Task 3 — Update Service Documentation

**Status:** `[x] done`

**Intent:**
Keep project documentation in sync with the updated stack services.

**Expected Outcomes:**
- `README.md` services table lists the OpenLDAP container and port `1389`.

**Todo List:**
1. Open [`README.md`](../README.md).
2. Add the OpenLDAP entry to the Services & Ports table.

**Relevant Context:**
- [`README.md:34`](../README.md:34) — Services & Ports table
