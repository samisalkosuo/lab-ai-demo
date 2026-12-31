#!/usr/bin/env python3
"""
aidemo.py â€” AI Demo container management CLI

Commands:
  start      <container> [...]|all  Start one or more containers
  stop       <container> [...]|all  Stop one or more containers
  restart    <container> [...]|all  Restart one or more containers
  pull       <container> [...]|all  Pull container image(s) from registry
  logs       <container> [...]|all  Tail live logs, multiplexed with [NAME] prefix
  build      <container> [...]      Build one or more locally-defined container images
  redeploy   <container> [...]      Build image(s), then restart the container(s)
  status                            Show running/stopped state of all containers
  db2-export [zipfile]              Export Db2 database to a .zip archive via running ingestion container
  db2-import <zipfile>              Import Db2 database from a .zip archive via running ingestion container
  db2-reset                         Drop all Db2 tables and recreate schema (WARNING: irreversible, all data deleted)
  ocp-install [--skip-build]        Install the whole application to OpenShift (needs 'oc' logged in; see kubernetes/README.md)
  ocp-status                        Show the OpenShift installation: UI URL, services, pods, volumes
  ocp-uninstall [--yes]             Delete the OpenShift namespace with all resources and data

Configuration is read from config.ini in the same directory as this script.
config.ini is git-ignored so it is never overwritten by git pull.
To create it for the first time, copy config.ini.sample and fill in your values:
    cp config.ini.sample config.ini        (Linux/macOS)
    copy config.ini.sample config.ini      (Windows)
"""

import argparse
import configparser
import fnmatch
import hashlib
import json
import os
import re
import shutil
import socket
import string
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import zipfile
from pathlib import Path

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(__file__).parent.resolve()
REPO_ROOT = SCRIPT_DIR#.parent
CONFIG_PATH = SCRIPT_DIR / "config.ini"
SAMPLE_CONFIG_PATH = SCRIPT_DIR / "config.ini.sample"

# Startup order for "start all" / "stop all"
START_ORDER = ["db2", "openldap", "ollama", "docling", "speaches", "ingestion", "ui"]

# OpenShift deployment (ocp-install / ocp-uninstall)
OPENSHIFT_SECTION = "openshift"
KUBERNETES_DIR = SCRIPT_DIR / "kubernetes"

# ---------------------------------------------------------------------------
# Config loader
# ---------------------------------------------------------------------------

def read_ini() -> configparser.ConfigParser:
    """Read config.ini, or exit with an error if it does not exist."""
    if not CONFIG_PATH.exists():
        print(f"ERROR: config.ini not found: {CONFIG_PATH}", file=sys.stderr)
        print(
            "  config.ini is git-ignored and must be created before use.\n"
            f"  Copy the sample file and fill in your values:\n"
            f"    cp {SAMPLE_CONFIG_PATH} {CONFIG_PATH}",
            file=sys.stderr,
        )
        sys.exit(1)

    cp = configparser.ConfigParser()
    cp.read(CONFIG_PATH)
    return cp


def load_config() -> dict:
    """Parse config.ini and return a dict of container specs keyed by section name."""
    cp = read_ini()

    containers = {}
    for name in cp.sections():
        if name == OPENSHIFT_SECTION:
            continue  # cluster settings, not a container
        sec = cp[name]
        # Collect ENV_ prefixed keys â†’ list of "VAR=value" strings
        env_vars = []
        for key, val in sec.items():
            if key.upper().startswith("ENV_"):
                var_name = key[4:].upper()
                env_vars.append(f"{var_name}={val}")

        def split_csv(val):
            return [v.strip() for v in val.split(",") if v.strip()]

        containers[name] = {
            "name": name,
            "image": sec.get("image", ""),
            "container_name": sec.get("container_name", name),
            "ports": split_csv(sec.get("ports", "")),
            "volumes": split_csv(sec.get("volumes", "")),
            "network": sec.get("network", ""),
            "env_vars": env_vars,
            "privileged": sec.getboolean("privileged", fallback=False),
            "device": sec.get("device", ""),
            "build_context": sec.get("build_context", ""),
            "engine": sec.get("engine", "podman"),
        }
    return containers


# ---------------------------------------------------------------------------
# Utility helpers
# ---------------------------------------------------------------------------

def engine(spec: dict) -> str:
    return spec.get("engine", "podman")


def run(cmd: list, **kwargs) -> subprocess.CompletedProcess:
    """Print and run a command, streaming output to terminal."""
    print(f"  $ {' '.join(str(c) for c in cmd)}")
    return subprocess.run(cmd, **kwargs)


def is_container_running(spec: dict) -> bool:
    """Check if the container is currently running."""
    eng = engine(spec)
    cname = spec["container_name"]
    res = subprocess.run(
        [eng, "inspect", "--format", "{{.State.Running}}", cname],
        capture_output=True,
        text=True,
    )
    return res.returncode == 0 and res.stdout.strip().lower() == "true"


def ensure_network(spec: dict):
    eng = engine(spec)
    network = spec["network"]
    if not network:
        return
    result = subprocess.run(
        [eng, "network", "exists", network],
        capture_output=True,
    )
    if result.returncode != 0:
        print(f"Creating network '{network}' ...")
        subprocess.run([eng, "network", "create", network], check=True)

def ensure_volumes(spec: dict):

    eng = engine(spec)
    for vol_spec in spec["volumes"]:
        vol_name = vol_spec.split(":")[0]
        # Only create named volumes (not host-path mounts)
        if not (vol_name.startswith("/") or (len(vol_name) > 1 and vol_name[1] == ":")):
            subprocess.run(
                [eng, "volume", "create", vol_name],
                capture_output=True,
            )


def build_run_cmd(spec: dict) -> list:
    """Assemble the full podman/docker run command from a container spec."""
    eng = engine(spec)
    cmd = [eng, "run", "-d", "--rm"]

    cmd += ["--name", spec["container_name"]]

    if spec["network"]:
        cmd += ["--network", spec["network"]]

    if spec["privileged"]:
        cmd += ["--privileged=true"]

    if spec["device"]:
        cmd += ["--device", spec["device"]]

    for port in spec["ports"]:
        cmd += ["-p", port]

    for vol in spec["volumes"]:
        cmd += ["-v", vol]

    for env in spec["env_vars"]:
        cmd += ["-e", env]

    cmd.append(spec["image"])
    return cmd


# ---------------------------------------------------------------------------
# Db2 readiness check
# ---------------------------------------------------------------------------

def wait_for_db2(spec: dict, timeout: int = 180):
    """Poll TCP port until Db2 accepts connections or timeout is reached."""
    host = "localhost"
    port = 50000
    # Extract mapped host port from PORTS config if present
    for p in spec["ports"]:
        parts = p.split(":")
        if len(parts) == 2 and parts[1] == "50000":
            port = int(parts[0])
            break

    print(f"Waiting for Db2 on port {port} (timeout {timeout}s) ", end="", flush=True)
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with socket.create_connection((host, port), timeout=2):
                print(" ready.")
                return True
        except OSError:
            print(".", end="", flush=True)
            time.sleep(5)
    print(" TIMEOUT.")
    return False


# ---------------------------------------------------------------------------
# start / stop / restart
# ---------------------------------------------------------------------------

def cmd_start(name: str, spec: dict):
    print(f"\n[{name}] Starting container '{spec['container_name']}' ...")
    ensure_network(spec)
    ensure_volumes(spec)
    run(build_run_cmd(spec))


def cmd_stop(name: str, spec: dict):
    print(f"\n[{name}] Stopping container '{spec['container_name']}' ...")
    eng = engine(spec)
    result = subprocess.run(
        [eng, "stop", spec["container_name"]],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        msg = result.stderr.strip() or result.stdout.strip()
        print(f"  (no-op or already stopped: {msg})")
    else:
        print(f"  stopped.")


def cmd_restart(name: str, spec: dict):
    cmd_stop(name, spec)
    cmd_start(name, spec)


def cmd_pull(name: str, spec: dict):
    if spec.get("build_context"):
        print(f"\n[{name}] '{name}' is built locally; skipping pull (run 'aidemo.py build {name}' instead).")
        return
    image = spec.get("image")
    if not image:
        print(f"\n[{name}] No image specified; skipping pull.")
        return
    print(f"\n[{name}] Pulling image '{image}' ...")
    eng = engine(spec)
    run([eng, "pull", image])


def pull_all(config: dict):
    """Pull all containers in startup order, skipping locally built ones."""
    for name in START_ORDER:
        if name in config:
            cmd_pull(name, config[name])
    for name in config:
        if name not in START_ORDER:
            cmd_pull(name, config[name])


def start_all(config: dict):
    """Start all containers in dependency order with Db2 readiness gate."""
    # 1. Db2 first
    if "db2" in config:
        cmd_start("db2", config["db2"])
        ready = wait_for_db2(config["db2"])
        if not ready:
            print("WARNING: Db2 did not become ready in time. Continuing anyway ...")

    # 2. openldap + ollama + docling + speaches in parallel (no interdependency)
    parallel = [n for n in ("openldap", "ollama", "docling", "speaches") if n in config]
    if parallel:
        threads = []
        for n in parallel:
            t = threading.Thread(target=cmd_start, args=(n, config[n]), daemon=True)
            t.start()
            threads.append(t)
        for t in threads:
            t.join()

    # 3. ingestion
    if "ingestion" in config:
        cmd_start("ingestion", config["ingestion"])

    # 4. ui
    if "ui" in config:
        cmd_start("ui", config["ui"])


def stop_all(config: dict):
    """Stop all containers in reverse startup order."""
    for name in reversed(START_ORDER):
        if name in config:
            cmd_stop(name, config[name])


# ---------------------------------------------------------------------------
# status
# ---------------------------------------------------------------------------

def cmd_status(config: dict):
    """Print a table showing running/stopped/not-found state for all containers."""
    if not config:
        print("No containers defined in config.")
        return

    eng = next(iter(config.values()))["engine"]
    result = subprocess.run(
        [eng, "ps", "-a", "--format", "json"],
        capture_output=True,
        text=True,
    )

    running: dict[str, str] = {}
    if result.returncode == 0 and result.stdout.strip():
        try:
            data = json.loads(result.stdout)
            # podman returns a list; docker may wrap in an object
            if isinstance(data, dict):
                data = data.get("containers", [])
            for c in data:
                cname = c.get("Names", c.get("names", ""))
                if isinstance(cname, list):
                    cname = cname[0] if cname else ""
                # Strip leading slash (docker)
                cname = cname.lstrip("/")
                status = c.get("Status", c.get("status", c.get("State", "")))
                running[cname] = status
        except json.JSONDecodeError:
            pass

    statuses = {
        name: running.get(config[name]["container_name"], "not found")
        for name in START_ORDER
        if name in config
    }
    col_name = max(max(len(n) for n in config), len("LOGICAL")) + 2
    col_cname = max(max(len(s["container_name"]) for s in config.values()), len("CONTAINER")) + 2
    col_status = max(max((len(st) for st in statuses.values()), default=6), len("STATUS")) + 2
    col_ports = max(
        max((len(", ".join(config[name].get("ports", []))) for name in START_ORDER if name in config), default=5),
        len("PORTS"),
    )
    header = f"{'LOGICAL':<{col_name}}{'CONTAINER':<{col_cname}}{'STATUS':<{col_status}}PORTS"
    print(header)
    print("-" * (col_name + col_cname + col_status + col_ports))
    for name in START_ORDER:
        if name not in config:
            continue
        spec = config[name]
        cname = spec["container_name"]
        status = statuses.get(name, "not found")
        ports = ", ".join(spec.get("ports", []))
        print(f"{name:<{col_name}}{cname:<{col_cname}}{status:<{col_status}}{ports}")


# ---------------------------------------------------------------------------
# logs
# ---------------------------------------------------------------------------

def stream_logs(container_name: str, label: str, lock: threading.Lock, eng: str):
    """Stream podman logs -f for one container, printing [label] prefixed lines."""
    try:
        proc = subprocess.Popen(
            [eng, "logs", "-f", container_name],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        for line in proc.stdout:
            with lock:
                print(f"[{label}] {line}", end="", flush=True)
    except Exception as exc:
        with lock:
            print(f"[{label}] ERROR streaming logs: {exc}", flush=True)


def cmd_logs(names: list, config: dict):
    """Tail live logs from one or more containers with [NAME] prefixes."""
    if "all" in names:
        targets = [(n, config[n]) for n in START_ORDER if n in config]
    else:
        targets = []
        for n in names:
            if n not in config:
                print(f"ERROR: unknown container '{n}'", file=sys.stderr)
                sys.exit(1)
            targets.append((n, config[n]))

    if not targets:
        print("No containers to tail.")
        return

    lock = threading.Lock()
    threads = []
    for logical_name, spec in targets:
        t = threading.Thread(
            target=stream_logs,
            args=(spec["container_name"], logical_name, lock, engine(spec)),
            daemon=True,
        )
        t.start()
        threads.append(t)

    print(f"Tailing logs for: {', '.join(n for n, _ in targets)}  (Ctrl+C to stop)\n")
    try:
        for t in threads:
            t.join()
    except KeyboardInterrupt:
        print("\nStopped.")


# ---------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------

def cmd_build(name: str, config: dict):
    """Build the container image for a locally-defined container."""
    if name not in config:
        print(f"ERROR: unknown container '{name}'.", file=sys.stderr)
        print(f"Known containers: {', '.join(config.keys())}", file=sys.stderr)
        sys.exit(1)

    spec = config[name]

    if not spec["build_context"]:
        print(f"ERROR: '{name}' is not a buildable container (uses a pre-built image).")
        sys.exit(1)

    context_path = REPO_ROOT / spec["build_context"]
    if not context_path.exists():
        print(f"ERROR: build context path does not exist: {context_path}", file=sys.stderr)
        sys.exit(1)

    image_tag = spec["image"]
    eng = engine(spec)
    cmd = [eng, "build", "-t", image_tag, str(context_path)]
    print(f"[{name}] Building image '{image_tag}' from {context_path} ...")
    result = run(cmd)
    if result.returncode != 0:
        print(f"ERROR: build failed (exit {result.returncode}).", file=sys.stderr)
        sys.exit(result.returncode)
    print(f"[{name}] Build complete: {image_tag}")


# ---------------------------------------------------------------------------
# Db2 export / import
# ---------------------------------------------------------------------------

def validate_export_zip_path(zip_arg: str | None) -> Path:
    """Validate target path for db2-export and ensure it points to a .zip file."""
    if not zip_arg:
        timestamp = time.strftime("%Y%m%d-%H%M%S")
        return (Path.cwd() / f"db2-export-{timestamp}.zip").resolve()

    p = Path(zip_arg).resolve()
    if p.is_dir():
        print(f"ERROR: Export path must include a filename with .zip extension (got directory '{zip_arg}').", file=sys.stderr)
        sys.exit(1)
    if p.suffix.lower() != ".zip" or p.name == ".zip":
        print(f"ERROR: Export filename must have a .zip extension (got '{zip_arg}').", file=sys.stderr)
        sys.exit(1)

    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def validate_import_zip_path(zip_arg: str) -> Path:
    """Validate source path for db2-import and ensure it is an existing .zip archive."""
    if not zip_arg:
        print("ERROR: Missing required zipfile argument for db2-import.", file=sys.stderr)
        sys.exit(1)

    p = Path(zip_arg).resolve()
    if not p.exists():
        print(f"ERROR: Zip file not found: '{zip_arg}'", file=sys.stderr)
        sys.exit(1)
    if not p.is_file() or p.suffix.lower() != ".zip":
        print(f"ERROR: Import target must be a .zip file (got '{zip_arg}').", file=sys.stderr)
        sys.exit(1)
    if not zipfile.is_zipfile(p):
        print(f"ERROR: File '{zip_arg}' is not a valid zip archive.", file=sys.stderr)
        sys.exit(1)

    return p


def cmd_db2_export(config: dict, zip_arg: str | None):
    """Export Db2 data using the running ingestion container and save to a .zip archive."""
    if "ingestion" not in config:
        print("ERROR: 'ingestion' container is not defined in config.", file=sys.stderr)
        sys.exit(1)

    spec = config["ingestion"]
    cname = spec["container_name"]
    eng = engine(spec)

    if not is_container_running(spec):
        print(f"ERROR: Container '{cname}' is not running. Please start it before exporting (e.g. 'aidemo.py start ingestion' or 'aidemo.py start all').", file=sys.stderr)
        sys.exit(1)

    target_zip = validate_export_zip_path(zip_arg)
    print(f"\n[db2-export] Target archive: {target_zip}")

    # Ensure backup directory exists with proper permissions and is clean prior to export
    subprocess.run([eng, "exec", "-u", "0", cname, "sh", "-c", "mkdir -p /backup && chmod 777 /backup && rm -rf /backup/* 2>/dev/null || true"], capture_output=True)

    print(f"[db2-export] Running export inside container '{cname}' ...")
    res = run([eng, "exec", cname, "db2-export.sh"])
    if res.returncode != 0:
        print(f"ERROR: db2-export script failed (exit code {res.returncode}).", file=sys.stderr)
        sys.exit(res.returncode)

    with tempfile.TemporaryDirectory() as temp_dir:
        temp_path = Path(temp_dir)
        print(f"[db2-export] Copying exported files from '{cname}:/backup' ...")
        cp_res = subprocess.run([eng, "cp", f"{cname}:/backup/.", str(temp_path)], capture_output=True, text=True)
        if cp_res.returncode != 0:
            print(f"ERROR: Failed to copy exported files from container: {cp_res.stderr.strip()}", file=sys.stderr)
            sys.exit(cp_res.returncode)

        exported_items = list(temp_path.iterdir())
        if not exported_items:
            print("ERROR: No files were exported into /backup inside the container.", file=sys.stderr)
            sys.exit(1)

        print(f"[db2-export] Creating zip archive {target_zip.name} ...")
        with zipfile.ZipFile(target_zip, "w", zipfile.ZIP_DEFLATED) as zf:
            for root, dirs, files in os.walk(temp_path):
                for file in files:
                    full_file = Path(root) / file
                    rel_path = full_file.relative_to(temp_path)
                    zf.write(full_file, arcname=str(rel_path))

    # Clean up container backup dir
    subprocess.run([eng, "exec", "-u", "0", cname, "sh", "-c", "rm -rf /backup/* 2>/dev/null || true"], capture_output=True)

    print(f"[db2-export] Export completed successfully: {target_zip} ({target_zip.stat().st_size:,} bytes)\n")


def cmd_db2_import(config: dict, zip_arg: str):
    """Import Db2 data from a .zip archive into the database via the running ingestion container."""
    if "ingestion" not in config:
        print("ERROR: 'ingestion' container is not defined in config.", file=sys.stderr)
        sys.exit(1)

    spec = config["ingestion"]
    cname = spec["container_name"]
    eng = engine(spec)

    if not is_container_running(spec):
        print(f"ERROR: Container '{cname}' is not running. Please start it before importing (e.g. 'aidemo.py start ingestion' or 'aidemo.py start all').", file=sys.stderr)
        sys.exit(1)

    source_zip = validate_import_zip_path(zip_arg)
    print(f"\n[db2-import] Source archive: {source_zip}")

    with tempfile.TemporaryDirectory() as temp_dir:
        temp_path = Path(temp_dir)
        print(f"[db2-import] Extracting {source_zip.name} ...")
        with zipfile.ZipFile(source_zip, "r") as zf:
            zf.extractall(temp_path)

        # Clear container backup directory with write permissions
        subprocess.run([eng, "exec", "-u", "0", cname, "sh", "-c", "mkdir -p /backup && chmod 777 /backup && rm -rf /backup/* 2>/dev/null || true"], capture_output=True)

        print(f"[db2-import] Copying data to container '{cname}:/backup' ...")
        cp_res = subprocess.run([eng, "cp", f"{str(temp_path)}/.", f"{cname}:/backup"], capture_output=True, text=True)
        if cp_res.returncode != 0:
            print(f"ERROR: Failed to copy import files to container: {cp_res.stderr.strip()}", file=sys.stderr)
            sys.exit(cp_res.returncode)
        # Ensure extracted files inside container are readable by non-root user
        subprocess.run([eng, "exec", "-u", "0", cname, "sh", "-c", "chmod -R 777 /backup"], capture_output=True)

    print(f"[db2-import] Running import inside container '{cname}' ...")
    res = run([eng, "exec", cname, "db2-import.sh"])

    # Clean up container backup dir
    subprocess.run([eng, "exec", "-u", "0", cname, "sh", "-c", "rm -rf /backup/* 2>/dev/null || true"], capture_output=True)

    if res.returncode != 0:
        print(f"ERROR: db2-import script failed (exit code {res.returncode}).", file=sys.stderr)
        sys.exit(res.returncode)

    print(f"[db2-import] Import completed successfully from: {source_zip}\n")


def cmd_db2_reset(config: dict):
    """Drop all Db2 tables and recreate the schema via the running ingestion container."""
    if "ingestion" not in config:
        print("ERROR: 'ingestion' container is not defined in config.", file=sys.stderr)
        sys.exit(1)

    spec = config["ingestion"]
    cname = spec["container_name"]
    eng = engine(spec)

    if not is_container_running(spec):
        print(f"ERROR: Container '{cname}' is not running. Please start it before resetting (e.g. 'aidemo.py start ingestion' or 'aidemo.py start all').", file=sys.stderr)
        sys.exit(1)

    print(f"\n[db2-reset] WARNING: This will permanently delete ALL data in the Db2 database.")
    print(f"[db2-reset] All tables will be dropped and recreated as empty.")
    answer = input("[db2-reset] Are you sure? [y/N]: ").strip().lower()
    if answer not in ("y", "yes"):
        print("[db2-reset] Aborted.")
        sys.exit(0)

    print(f"[db2-reset] Running reset inside container '{cname}' ...")
    res = run([eng, "exec", cname, "db2-reset.sh"])
    if res.returncode != 0:
        print(f"ERROR: db2-reset script failed (exit code {res.returncode}).", file=sys.stderr)
        sys.exit(res.returncode)

    print(f"[db2-reset] Schema reset completed successfully.\n")


# ---------------------------------------------------------------------------
# OpenShift install / uninstall
# ---------------------------------------------------------------------------

def check_oc():
    """Exit with an error unless the oc client is installed and logged in."""
    if shutil.which("oc") is None:
        print("ERROR: 'oc' (OpenShift client) was not found in PATH. Install it and log in to your cluster.", file=sys.stderr)
        sys.exit(1)
    res = subprocess.run(["oc", "whoami"], capture_output=True, text=True)
    if res.returncode != 0:
        print("ERROR: 'oc' is not logged in to an OpenShift cluster. Run 'oc login' first.", file=sys.stderr)
        if res.stderr.strip():
            print(f"  {res.stderr.strip()}", file=sys.stderr)
        sys.exit(1)


def load_openshift_settings(namespace: str | None = None) -> dict:
    """Read the optional [openshift] section of config.ini (defaults apply when absent).

    A namespace given on the command line overrides [openshift] NAMESPACE.
    """
    cp = read_ini()

    def get(key: str, default: str) -> str:
        return cp.get(OPENSHIFT_SECTION, key, fallback=default).strip() or default

    return {
        "namespace": namespace or get("namespace", "aidemo"),
        "storage_class": cp.get(OPENSHIFT_SECTION, "storage_class", fallback="").strip(),
        "route_host": cp.get(OPENSHIFT_SECTION, "route_host", fallback="").strip(),
        "get": get,
    }


def make_build_archive(context_path: Path, archive_path: Path) -> Path:
    """Pack a build context into a .tar.gz, honoring .dockerignore (oc start-build --from-dir ignores it)."""
    patterns = []
    ignore_file = context_path / ".dockerignore"
    if ignore_file.exists():
        for line in ignore_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith(("#", "!")):
                patterns.append(line.strip("/"))

    def ignored(rel: str) -> bool:
        return any(fnmatch.fnmatch(rel, p) or rel.startswith(p + "/") for p in patterns)

    with tarfile.open(archive_path, "w:gz") as tar:
        for root, dirs, files in os.walk(context_path):
            rel_root = Path(root).relative_to(context_path).as_posix()
            prefix = "" if rel_root == "." else rel_root + "/"
            dirs[:] = [d for d in dirs if not ignored(prefix + d)]
            for f in files:
                if not ignored(prefix + f):
                    tar.add(Path(root) / f, arcname=prefix + f)
    print(f"  Build context archive: {archive_path.stat().st_size / 1024 / 1024:.1f} MB")
    return archive_path


def render_template(filename: str, values: dict) -> str:
    """Fill a kubernetes/ template using string.Template (fails on a missing value)."""
    text = (KUBERNETES_DIR / filename).read_text(encoding="utf-8")
    return string.Template(text).substitute(values)


def oc_apply(manifest: str, label: str):
    """Apply a manifest with 'oc apply -f -'; exit on failure."""
    print(f"  $ oc apply -f -   # {label}")
    res = subprocess.run(["oc", "apply", "-f", "-"], input=manifest, text=True)
    if res.returncode != 0:
        print(f"ERROR: oc apply failed for {label} (exit {res.returncode}).", file=sys.stderr)
        sys.exit(res.returncode)


def oc_get(args: list) -> str | None:
    """Run 'oc get ...' quietly; return stripped stdout, or None on failure."""
    res = subprocess.run(["oc", "get"] + args, capture_output=True, text=True)
    return res.stdout.strip() if res.returncode == 0 else None


def k8s_name(value: str) -> str:
    """Make a string usable as a Kubernetes resource name."""
    return re.sub(r"[^a-z0-9-]", "-", value.lower())


def container_ports(spec: dict) -> list:
    """Container-side ports from PORTS entries such as '8080:8080' (the host side is ignored)."""
    return [int(p.split(":")[-1].split("/")[0]) for p in spec["ports"]]


def named_volumes(name: str, spec: dict) -> list:
    """Return (volume_name, mount_path) for named volumes; host-path volumes are skipped."""
    result = []
    for v in spec["volumes"]:
        parts = v.split(":")
        src = parts[0]
        if len(parts) < 2 or src.startswith(("/", ".", "~")) or len(src) == 1:
            print(f"[{name}] WARNING: host-path volume '{v}' is not supported on OpenShift, skipped.")
            continue
        result.append((src, parts[1]))
    return result


def render_pvcs(name: str, spec: dict, ns: str, settings: dict) -> list:
    manifests = []
    for vol, _ in named_volumes(name, spec):
        pvc_name = k8s_name(f"{spec['container_name']}-{vol}")
        sc = settings["storage_class"]
        manifests.append(render_template("pvc.yaml", {
            "NAMESPACE": ns,
            "NAME": spec["container_name"],
            "PVC_NAME": pvc_name,
            "STORAGE_CLASS_LINE": f"  storageClassName: {sc}" if sc else "",
            "STORAGE_SIZE": settings["get"](f"{name}_storage", settings["get"]("default_storage", "10Gi")),
        }))
    return manifests


def render_workload(name: str, spec: dict, ns: str, image: str, env_vars: list) -> str:
    """Render Secret + Deployment + Service for one service."""
    cname = spec["container_name"]
    ports = container_ports(spec)
    if not ports:
        print(f"ERROR: [{name}] has no PORTS defined.", file=sys.stderr)
        sys.exit(1)
    vols = named_volumes(name, spec)

    if env_vars:
        pairs = [e.split("=", 1) for e in env_vars]
        secret_data = "stringData:\n" + "\n".join(f"  {k}: {json.dumps(v)}" for k, v in pairs)
    else:
        secret_data = "stringData: {}"

    if vols:
        mounts = "          volumeMounts:\n" + "\n".join(
            f"            - name: {k8s_name(v)}\n              mountPath: {path}" for v, path in vols
        )
        volumes = "      volumes:\n" + "\n".join(
            f"        - name: {k8s_name(v)}\n          persistentVolumeClaim:\n            claimName: {k8s_name(f'{cname}-{v}')}"
            for v, _ in vols
        )
    else:
        mounts = volumes = ""

    return render_template("workload.yaml", {
        "NAMESPACE": ns,
        "NAME": cname,
        "IMAGE": image,
        "CONFIG_HASH": hashlib.sha256("\n".join(env_vars).encode("utf-8")).hexdigest()[:16],
        "SECRET_DATA": secret_data,
        "SERVICE_ACCOUNT_LINE": f"      serviceAccountName: {cname}" if spec["privileged"] else "",
        "SECURITY_CONTEXT": "          securityContext:\n            privileged: true" if spec["privileged"] else "",
        "CONTAINER_PORTS": "\n".join(f"            - containerPort: {p}\n              name: port-{p}" for p in ports),
        "SERVICE_PORTS": "\n".join(f"    - name: port-{p}\n      port: {p}\n      targetPort: {p}" for p in ports),
        "PROBE_PORT": ports[0],
        "VOLUME_MOUNTS": mounts,
        "VOLUMES": volumes,
    })


def cmd_ocp_install(config: dict, skip_build: bool, namespace: str | None = None):
    """Install the whole application to OpenShift (declarative; safe to re-run)."""
    check_oc()
    settings = load_openshift_settings(namespace)
    ns = settings["namespace"]
    names = [n for n in START_ORDER if n in config]
    print(f"[ocp-install] Namespace: {ns}")

    # 1. Namespace
    oc_apply(render_template("namespace.yaml", {"NAMESPACE": ns}), "namespace")

    # 2. ServiceAccounts with the privileged SCC (db2)
    for n in names:
        spec = config[n]
        if spec["privileged"]:
            sa = spec["container_name"]
            oc_apply(render_template("serviceaccount.yaml", {"NAMESPACE": ns, "NAME": sa}), f"serviceaccount {sa}")
            res = run(["oc", "adm", "policy", "add-scc-to-user", "privileged", "-z", sa, "-n", ns])
            if res.returncode != 0:
                print("ERROR: could not grant the 'privileged' SCC (cluster-admin is required).", file=sys.stderr)
                sys.exit(res.returncode)

    # 3. Build images in the cluster; resolve the image reference of every service
    images = {n: config[n]["image"] for n in names}
    for n in names:
        spec = config[n]
        if not spec["build_context"]:
            continue
        cname = spec["container_name"]
        context_path = REPO_ROOT / spec["build_context"]
        if not context_path.exists():
            print(f"ERROR: build context path does not exist: {context_path}", file=sys.stderr)
            sys.exit(1)
        oc_apply(
            render_template("imagestream-buildconfig.yaml", {"NAMESPACE": ns, "NAME": cname}),
            f"imagestream/buildconfig {cname}",
        )
        if not skip_build:
            print(f"[{n}] Building image in the cluster from {context_path} ...")
            with tempfile.TemporaryDirectory() as tmp:
                archive = make_build_archive(context_path, Path(tmp) / f"{cname}.tar.gz")
                res = run(["oc", "start-build", cname, "-n", ns, f"--from-archive={archive}", "--follow", "--wait"])
            if res.returncode != 0:
                print(f"ERROR: build of '{n}' failed (exit {res.returncode}).", file=sys.stderr)
                sys.exit(res.returncode)
        ref = oc_get([f"istag/{cname}:latest", "-n", ns, "-o", "jsonpath={.image.dockerImageReference}"])
        if not ref:
            print(f"ERROR: image '{cname}:latest' not found in namespace '{ns}'. Run without --skip-build.", file=sys.stderr)
            sys.exit(1)
        images[n] = ref

    # 4. Route for the UI; AUTH_URL must be the Route URL
    auth_url = None
    if "ui" in config:
        ui = config["ui"]
        host = settings["route_host"]
        route = render_template("route.yaml", {
            "NAMESPACE": ns,
            "NAME": ui["container_name"],
            "ROUTE_HOST_LINE": f"  host: {host}" if host else "",
            "TARGET_PORT": f"port-{container_ports(ui)[0]}",
        })
        oc_apply(route, "route ui")
        host = oc_get(["route", ui["container_name"], "-n", ns, "-o", "jsonpath={.spec.host}"])
        if not host:
            print("ERROR: could not read the Route host.", file=sys.stderr)
            sys.exit(1)
        auth_url = f"https://{host}"

    # 5. Storage and workloads
    for n in names:
        spec = config[n]
        env_vars = list(spec["env_vars"])
        if n == "ui" and auth_url:
            env_vars = [e for e in env_vars if not e.startswith("AUTH_URL=")] + [f"AUTH_URL={auth_url}"]
        for pvc in render_pvcs(n, spec, ns, settings):
            oc_apply(pvc, f"pvc {n}")
        oc_apply(render_workload(n, spec, ns, images[n], env_vars), f"workload {n}")

    # 6. Wait for the rollouts in dependency order
    for n in names:
        cname = config[n]["container_name"]
        print(f"[{n}] Waiting for rollout ...")
        res = run(["oc", "rollout", "status", f"deployment/{cname}", "-n", ns, "--timeout=30m"])
        if res.returncode != 0:
            print(f"ERROR: rollout of '{n}' did not complete. Check: oc get pods -n {ns}", file=sys.stderr)
            sys.exit(res.returncode)

    print("\n[ocp-install] Done.")
    if auth_url:
        print(f"[ocp-install] UI: {auth_url}")


def cmd_ocp_status(config: dict, namespace: str | None = None):
    """Show the UI URL and the state of services, pods and volumes in the OpenShift namespace."""
    check_oc()
    ns = load_openshift_settings(namespace)["namespace"]

    if oc_get(["namespace", ns, "-o", "name"]) is None:
        print(f"Namespace '{ns}' does not exist. Run 'aidemo.py ocp-install' to install.")
        return

    print(f"Namespace: {ns}")
    print(f"Cluster:   {subprocess.run(['oc', 'whoami', '--show-server'], capture_output=True, text=True).stdout.strip()}")

    deployments = {}
    raw = oc_get(["deployments", "-n", ns, "-o", "json"])
    if raw:
        for d in json.loads(raw)["items"]:
            deployments[d["metadata"]["name"]] = d

    rows = []
    for n in START_ORDER:
        if n not in config:
            continue
        cname = config[n]["container_name"]
        d = deployments.get(cname)
        if d:
            ready = f"{d['status'].get('readyReplicas', 0)}/{d['spec']['replicas']}"
            image = d["spec"]["template"]["spec"]["containers"][0]["image"]
            image = image.split("@")[0].rsplit("/", 1)[-1] if "@" in image else image
        else:
            ready, image = "not deployed", ""
        ports = ", ".join(str(p) for p in container_ports(config[n]))
        rows.append((n, cname, ready, ports, image))

    header = ("SERVICE", "NAME", "READY", "PORTS", "IMAGE")
    widths = [max(len(str(r[i])) for r in rows + [header]) + 2 for i in range(len(header))]
    print()
    for r in [header] + rows:
        print("".join(str(c).ljust(w) for c, w in zip(r, widths)).rstrip())

    print("\nPods:", flush=True)
    subprocess.run(["oc", "get", "pods", "-n", ns, "--field-selector=status.phase!=Succeeded"])
    print("\nVolumes:", flush=True)
    subprocess.run(["oc", "get", "pvc", "-n", ns])
    if "ui" in config:
        host = oc_get(["route", config["ui"]["container_name"], "-n", ns, "-o", "jsonpath={.spec.host}"])
        print()
        print(f"UI URL:    {'https://' + host if host else 'not found'}")
        print()


def cmd_ocp_uninstall(config: dict, assume_yes: bool, namespace: str | None = None):
    """Delete the whole namespace (all resources, PVCs and data) and the SCC bindings."""
    check_oc()
    ns = load_openshift_settings(namespace)["namespace"]

    if oc_get(["namespace", ns, "-o", "name"]) is None:
        print(f"[ocp-uninstall] Namespace '{ns}' does not exist. Nothing to do.")
        return
    labeled = oc_get(["namespaces", "-l", "app.kubernetes.io/part-of=aidemo", "-o", "name"]) or ""
    if f"namespace/{ns}" not in labeled.split():
        print(f"ERROR: namespace '{ns}' was not created by ocp-install (label app.kubernetes.io/part-of=aidemo is missing). Refusing to delete it.", file=sys.stderr)
        sys.exit(1)

    print(f"\n[ocp-uninstall] WARNING: This deletes namespace '{ns}' with ALL resources, volumes and data.")
    if not assume_yes:
        answer = input("[ocp-uninstall] Are you sure? [y/N]: ").strip().lower()
        if answer not in ("y", "yes"):
            print("[ocp-uninstall] Aborted.")
            sys.exit(0)

    for n in START_ORDER:
        if n in config and config[n]["privileged"]:
            run(["oc", "adm", "policy", "remove-scc-from-user", "privileged", "-z", config[n]["container_name"], "-n", ns])

    res = run(["oc", "delete", "namespace", ns, "--wait=true"])
    if res.returncode != 0:
        print(f"ERROR: could not delete namespace '{ns}' (exit {res.returncode}).", file=sys.stderr)
        sys.exit(res.returncode)
    print("[ocp-uninstall] Done.")



# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------

def parse_args():
    parser = argparse.ArgumentParser(
        prog="aidemo.py",
        description="AI Demo container management CLI",
    )
    sub = parser.add_subparsers(dest="command", metavar="<command>")
    sub.required = True

    # start
    p_start = sub.add_parser("start", help="Start one or more containers (or 'all')")
    p_start.add_argument(
        "container",
        nargs="+",
        help="One or more container names, or 'all'",
    )

    # stop
    p_stop = sub.add_parser("stop", help="Stop one or more containers (or 'all')")
    p_stop.add_argument("container", nargs="+", help="One or more container names, or 'all'")

    # restart
    p_restart = sub.add_parser("restart", help="Restart one or more containers (or 'all')")
    p_restart.add_argument("container", nargs="+", help="One or more container names, or 'all'")

    # pull
    p_pull = sub.add_parser("pull", help="Pull one or more container images (or 'all') from registry")
    p_pull.add_argument("container", nargs="+", help="One or more container names, or 'all'")

    # logs
    p_logs = sub.add_parser("logs", help="Tail live logs (use 'all' for all containers)")
    p_logs.add_argument(
        "container",
        nargs="+",
        help="One or more container names, or 'all'",
    )

    # build
    p_build = sub.add_parser("build", help="Build locally-defined container images")
    p_build.add_argument("container", nargs="+", help="One or more container names (e.g. ingestion ui)")

    # redeploy
    p_redeploy = sub.add_parser("redeploy", help="Build image(s), then restart the container(s)")
    p_redeploy.add_argument("container", nargs="+", help="One or more container names (e.g. ingestion ui)")

    # status
    sub.add_parser("status", help="Show running/stopped state of all containers")

    # db2-export
    p_export = sub.add_parser(
        "db2-export",
        help="Export Db2 database to a .zip archive via running ingestion container",
    )
    p_export.add_argument(
        "zipfile",
        nargs="?",
        default=None,
        help="Target .zip file path (default: db2-export-YYYYMMDD-HHMMSS.zip in current directory)",
    )

    # db2-import
    p_import = sub.add_parser(
        "db2-import",
        help="Import Db2 database from a .zip archive via running ingestion container",
    )
    p_import.add_argument(
        "zipfile",
        help="Source .zip file path to import",
    )

    # db2-reset
    sub.add_parser(
        "db2-reset",
        help="Drop all Db2 tables and recreate schema via running ingestion container (WARNING: irreversible)",
    )

    ns_help = "OpenShift namespace (overrides [openshift] NAMESPACE in config.ini; default: aidemo)"

    # ocp-install
    p_ocp_install = sub.add_parser(
        "ocp-install",
        help="Install the whole application to OpenShift (build images, apply kubernetes/ templates from config.ini)",
    )
    p_ocp_install.add_argument(
        "--skip-build",
        action="store_true",
        help="Do not rebuild the ui and ingestion images; reuse the images already in the cluster",
    )
    p_ocp_install.add_argument("-n", "--namespace", help=ns_help)

    # ocp-status
    p_ocp_status = sub.add_parser("ocp-status", help="Show the OpenShift installation: UI URL, services, pods, volumes")
    p_ocp_status.add_argument("-n", "--namespace", help=ns_help)

    # ocp-uninstall
    p_ocp_uninstall = sub.add_parser(
        "ocp-uninstall",
        help="Delete the OpenShift namespace with all resources, volumes and data (WARNING: irreversible)",
    )
    p_ocp_uninstall.add_argument("--yes", action="store_true", help="Do not ask for confirmation")
    p_ocp_uninstall.add_argument("-n", "--namespace", help=ns_help)

    return parser.parse_args()


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def validate_names(names: list, config: dict, allow_all: bool = True):
    """Exit with an error if any name (other than 'all', if allowed) is not a known container."""
    for n in names:
        if not (allow_all and n == "all") and n not in config:
            print(f"ERROR: unknown container '{n}'. Known: {', '.join(config)}", file=sys.stderr)
            sys.exit(1)


def main():
    args = parse_args()
    config = load_config()

    if args.command in ("start", "stop", "restart", "pull"):
        validate_names(args.container, config)
    elif args.command in ("build", "redeploy"):
        validate_names(args.container, config, allow_all=False)
    is_all = "all" in getattr(args, "container", [])

    if args.command == "start":
        if is_all:
            start_all(config)
        else:
            for name in args.container:
                cmd_start(name, config[name])

    elif args.command == "stop":
        if is_all:
            stop_all(config)
        else:
            for name in args.container:
                cmd_stop(name, config[name])

    elif args.command == "restart":
        if is_all:
            stop_all(config)
            start_all(config)
        else:
            for name in args.container:
                cmd_restart(name, config[name])

    elif args.command == "pull":
        if is_all:
            pull_all(config)
        else:
            for name in args.container:
                cmd_pull(name, config[name])

    elif args.command == "logs":
        cmd_logs(args.container, config)

    elif args.command == "build":
        for name in args.container:
            cmd_build(name, config)

    elif args.command == "redeploy":
        for name in args.container:
            cmd_build(name, config)
            cmd_restart(name, config[name])

    elif args.command == "status":
        cmd_status(config)

    elif args.command == "db2-export":
        cmd_db2_export(config, args.zipfile)

    elif args.command == "db2-import":
        cmd_db2_import(config, args.zipfile)

    elif args.command == "db2-reset":
        cmd_db2_reset(config)

    elif args.command == "ocp-install":
        cmd_ocp_install(config, args.skip_build, args.namespace)

    elif args.command == "ocp-status":
        cmd_ocp_status(config, args.namespace)

    elif args.command == "ocp-uninstall":
        cmd_ocp_uninstall(config, args.yes, args.namespace)


if __name__ == "__main__":
    main()
