import sqlite3
import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timezone
from pathlib import Path
from threading import Barrier
from pcoff_api import create_app,add_admin,add_device,db,digest,one,revoke_device

class Transactions(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.path=str(Path(t.name)/"pc.sqlite")
        clock=lambda:datetime(2026,12,28,8,40,tzinfo=timezone.utc)
        self.app=create_app(self.path,True,clock);self.clock=clock
        with self.app.app_context():
            add_admin("manager","correct long pass123!","manager","A")
            self.token=add_device("employee","Employee","A","desk")
        self.bearer={"Authorization":"Bearer "+self.token}
    def submit(self,ident):
        return self.app.test_client().post("/api/v1/requests",headers=self.bearer,json={"minutes":30,"request_id":ident,"reason":"work"})
    def adm(self):
        c=self.app.test_client();l=c.post("/api/admin/login",json={"username":"manager","password":"correct long pass123!"})
        return c,{"X-CSRF-Token":l.json["csrf"]}
    def test_two_persons_cannot_decide_concurrently(self):
        ident=str(uuid.uuid4());r=self.submit(ident);self.assertEqual(r.json["requested_until"],"2026-12-28T09:10:00Z")
        actors=[self.adm(),self.adm()];barrier=Barrier(2)
        def decide(i):
            c,h=actors[i];barrier.wait(5);return c.post(f"/api/admin/requests/{ident}/decision",headers=h,json={"decision":["approve","reject"][i]}).status_code
        with ThreadPoolExecutor(2) as pool:self.assertEqual(sorted(pool.map(decide,range(2))),[200,409])
        with self.app.app_context():self.assertEqual(one("SELECT count(*) FROM audit WHERE target=? AND action IN ('approved','rejected')",(ident,))[0],1)
    def test_retry_same_uuid_concurrent(self):
        ident=str(uuid.uuid4());b=Barrier(2)
        def submit(_):b.wait(5);return self.submit(ident).status_code
        with ThreadPoolExecutor(2) as pool:self.assertEqual(sorted(pool.map(submit,range(2))),[200,201])
    def test_reopen_and_revoke(self):
        ident=str(uuid.uuid4());self.submit(ident)
        app=create_app(self.path,True,self.clock)
        c=app.test_client();self.assertEqual(c.get("/api/v1/status",headers=self.bearer).json["pending_request"]["id"],ident)
        with app.app_context():
            row=one("SELECT token,id FROM devices");self.assertNotEqual(row["token"],self.token)
            revoke_device(row["id"])
        self.assertEqual(c.get("/api/v1/status",headers=self.bearer).status_code,401)
if __name__=="__main__":unittest.main()
