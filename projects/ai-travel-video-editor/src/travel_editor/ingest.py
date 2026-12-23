from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import time
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


@dataclass
class MediaRecord:
    source_path: str
    archive_path: str
    sha256: str
    size_bytes: int
    imported_at: str
    ffprobe: dict[str, Any] | None = None


def sha256_file(path: Path, chunk_size: int = 8 * 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def wait_until_stable(path: Path, checks: int = 3, interval: float = 3.0) -> bool:
    previous = -1
    stable = 0
    for _ in range(max(checks * 4, checks)):
        try:
            current = path.stat().st_size
        except OSError:
            return False
        if current > 0 and current == previous:
            stable += 1
            if stable >= checks:
                return True
        else:
            stable = 0
        previous = current
        time.sleep(interval)
    return False


def probe_media(path: Path, ffprobe_path: str = "ffprobe") -> dict[str, Any] | None:
    command = [
        ffprobe_path, "-v", "error", "-show_format", "-show_streams",
        "-of", "json", str(path),
    ]
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=60, check=True)
        return json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
        return None


def initialize_database(db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as connection:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS media (
                sha256 TEXT PRIMARY KEY,
                source_path TEXT NOT NULL,
                archive_path TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                imported_at TEXT NOT NULL,
                cloud_copy_path TEXT,
                cloud_copy_verified INTEGER NOT NULL DEFAULT 0,
                ffprobe_json TEXT
            )
        """)
        connection.commit()


def _verified_copy(source: Path, destination: Path) -> str:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp = destination.with_name(destination.name + ".partial")
    if temp.exists():
        temp.unlink()
    shutil.copy2(source, temp)
    if temp.stat().st_size != source.stat().st_size:
        temp.unlink(missing_ok=True)
        raise IOError(f"Size mismatch while copying {source}")
    source_hash = sha256_file(source)
    if sha256_file(temp) != source_hash:
        temp.unlink(missing_ok=True)
        raise IOError(f"SHA-256 mismatch while copying {source}")
    os.replace(temp, destination)
    return source_hash


def ingest_file(
    source: Path,
    archive_root: Path,
    db_path: Path,
    ffprobe_path: str = "ffprobe",
    cloud_root: Path | None = None,
    stable_checks: int = 3,
    stable_interval: float = 3.0,
) -> MediaRecord | None:
    source = source.resolve()
    archive_root = archive_root.resolve()
    if not source.is_file() or archive_root == source or archive_root in source.parents:
        return None

    if not wait_until_stable(source, checks=stable_checks, interval=stable_interval):
        raise TimeoutError(f"File did not become stable: {source}")

    source_hash = sha256_file(source)
    year = datetime.fromtimestamp(source.stat().st_mtime).strftime("%Y")
    day = datetime.fromtimestamp(source.stat().st_mtime).strftime("%Y-%m-%d")
    archive_path = archive_root / "Original" / year / day / source.name

    initialize_database(db_path)
    with sqlite3.connect(db_path) as connection:
        existing = connection.execute(
            "SELECT archive_path FROM media WHERE sha256 = ?", (source_hash,)
        ).fetchone()
        if existing and Path(existing[0]).is_file():
            return None

    if archive_path.exists() and sha256_file(archive_path) != source_hash:
        archive_path = archive_path.with_name(f"{archive_path.stem}_{source_hash[:8]}{archive_path.suffix}")

    _verified_copy(source, archive_path)
    metadata = probe_media(archive_path, ffprobe_path)
    cloud_path: Path | None = None
    cloud_verified = 0

    if cloud_root is not None:
        cloud_path = cloud_root / "Original" / year / day / archive_path.name
        _verified_copy(archive_path, cloud_path)
        cloud_verified = 1

    record = MediaRecord(
        source_path=str(source),
        archive_path=str(archive_path),
        sha256=source_hash,
        size_bytes=source.stat().st_size,
        imported_at=datetime.now(timezone.utc).isoformat(),
        ffprobe=metadata,
    )

    manifest_dir = archive_root / "manifests"
    manifest_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = manifest_dir / f"{source_hash}.json"
    manifest = asdict(record)
    manifest["cloud_copy_path"] = str(cloud_path) if cloud_path else None
    manifest["cloud_copy_verified"] = bool(cloud_verified)
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2)
    manifest_path.write_text(manifest_text, encoding="utf-8")
    if cloud_root is not None:
        cloud_manifest_dir = cloud_root / "manifests"
        cloud_manifest_dir.mkdir(parents=True, exist_ok=True)
        (cloud_manifest_dir / manifest_path.name).write_text(
            manifest_text, encoding="utf-8"
        )

    with sqlite3.connect(db_path) as connection:
        connection.execute("""
            INSERT OR REPLACE INTO media
            (sha256, source_path, archive_path, size_bytes, imported_at,
             cloud_copy_path, cloud_copy_verified, ffprobe_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            record.sha256, record.source_path, record.archive_path, record.size_bytes,
            record.imported_at, str(cloud_path) if cloud_path else None,
            cloud_verified, json.dumps(metadata, ensure_ascii=False) if metadata else None,
        ))
        connection.commit()
    return record
