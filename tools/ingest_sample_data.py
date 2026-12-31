#!/usr/bin/env python3
"""
Document ingestion tool for OpenLiberty Document Ingestion Service.

Iterates over all type subdirectories under the given external directory, parses
`metadata.json`, pairs each metadata item with its document file, and POSTs the
document and its metadata to the corresponding typed REST API endpoint defined
in the ingestion API's OpenAPI spec (`/openapi` on the ingestion service).

Each type subdirectory must contain a `metadata.json` and the document files it
lists. The `"document"` field in each metadata record is the file name of a
document in the same subdirectory (e.g. `"building_inspections_granite_en-xxx.md"`).

Usage:
    python tools/ingest_sample_data.py <external_dir>

Example:
    python tools/ingest_sample_data.py ui/sample-documents
"""

import argparse
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

try:
    from rich.console import Console
    from rich.progress import (
        BarColumn,
        Progress,
        SpinnerColumn,
        TaskProgressColumn,
        TextColumn,
        TimeElapsedColumn,
        TimeRemainingColumn,
    )
    from rich.table import Table

    RICH_AVAILABLE = True
except ImportError:
    RICH_AVAILABLE = False


# Base URL defaults to http://localhost:9080, can be overridden via environment variable
BASE_URL = os.environ.get("INGESTION_URL", "http://localhost:9080").rstrip("/")

# Endpoint mapping matching the ingestion API OpenAPI spec (/openapi)
TYPE_ENDPOINT_MAP = {
    "building_inspection": "/documents/ingest/building-inspection",
    "doctor_visit": "/documents/ingest/doctor-visit",
    "project_update": "/documents/ingest/project-update",
    "social_services_visit": "/documents/ingest/social-services-visit",
    "traffic_incident": "/documents/ingest/traffic-incident",
    "generic": "/documents/ingest",
}


def normalize_type_key(doc_type: str) -> str:
    """Normalizes document type strings into endpoint keys."""
    key = doc_type.strip().lower().replace("-", "_").replace(" ", "_")
    if key.endswith("s") and key[:-1] in TYPE_ENDPOINT_MAP:
        return key[:-1]
    if key in TYPE_ENDPOINT_MAP:
        return key
    return "generic"


def check_document_exists(
    base_url: str,
    filename: str,
    timeout: int = 30,
) -> bool:
    """Checks whether a document with the given filename is already in the database."""
    try:
        resp = requests.get(
            f"{base_url}/documents",
            params={"filename": filename},
            timeout=timeout,
        )
        if resp.ok:
            docs = resp.json()
            return isinstance(docs, list) and len(docs) > 0
    except Exception:
        pass
    return False


def upload_document(
    base_url: str,
    file_path: Path,
    metadata: Optional[Dict[str, Any]] = None,
    doc_type: Optional[str] = None,
    timeout: int = 120,
) -> Dict[str, Any]:
    """Uploads a single document file with its metadata to OpenLiberty REST API."""
    if not doc_type and metadata and "document_type" in metadata:
        doc_type = metadata.get("document_type")

    norm_type = normalize_type_key(doc_type) if doc_type else "generic"
    endpoint = base_url + TYPE_ENDPOINT_MAP.get(norm_type, "/documents/ingest")

    with open(file_path, "rb") as f:
        files = {
            "file": (file_path.name, f, "application/octet-stream")
        }
        data = {}
        if metadata:
            data["metadata"] = json.dumps(metadata)

        resp = requests.post(endpoint, files=files, data=data, timeout=timeout)
        if not resp.ok:
            raise RuntimeError(f"HTTP {resp.status_code}: {resp.text}")
        return resp.json()


def discover_ingestion_tasks(documents_root: Path) -> List[Dict[str, Any]]:
    """
    Scans subdirectories of documents_root, finds metadata.json, and pairs
    metadata records with local files in the same directory.
    """
    tasks: List[Dict[str, Any]] = []

    if not documents_root.exists() or not documents_root.is_dir():
        print(f"Error: Documents directory '{documents_root}' does not exist.", file=sys.stderr)
        return tasks

    # Find all metadata.json files in subdirectories
    meta_files = sorted(documents_root.rglob("metadata.json"))

    for mf in meta_files:
        directory = mf.parent
        try:
            with open(mf, "r", encoding="utf-8") as f:
                content = json.load(f)

            records = content if isinstance(content, list) else [content]
            for record in records:
                doc_name = record.get("document")
                if not doc_name:
                    continue

                # Document file is located in the same directory
                file_path = directory / doc_name
                tasks.append({
                    "doc_name": doc_name,
                    "file_path": file_path,
                    "metadata": record,
                    "doc_type": record.get("document_type"),
                    "directory": directory,
                })
        except Exception as e:
            print(f"Warning: Failed to parse '{mf}': {e}", file=sys.stderr)

    return tasks


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Ingest all documents from an external directory into the OpenLiberty Document Ingestion Service.",
    )
    parser.add_argument(
        "external_dir",
        help=(
            "Path to the external directory containing type subdirectories. "
            "Each subdirectory must have a metadata.json and the document files it lists."
        ),
    )
    args = parser.parse_args()

    documents_dir = Path(args.external_dir).resolve()
    if not documents_dir.exists() or not documents_dir.is_dir():
        print(f"Error: '{documents_dir}' is not a valid directory.", file=sys.stderr)
        sys.exit(1)

    print(f"Ingestion service URL : {BASE_URL}")
    print(f"Documents directory   : {documents_dir}")

    tasks = discover_ingestion_tasks(documents_dir)
    if not tasks:
        print("No documents found to ingest.")
        return

    print(f"Discovered {len(tasks)} documents for ingestion across {len(set(t['directory'] for t in tasks))} directories.\n")

    concurrency = int(os.environ.get("INGESTION_CONCURRENCY", "1"))
    success_count = 0
    fail_count = 0
    skipped_missing_count = 0
    already_ingested_count = 0
    errors: List[str] = []

    def process_task(task: Dict[str, Any]) -> Tuple[str, str, Optional[str]]:
        doc_name = task["doc_name"]
        file_path = task["file_path"]
        meta = task["metadata"]
        doc_type = task["doc_type"]

        if not file_path.is_file():
            return "missing", doc_name, f"File not found: {file_path}"

        # Check if document already exists in DB
        if check_document_exists(base_url=BASE_URL, filename=file_path.name):
            return "exists", doc_name, "Already ingested"

        try:
            upload_document(
                base_url=BASE_URL,
                file_path=file_path,
                metadata=meta,
                doc_type=doc_type,
            )
            return "ok", doc_name, None
        except Exception as e:
            return "fail", doc_name, str(e)

    if RICH_AVAILABLE:
        console = Console()
        with Progress(
            SpinnerColumn(),
            TextColumn("[progress.description]{task.description}"),
            BarColumn(),
            TaskProgressColumn(),
            TimeElapsedColumn(),
            TimeRemainingColumn(),
            console=console,
        ) as progress:
            prog_task = progress.add_task("[cyan]Ingesting documents...", total=len(tasks))
            with ThreadPoolExecutor(max_workers=concurrency) as executor:
                futures = {executor.submit(process_task, t): t for t in tasks}
                for fut in as_completed(futures):
                    status, doc_name, err = fut.result()
                    if status == "ok":
                        success_count += 1
                    elif status == "exists":
                        already_ingested_count += 1
                    elif status == "missing":
                        skipped_missing_count += 1
                        errors.append(f"{doc_name}: {err}")
                    else:
                        fail_count += 1
                        errors.append(f"{doc_name}: {err}")
                    progress.advance(prog_task)

        table = Table(title="Document Ingestion Summary")
        table.add_column("Status", justify="left", style="bold")
        table.add_column("Count", justify="right")
        table.add_row("[green]Success (Ingested)[/green]", str(success_count))
        table.add_row("[blue]Skipped (Already in DB)[/blue]", str(already_ingested_count))
        table.add_row("[yellow]Skipped (File missing)[/yellow]", str(skipped_missing_count))
        table.add_row("[red]Failed[/red]", str(fail_count))
        table.add_row("Total", str(len(tasks)))
        console.print(table)
    else:
        with ThreadPoolExecutor(max_workers=concurrency) as executor:
            futures = {executor.submit(process_task, t): t for t in tasks}
            for idx, fut in enumerate(as_completed(futures), 1):
                status, doc_name, err = fut.result()
                if status == "ok":
                    success_count += 1
                    status_str = "OK"
                elif status == "exists":
                    already_ingested_count += 1
                    status_str = "ALREADY_INGESTED"
                elif status == "missing":
                    skipped_missing_count += 1
                    status_str = "SKIPPED_MISSING"
                    errors.append(f"{doc_name}: {err}")
                else:
                    fail_count += 1
                    status_str = "FAILED"
                    errors.append(f"{doc_name}: {err}")
                print(f"[{idx}/{len(tasks)}] {doc_name}: {status_str}")

        print(f"\nSummary: Total={len(tasks)}, Success={success_count}, Already Ingested={already_ingested_count}, Missing={skipped_missing_count}, Failed={fail_count}")

    if errors:
        print("\nErrors / Warnings encountered:")
        for err in errors[:50]:
            print(f"  - {err}")
        if len(errors) > 50:
            print(f"  ... and {len(errors) - 50} more.")


if __name__ == "__main__":
    main()
