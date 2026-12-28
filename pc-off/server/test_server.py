import tempfile, unittest, uuid
from datetime import datetime,timezone,timedelta
from pathlib import Path
try:
    from pcoff_api import create_app, add_admin, add_device
except ImportError:
    create_app=None

class ServerFlow(unittest.TestCase):
    def setUp(self):
        self.assertIsNotNone(create_app,"server factory not implemented")
        self.tmp=tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.clock=[datetime(2026,12,28,8,25,tzinfo=timezone.utc)]
        self.app=create_app(str(Path(self.tmp.name)/"pilot.db"),testing=True, clock=lambda:self.clock[0])
        with self.app.app_context():
            add_admin("manager","correct long pass123!","manager","A")
            add_admin("other","another long pass123!","manager","B")
            add_admin("chief","admin long pass123!","admin","-")
            self.token=add_device("사원1","사원 1","A","PC1")
        self.h={"Authorization":"Bearer "+self.token}
        self.client=self.app.test_client()
    def login(self,u="manager",p="correct long pass123!"):
        r=self.client.post("/api/admin/login",json={"username":u,"password":p});self.assertEqual(r.status_code,200,r.data)
        return {"X-CSRF-Token":r.json["csrf"]}
    def request(self,mins=30,ident=None):
        return self.client.post("/api/v1/requests",json={"request_id":ident or str(uuid.uuid4()),"minutes":mins,"reason":"배포 확인"},headers=self.h)
    def status(self): return self.client.get("/api/v1/status",headers=self.h).json
    def test_notify_only(self):
        s=self.status();self.assertFalse(s['enforce']);self.assertTrue(s['workday']);self.assertEqual(s['cutoff'],'2026-12-28T08:30:00Z')
        self.assertEqual(s["warning_minutes"],[15,5,0]);self.assertEqual(self.client.get("/api/v1/status").status_code,401)
    def test_full_flow(self):
        ident=str(uuid.uuid4());self.assertEqual(self.request(30,ident).status_code,201);self.assertEqual(self.request(30,ident).status_code,200)
        self.assertEqual(self.request(60,ident).status_code,409);self.assertEqual(self.request().status_code,409)
        self.assertEqual(self.status()["pending_request"]["id"],ident);h=self.login()
        url=f"/api/admin/requests/{ident}/decision"
        self.assertEqual(self.client.post(url,json={"decision":"approve"}).status_code,403)
        self.assertEqual(self.client.post(url,json={"decision":"approve"},headers=h).status_code,200)
        self.assertEqual(self.client.post(url,json={"decision":"reject"},headers=h).status_code,409)
        s=self.status();self.assertIsNone(s["pending_request"]);self.assertEqual(s["approved_until"],'2026-12-28T09:00:00Z')
        self.assertEqual(s["latest_request"]["status"],"approved")
        self.assertEqual(self.request(240).status_code,422)
    def test_scope(self):
        ident=str(uuid.uuid4());self.request(30,ident);h=self.login("other","another long pass123!")
        self.assertEqual(self.client.get("/api/admin/requests").json["items"],[])
        self.assertEqual(self.client.post(f"/api/admin/requests/{ident}/decision",json={"decision":"approve"},headers=h).status_code,404)
        self.assertEqual(self.client.put("/api/admin/policy",json={},headers=h).status_code,403)
    def test_expired(self):
        ident=str(uuid.uuid4());self.request(30,ident);h=self.login()
        self.clock[0]+=timedelta(hours=1)
        self.assertEqual(self.client.post(f"/api/admin/requests/{ident}/decision",json={"decision":"approve"},headers=h).status_code,409)
        self.assertIsNone(self.status()["approved_until"]);self.assertIsNone(self.status()["pending_request"])
    def test_exception(self):
        h=self.login("chief","admin long pass123!")
        r=self.client.post("/api/admin/exceptions",json={"work_date":"2026-12-28","employee_id":"사원1","workday":False,"cutoff":None},headers=h)
        self.assertEqual(r.status_code,201,r.data);self.assertFalse(self.status()["workday"]);self.assertEqual(self.request().status_code,422)
    def test_bad_inputs(self):
        self.assertEqual(self.request(True).status_code,422)
        self.assertEqual(self.client.post("/api/v1/requests",json={"minutes":30,"reason":"x","request_id":"NOT-UUID"},headers=self.h).status_code,422)
        self.assertEqual(self.client.post("/api/v1/requests",json=[],headers=self.h).status_code,422)
        self.assertEqual(self.client.post("/api/v1/requests",json={"minutes":30,"reason":"x","request_id":str(uuid.uuid4()),"employee_id":"fake"},headers=self.h).status_code,422)
    def test_event_and_reject(self):
        e={"event_id":str(uuid.uuid4()),"kind":"notice_shown","occurred_at":"2026-12-28T08:25:00Z"}
        self.assertEqual(self.client.post("/api/v1/events",json=e,headers=self.h).status_code,201);self.assertEqual(self.client.post("/api/v1/events",json=e,headers=self.h).status_code,200)
        self.assertEqual(self.client.post("/api/v1/events",json={**e,"kind":"opened_file"},headers=self.h).status_code,422)
        ident=str(uuid.uuid4());self.request(30,ident);h=self.login()
        self.assertEqual(self.client.post(f"/api/admin/requests/{ident}/decision",headers=h,json={"decision":"reject","note":"예정 작업 아님"}).status_code,200)
        self.assertEqual(self.status()["latest_request"]["decision_note"],"예정 작업 아님")
    def test_session_revocation(self):
        h=self.login();self.assertEqual(self.client.post('/api/admin/logout',json={},headers=h).status_code,200)
        self.assertEqual(self.client.get('/api/admin/me').status_code,401)
if __name__=="__main__":unittest.main()
