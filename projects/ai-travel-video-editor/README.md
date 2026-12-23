# AI Travel Video Editor

A Windows-first, local-first pipeline for DJI Osmo Action 6 family/travel footage.

## Current milestone: safe ingestion foundation

This initial implementation:
- watches a configured SD-card import folder (or a copied SD-card folder);
- waits until a video file is stable before processing it;
- copies the source to an SSD archive without modifying the card;
- computes SHA-256 and records the result in SQLite;
- optionally creates a second verified copy inside a Google Drive for desktop sync folder;
- reads media metadata with FFprobe when installed.

It does **not yet** claim to perform AI highlight selection or final editing. Those are subsequent milestones.

## Requirements

- Windows 10/11 or Linux
- Python 3.11+
- FFmpeg/FFprobe installed and available on PATH (metadata extraction; required for later render stages)
- Google Drive for desktop installed only if cloud backup is enabled
- Enough SSD and Google Drive storage for the original footage

Osmo Action 6 records MP4/HEVC and supports microSD. The ingest pipeline treats files as opaque originals and never transcodes them.

## Setup (Windows PowerShell)

```powershell
cd projects/ai-travel-video-editor
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item config\settings.example.yaml config\settings.yaml
notepad config\settings.yaml
```

Set:
- `source_dir`: the SD-card DCIM folder (or a staging folder after inserting the card);
- `archive_dir`: a folder on the PC SSD;
- `google_drive_dir`: a folder that Google Drive for desktop is configured to sync, if cloud backup is enabled.

Do not point `archive_dir` at the SD card. Do not enable cloud backup until the Google Drive sync folder is verified and has sufficient quota.

## Run

```powershell
python -m travel_editor.cli --config config\settings.yaml --scan-once
python -m travel_editor.cli --config config\settings.yaml --watch
```

The first command imports current files once. The second polls the source folder and imports new files automatically. The camera's card should remain untouched; eject it only after the local copy has completed and the manifest reports success.

## Folder layout

```
SSD archive/
  Original/YYYY/YYYY-MM-DD/<filename>
  manifests/<sha256>.json
  editor.sqlite3
Google Drive sync folder/
  AI-Travel-Video-Editor/Original/YYYY/YYYY-MM-DD/<filename>
  AI-Travel-Video-Editor/manifests/<sha256>.json
```

## Safety rules

1. Original media is never edited, renamed on the card, or deleted by this tool.
2. A copy is promoted from a temporary file only after its size matches the source.
3. SHA-256 is calculated for the source and destination; mismatches fail the job.
4. Duplicate content is detected by SHA-256, not filename.
5. Cloud backup is a second local copy in a user-configured Drive sync folder. Google Drive upload completion is confirmed by Drive for desktop, not by this program.
6. Never format the camera/card until the SSD copy and cloud sync are independently verified.

## Roadmap

- M1: safe SD-card ingestion, hash manifest, SQLite job ledger (this commit).
- M2: FFprobe metadata, scene detection, sampled thumbnails, audio transcription.
- M3: family-memory highlight scoring and chronological story plan.
- M4: FFmpeg rendering, music/subtitle integration, automated output QA.
- M5: dashboard, resumable jobs, Google Drive sync verification and retention controls.

AI processing and rendering will run on the Windows editing PC, not the N100 server. The N100 can remain an optional low-load coordination/backup endpoint.
