"""SQLite online backup and non-destructive offline restore. Python stdlib only."""
import argparse
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time

def connect_readonly(source):
    if not source.is_file() or source.stat().st_size < 100:
        raise ValueError("Missing or empty SQLite database.")
    return sqlite3.connect(source.resolve(strict=True).as_uri() + "?mode=ro", uri=True, timeout=5)

def verify(source):
    with closing(connect_readonly(source)) as db:
        # Reject arbitrary corrupt files, and a new/empty DB caused by a mistyped path.
        if not db.execute("SELECT 1 FROM sqlite_schema WHERE type='table' LIMIT 1").fetchone():
            raise ValueError("No application tables in database.")
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("Integrity check failed.")

def ensure_unused(target):
    if any(os.path.lexists(str(target)+suffix) for suffix in ("","-wal","-shm","-journal")):
        raise ValueError("Destination or companion file already exists; choose a NEW name.")

def snapshot(source, target):
    # target parent must already be a local directory controlled by the operator.
    ensure_unused(target)
    with closing(connect_readonly(source)) as src:
        fd, name = tempfile.mkstemp(prefix=".pcoff-",suffix=".partial",dir=target.parent)
        os.close(fd)
        temp=Path(name)
        try:
            with closing(sqlite3.connect(temp)) as out:
                end=time.monotonic()+120
                def progress(status, remaining, total):
                    if time.monotonic()>end: raise TimeoutError("Backup timed out, retry later.")
                src.backup(out,pages=128,progress=progress,sleep=0.1)
                out.execute("PRAGMA journal_mode=DELETE")
            verify(temp)
            with temp.open('rb') as f: os.fsync(f.fileno())
            ensure_unused(target)
            # Atomic no-overwrite publication on local NTFS/ext4; deliberately no unsafe fallback.
            os.link(temp, target)
        finally:
            for suffix in ("","-wal","-shm","-journal"):
                Path(str(temp)+suffix).unlink(missing_ok=True)

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    commands=ap.add_subparsers(dest="cmd",required=True)
    for command in ("backup","restore-new","verify"):
        child=commands.add_parser(command)
        child.add_argument("source",type=Path)
        if command!="verify": child.add_argument("destination",type=Path)
    args=ap.parse_args()
    try:
        if args.cmd=='verify': verify(args.source)
        else: snapshot(args.source,args.destination)
    except (sqlite3.Error,OSError,ValueError) as err:
        ap.exit(1,"Operation failed: "+str(err)+"\n")
    print("OK:",args.cmd)
if __name__=="__main__": main()
