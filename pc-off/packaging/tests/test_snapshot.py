"""Offline packaging tests. No real services, production data, or Windows changes."""
from pathlib import Path
import sqlite3, tempfile, unittest, subprocess, sys
SCRIPT = Path(__file__).resolve().parents[1] / "ops" / "db_snapshot.py"
def run(*args):
    return subprocess.run([sys.executable, str(SCRIPT), *map(str,args)], capture_output=True, text=True)
class SnapshotTests(unittest.TestCase):
    def test_wal_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); src=root/"실행 파일#.sqlite"; snap=root/"백업 파일.sqlite"; restored=root/"복구.sqlite"
            with sqlite3.connect(src) as live:
                live.execute("PRAGMA journal_mode=WAL"); live.execute("CREATE TABLE rows(id INTEGER)"); live.execute("INSERT INTO rows VALUES(4)"); live.commit()
                self.assertTrue(Path(str(src)+"-wal").exists()); r=run("backup",src,snap); self.assertEqual(r.returncode,0,r.stderr)
                live.execute("INSERT INTO rows VALUES(5)"); live.commit()
                self.assertEqual(run("restore-new",snap,restored).returncode,0)
                with sqlite3.connect(restored) as c: self.assertEqual(c.execute("SELECT id FROM rows").fetchall(),[(4,)])
            self.assertEqual(run("verify",snap).returncode,0)
    def test_reject_existing_and_sidecars(self):
        with tempfile.TemporaryDirectory() as tmp:
            src,dst=Path(tmp)/"main.db",Path(tmp)/"old.db"
            with sqlite3.connect(src) as c: c.execute("CREATE TABLE test(v)")
            dst.write_bytes(b"never replace")
            self.assertNotEqual(run("backup",src,dst).returncode,0); self.assertEqual(dst.read_bytes(),b"never replace")
            dst.unlink(); Path(str(dst)+"-wal").write_bytes(b"old")
            self.assertNotEqual(run("restore-new",src,dst).returncode,0); self.assertFalse(dst.exists())
    def test_missing_or_invalid_is_not_a_backup(self):
        with tempfile.TemporaryDirectory() as tmp:
            src=Path(tmp)/"missing"; dst=Path(tmp)/"dest"
            self.assertNotEqual(run("backup",src,dst).returncode,0); self.assertFalse(src.exists()); self.assertFalse(dst.exists())
            src.write_bytes(b"nope")
            self.assertNotEqual(run("backup",src,dst).returncode,0); self.assertFalse(dst.exists())
            self.assertFalse(any(Path(tmp).glob("*.partial")))
if __name__=="__main__": unittest.main()
