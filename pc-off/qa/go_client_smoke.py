"""Start a synthetic loopback Flask instance; run the actual Go API client integration test."""
import os, sys, tempfile, threading, subprocess
from datetime import datetime, timezone
from pathlib import Path
from wsgiref.simple_server import make_server, WSGIRequestHandler
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'server'))
from pcoff_api import create_app,add_admin,add_device
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory(prefix='pcoff-go-qa-') as td:
    app=create_app(str(Path(td)/'fixture.db'),testing=True,clock=lambda:datetime(2026,12,28,8,15,tzinfo=timezone.utc))
    with app.app_context():
        add_admin('fixture-manager','fixture-only-12345','manager','QA')
        token=add_device('qa-001','fixture-employee','QA','fixture-PC')
    srv=make_server('127.0.0.1',0,app,handler_class=Quiet)
    t=threading.Thread(target=srv.serve_forever,daemon=True);t.start()
    try:
        env=os.environ.copy()
        env.update(PCOFF_LIVE_FIXTURE=f'http://127.0.0.1:{srv.server_port}',PCOFF_LIVE_TOKEN=token)
        subprocess.run([os.environ.get('PCOFF_GO','go'),'test','-count=1','-tags','integration','-run','TestLiveEmployeeToManager','-v','.'],cwd=ROOT/'client',env=env,check=True)
    finally:srv.shutdown();srv.server_close()
