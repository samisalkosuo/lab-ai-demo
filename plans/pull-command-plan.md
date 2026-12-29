# Plan: Add `pull` Command to aidemo.py

## Top-Level Overview

Add a new `pull` command to [`aidemo.py`](../aidemo.py) that pulls container images from remote registries using the configured container engine (`podman` or `docker`). The command supports pulling individual containers or all containers using the `all` keyword, following the same CLI conventions and argument structure as `start`, `stop`, and `restart`. Containers with a `BUILD_CONTEXT` (specifically `ui` and `ingestion`) are skipped during pull operations, displaying an informative message directing the user to use `aidemo.py build` instead.

---

## Sub-Tasks

### Sub-Task 1: Implement Pull Logic in `aidemo.py`

- **Intent**: Define container pull helper functions that distinguish between remote registry images and locally-built images.
- **Expected Outcomes**:
  - `cmd_pull(name, spec)` executes `podman/docker pull <image>` for registry containers.
  - For locally built containers (where `build_context` is present), `cmd_pull` outputs a notice directing the user to `aidemo.py build <name>` without pulling or initiating a build.
  - `pull_all(config)` processes all configured containers sequentially in startup order (`START_ORDER`), invoking `cmd_pull` for each.
- **Todo List**:
  - [x] Implement `cmd_pull(name: str, spec: dict)` with build context check and engine pull execution.
  - [x] Implement `pull_all(config: dict)` iterating through containers in `START_ORDER`.
- **Relevant Context**:
  - [`aidemo.py:100-110`](../aidemo.py:100) — `engine()` and `run()` helper utilities.
  - [`aidemo.py:211-273`](../aidemo.py:211) — `cmd_start`, `cmd_stop`, `start_all`, `stop_all` pattern.
  - [`aidemo.py:47`](../aidemo.py:47) — `START_ORDER` definition.
  - [`aidemo.py:403`](../aidemo.py:403) — `build_context` detection pattern used in `cmd_build`.
- **Status**: `[x] done`

---

### Sub-Task 2: Register CLI Arguments and Command Dispatching

- **Intent**: Integrate the `pull` subparser and execution handler into `aidemo.py` argument parsing and main workflow.
- **Expected Outcomes**:
  - `python aidemo.py --help` and `python aidemo.py pull --help` display accurate usage instructions.
  - `python aidemo.py pull <container> [...]` and `python aidemo.py pull all` validate container names and dispatch to `cmd_pull` or `pull_all`.
  - Header docstring in [`aidemo.py`](../aidemo.py) reflects the new `pull` command.
- **Todo List**:
  - [x] Update header docstring in [`aidemo.py`](../aidemo.py) to include `pull <container> [...]|all`.
  - [x] Add `p_pull = sub.add_parser("pull", ...)` in `parse_args()`.
  - [x] Add `"pull"` to argument validation in `main()`.
  - [x] Add `"pull"` command handler branch in `main()` dispatching to `pull_all` or `cmd_pull`.
- **Relevant Context**:
  - [`aidemo.py:1-22`](../aidemo.py:1) — CLI header docstring.
  - [`aidemo.py:608-622`](../aidemo.py:608) — Existing `start`, `stop`, `restart` subparsers.
  - [`aidemo.py:689-716`](../aidemo.py:689) — Command validation and dispatching in `main()`.
- **Status**: `[x] done`

---

### Sub-Task 3: Update Documentation & Validation

- **Intent**: Keep repository documentation up to date and verify the new CLI command functionality.
- **Expected Outcomes**:
  - [`README.md`](../README.md) includes `aidemo.py pull` in the container management examples.
  - CLI parser correctly parses `pull` command and arguments.
- **Todo List**:
  - [x] Update [`README.md`](../README.md) container management section.
  - [x] Verify `python aidemo.py pull --help` and validate arguments.
- **Relevant Context**:
  - [`README.md:47-65`](../README.md:47) — Container management documentation.
- **Status**: `[x] done`
