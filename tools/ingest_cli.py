#!/usr/bin/env python3
"""
CLI tool for ingesting documents into the Ingestion Service (OpenLiberty).
Supports single document ingestion as well as bulk ingestion from metadata directories.
"""

import argparse
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Dict, Any, List, Optional

import requests
try:
    from rich.console import Console
    from rich.progress import (
        Progress,
        SpinnerColumn,
        TextColumn,
        BarColumn,
        TaskProgressColumn,
        TimeElapsedColumn,
        TimeRemainingColumn,
    )
    from rich.table import Table
    RICH_AVAILABLE = True
except ImportError:
    RICH_AVAILABLE = False


TYPE_ENDPOINT_MAP = {
    "building_inspection": "/documents/ingest/building-inspection",
    "doctor_visit": "/documents/ingest/doctor-visit",
    "project_update": "/documents/ingest/project-update",
    "social_services_visit": "/documents/ingest/social-services-visit",
    "traffic_incident": "/documents/ingest/traffic-incident",
    "generic": "/documents/ingest"
}


def normalize_type_key(doc_type: str) -> str:
    key = doc_type.strip().lower().replace("-", "_").replace(" ", "_")
    if key.endswith("s"):
        singular = key[:-1]
        if singular in TYPE_ENDPOINT_MAP:
            return singular
    if key in TYPE_ENDPOINT_MAP:
        return key
    return "generic"


def upload_single_document(
    base_url: str,
    file_path: Path,
    metadata: Optional[Dict[str, Any]] = None,
    doc_type: Optional[str] = None,
    timeout: int = 120
) -> Dict[str, Any]:
    """Uploads a single document file with its metadata to OpenLiberty."""
    base_url = base_url.rstrip("/")
    if not doc_type and metadata and "document_type" in metadata:
        doc_type = metadata["document_type"]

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


def run_single(args: argparse.Namespace) -> None:
    file_path = Path(args.file)
    if not file_path.exists():
        print(f"Error: File '{file_path}' does not exist.", file=sys.stderr)
        sys.exit(1)

    metadata = None
    if args.metadata:
        meta_p = Path(args.metadata)
        if meta_p.exists():
            with open(meta_p, "r", encoding="utf-8") as f:
                metadata = json.load(f)
        else:
            try:
                metadata = json.loads(args.metadata)
            except Exception:
                print(f"Error: Invalid metadata JSON string or path: {args.metadata}", file=sys.stderr)
                sys.exit(1)

    print(f"Ingesting {file_path.name} to {args.url} (type: {args.type or 'auto'})...")
    try:
        res = upload_single_document(args.url, file_path, metadata=metadata, doc_type=args.type)
        print("Success:")
        print(json.dumps(res, indent=2))
    except Exception as e:
        print(f"Failed to ingest: {e}", file=sys.stderr)
        sys.exit(1)


def find_document_file(doc_name: str, docs_dir: Path) -> Optional[Path]:
    """Looks for the document file inside docs_dir or subdirectories."""
    direct = docs_dir / doc_name
    if direct.is_file():
        return direct
    # Recursive search
    matches = list(docs_dir.rglob(doc_name))
    if matches:
        return matches[0]
    return None


def run_bulk(args: argparse.Namespace) -> None:
    meta_dir = Path(args.metadata_dir)
    docs_dir = Path(args.docs_dir) if args.docs_dir else meta_dir

    if not meta_dir.exists():
        print(f"Error: Metadata directory '{meta_dir}' not found.", file=sys.stderr)
        sys.exit(1)

    # Gather all metadata.json files
    meta_files = list(meta_dir.rglob("metadata.json"))
    if not meta_files and (meta_dir / "metadata.json").is_file():
        meta_files = [meta_dir / "metadata.json"]

    if not meta_files:
        print(f"No metadata.json files found under '{meta_dir}'.", file=sys.stderr)
        sys.exit(1)

    tasks: List[Dict[str, Any]] = []
    for mf in meta_files:
        try:
            with open(mf, "r", encoding="utf-8") as f:
                items = json.load(f)
                if isinstance(items, list):
                    for item in items:
                        doc_name = item.get("document")
                        if doc_name:
                            tasks.append({"metadata": item, "doc_name": doc_name, "source": mf})
                elif isinstance(items, dict):
                    doc_name = items.get("document")
                    if doc_name:
                        tasks.append({"metadata": items, "doc_name": doc_name, "source": mf})
        except Exception as e:
            print(f"Warning: Failed reading {mf}: {e}", file=sys.stderr)

    print(f"Found {len(tasks)} document metadata items across {len(meta_files)} metadata files.")
    if not tasks:
        return

    success_count = 0
    fail_count = 0
    skipped_count = 0
    errors: List[str] = []

    def process_item(item: Dict[str, Any]) -> tuple[bool, str, Optional[str]]:
        doc_name = item["doc_name"]
        meta = item["metadata"]
        file_path = find_document_file(doc_name, docs_dir)
        if not file_path:
            return False, doc_name, f"File '{doc_name}' not found under '{docs_dir}'"

        try:
            upload_single_document(
                base_url=args.url,
                file_path=file_path,
                metadata=meta,
                doc_type=meta.get("document_type")
            )
            return True, doc_name, None
        except Exception as e:
            return False, doc_name, str(e)

    if RICH_AVAILABLE:
        console = Console()
        with Progress(
            SpinnerColumn(),
            TextColumn("[progress.description]{task.description}"),
            BarColumn(),
            TaskProgressColumn(),
            TimeElapsedColumn(),
            TimeRemainingColumn(),
            console=console
        ) as progress:
            task_id = progress.add_task("[cyan]Ingesting documents...", total=len(tasks))
            with ThreadPoolExecutor(max_workers=args.concurrency) as executor:
                futures = {executor.submit(process_item, t): t for t in tasks}
                for fut in as_completed(futures):
                    ok, doc_name, err = fut.result()
                    if ok:
                        success_count += 1
                    else:
                        if "not found" in (err or ""):
                            skipped_count += 1
                        else:
                            fail_count += 1
                        errors.append(f"{doc_name}: {err}")
                    progress.advance(task_id)

        # Summary table
        table = Table(title="Ingestion Summary")
        table.add_column("Status", justify="left", style="bold")
        table.add_column("Count", justify="right")
        table.add_row("[green]Success[/green]", str(success_count))
        table.add_row("[yellow]Skipped (File missing)[/yellow]", str(skipped_count))
        table.add_row("[red]Failed[/red]", str(fail_count))
        table.add_row("Total", str(len(tasks)))
        console.print(table)
    else:
        with ThreadPoolExecutor(max_workers=args.concurrency) as executor:
            futures = {executor.submit(process_item, t): t for t in tasks}
            for idx, fut in enumerate(as_completed(futures), 1):
                ok, doc_name, err = fut.result()
                if ok:
                    success_count += 1
                else:
                    if "not found" in (err or ""):
                        skipped_count += 1
                    else:
                        fail_count += 1
                    errors.append(f"{doc_name}: {err}")
                print(f"[{idx}/{len(tasks)}] {doc_name}: {'OK' if ok else 'FAILED'}")

        print(f"\nSummary: Total={len(tasks)}, Success={success_count}, Skipped={skipped_count}, Failed={fail_count}")

    if errors and args.verbose:
        print("\nErrors / Warnings:")
        for err in errors[:50]:
            print(" -", err)


def main():
    parser = argparse.ArgumentParser(description="Ingestion CLI for OpenLiberty Ingestion API")
    parser.add_argument(
        "--url",
        default=os.environ.get("INGESTION_URL", "http://localhost:9080"),
        help="Base URL of the Ingestion REST API (default: http://localhost:9080 or $INGESTION_URL)"
    )

    subparsers = parser.add_subparsers(dest="command", required=True)

    # Single mode
    single_p = subparsers.add_parser("single", help="Ingest a single document")
    single_p.add_argument("--file", "-f", required=True, help="Path to document file")
    single_p.add_argument("--metadata", "-m", help="Path to JSON file or raw JSON string of metadata")
    single_p.add_argument("--type", "-t", help="Document type (building_inspection, doctor_visit, etc.)")

    # Bulk mode
    bulk_p = subparsers.add_parser("bulk", help="Bulk ingest documents using metadata directories")
    bulk_p.add_argument(
        "--metadata-dir",
        "-m",
        default="reports-sample-metadata",
        help="Directory containing metadata.json files (default: reports-sample-metadata)"
    )
    bulk_p.add_argument(
        "--docs-dir",
        "-d",
        help="Directory containing the document files (defaults to metadata-dir if omitted)"
    )
    bulk_p.add_argument(
        "--concurrency",
        "-c",
        type=int,
        default=4,
        help="Number of concurrent uploads (default: 4)"
    )
    bulk_p.add_argument(
        "--verbose",
        "-v",
        action="store_true",
        help="Print verbose error details"
    )

    args = parser.parse_args()
    if args.command == "single":
        run_single(args)
    elif args.command == "bulk":
        run_bulk(args)


if __name__ == "__main__":
    main()
