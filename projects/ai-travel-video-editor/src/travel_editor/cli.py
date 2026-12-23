from __future__ import annotations

import argparse
import time
from pathlib import Path

import yaml

from .ingest import ingest_file, initialize_database


def load_config(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as handle:
        config = yaml.safe_load(handle) or {}
    required = ("source_dir", "archive_dir")
    missing = [key for key in required if not config.get(key)]
    if missing:
        raise ValueError(f"Missing configuration keys: {', '.join(missing)}")
    return config


def run_scan(config: dict) -> int:
    source_root = Path(config["source_dir"]).expanduser()
    archive_root = Path(config["archive_dir"]).expanduser()
    if not source_root.is_dir():
        raise FileNotFoundError(f"Source folder not found: {source_root}")
    if source_root.resolve() == archive_root.resolve() or source_root.resolve() in archive_root.resolve().parents:
        raise ValueError("Archive folder must not be inside the SD-card source folder.")

    db_path = archive_root / "editor.sqlite3"
    initialize_database(db_path)
    extensions = {value.lower() for value in config.get("media", {}).get("extensions", [".mp4", ".mov"])}
    ffprobe_path = config.get("media", {}).get("ffprobe_path", "ffprobe")
    cloud = config.get("google_drive", {})
    cloud_root = Path(cloud["sync_dir"]).expanduser() if cloud.get("enabled") else None
    if cloud_root and not cloud_root.is_dir():
        raise FileNotFoundError(
            f"Google Drive sync folder does not exist: {cloud_root}. "
            "Create/configure it in Google Drive for desktop before enabling cloud backup."
        )

    watch = config.get("watch", {})
    stable_checks = max(1, int(watch.get("stable_checks", 3)))
    stable_interval = max(0.5, float(watch.get("stable_interval_seconds", 3)))

    imported = 0
    for source in sorted(source_root.rglob("*")):
        if not source.is_file() or source.suffix.lower() not in extensions:
            continue
        try:
            record = ingest_file(
                source, archive_root, db_path, ffprobe_path, cloud_root,
                stable_checks=stable_checks, stable_interval=stable_interval,
            )
            if record:
                imported += 1
                print(f"IMPORTED {record.sha256[:12]} {record.archive_path}")
            else:
                print(f"SKIP duplicate/ineligible: {source}")
        except Exception as exc:
            print(f"ERROR {source}: {exc}")
    return imported


def main() -> None:
    parser = argparse.ArgumentParser(description="Safe SD-card media ingestion for AI Travel Video Editor")
    parser.add_argument("--config", type=Path, required=True)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--scan-once", action="store_true")
    group.add_argument("--watch", action="store_true")
    args = parser.parse_args()
    config = load_config(args.config)

    if args.scan_once:
        count = run_scan(config)
        print(f"Completed. New files imported: {count}")
        return

    poll_seconds = max(5, int(config.get("watch", {}).get("poll_seconds", 10)))
    print(f"Watching {config['source_dir']} every {poll_seconds}s. Press Ctrl+C to stop.")
    while True:
        run_scan(config)
        time.sleep(poll_seconds)


if __name__ == "__main__":
    main()
