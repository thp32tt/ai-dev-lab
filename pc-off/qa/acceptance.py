#!/usr/bin/env python3
"""Exercise an isolated PC-OFF instance via real HTTP, without touching employee PCs.

From an unpacked server kit/venv:
    python qa/acceptance.py
Fixture credentials exist only for the duration of this loopback-only run.
No OS power or endpoint commands are invoked.
"""
import argparse
from datetime import datetime, timedelta, timezone
from http.cookiejar import CookieJar
import json
from pathlib import Path
import secrets
import sys
from tempfile import TemporaryDirectory
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, HTTPCookieProcessor, ProxyHandler, build_opener
from uuid import uuid4
from wsgiref.simple_server import WSGIRequestHandler, make_server

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(add_help=False)
parser.add_argument("--server-dir", type=Path, default=HERE.parent / "server")
args, rest = parser.parse_known_args()
sys.path.insert(0, str(args.server_dir.resolve()))
from pcoff_api import create_app, add_admin, add_device  # noqa: E402

KST = timezone(timedelta(hours=9))
def local(y, m, d, hh, mm):
    return datetime(y, m, d, hh, mm, tzinfo=KST).astimezone(timezone.utc)

def as_time(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("API date/time must have a UTC offset")
    return dt.astimezone(timezone.utc)

class Quiet(WSGIRequestHandler):
    def log_message(self, format, *args): pass

class Browser:
    def __init__(self, origin, token=None):
        self.origin, self.token, self.csrf = origin, token, None
        self.http = build_opener(ProxyHandler({}), HTTPCookieProcessor(CookieJar()))

    def api(self, path, data=None, method=None):
        hdr = {"Accept": "application/json"}
        raw = None
        if data is not None:
            hdr["Content-Type"] = "application/json"
            raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        if self.token: hdr["Authorization"] = "Bearer " + self.token
        if self.csrf: hdr["X-CSRF-Token"] = self.csrf
        req = Request(self.origin + path, data=raw, method=method, headers=hdr)
        try:
            response = self.http.open(req, timeout=5)
        except HTTPError as err:
            response = err
        with response:
            body = response.read()
            return response.status, json.loads(body) if body else None

class E2E(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="pcoff-qa-")
        self.addCleanup(temp.cleanup)
        self.clock = local(2026, 12, 28, 17, 15)
        app = create_app(str(Path(temp.name) / "sandbox.db"), testing=True, clock=lambda: self.clock)
        self.password = secrets.token_urlsafe(24)
        with app.app_context():
            add_admin("qa-chief", self.password, "admin", "-")
            add_admin("qa-a-mgr", self.password, "manager", "QA-A")
            add_admin("qa-b-mgr", self.password, "manager", "QA-B")
            a = add_device("qa-001", "시험직원 A", "QA-A", "시험 노트북")
            a2 = add_device("qa-001", "시험직원 A", "QA-A", "시험 데스크톱")
            b = add_device("qa-002", "시험직원 B", "QA-B", "시험 PC B")
        srv = make_server("127.0.0.1", 0, app, handler_class=Quiet)
        t = threading.Thread(target=lambda: srv.serve_forever(poll_interval=0.01), daemon=True)
        t.start()
        def stop():
            srv.shutdown()
            t.join(timeout=5)
            srv.server_close()
        self.addCleanup(stop)
        self.origin = f"http://127.0.0.1:{srv.server_port}"
        self.a, self.a2, self.b = (Browser(self.origin, token) for token in (a, a2, b))
        self.admin, self.ma, self.mb = (Browser(self.origin) for _ in range(3))

    def call(self, client, path, data=None, method=None, expected=200):
        code, result = client.api(path, data, method)
        self.assertEqual(code, expected, f"{path}: status={code}, expected={expected}; response={result}")
        return result

    def status(self, device=None):
        return self.call(device or self.a, "/api/v1/status")

    def login(self, browser, name):
        login = self.call(browser, "/api/admin/login", {"username": name, "password": self.password})
        browser.csrf = login["csrf"]
        return login

    def submit(self, who, minutes=30, id_=None, expect=201):
        ident = str(uuid4()) if not id_ else id_
        self.call(who, "/api/v1/requests", {"request_id":ident, "minutes":minutes, "reason":"합성 자료 점검"}, expected=expect)
        return ident

    def decide(self, mgr, ident, decision, note="검토 완료", expected=200):
        return self.call(mgr, f"/api/admin/requests/{ident}/decision", {"decision": decision, "note": note}, expected=expected)

    def test_01_kst_weekday_schedule_and_default_notices(self):
        self.login(self.admin, "qa-chief")
        policy = self.call(self.admin,"/api/admin/policy")
        self.assertEqual(policy["timezone"], "Asia/Seoul")
        self.assertEqual((policy["start"], policy["cutoff"]), ("08:30", "17:30"))
        self.assertEqual(set(policy["weekdays"]), {1,2,3,4,5})
        for hh, mm, remaining in [(17,15,15),(17,25,5),(17,30,0)]:
            with self.subTest(hh=hh, mm=mm):
                self.clock = local(2026,12,28,hh,mm)
                s = self.status()
                self.assertEqual(as_time(s["server_now"]), self.clock)
                self.assertEqual((as_time(s["cutoff"])-self.clock).total_seconds(), remaining*60)
                self.assertEqual(s["work_date"], "2026-12-28")
                self.assertTrue(s["workday"]); self.assertIs(s["enforce"], False)
                self.assertEqual(s["warning_minutes"], [15,5,0])

    def test_02_approval_visibility_second_pc_and_other_department(self):
        req = self.submit(self.a)
        self.assertEqual(self.status(self.a2)["pending_request"]["id"], req)
        self.assertIsNone(self.status(self.b)["pending_request"])
        self.login(self.ma, "qa-a-mgr"); self.login(self.mb, "qa-b-mgr")
        own = self.call(self.ma, "/api/admin/requests?status=pending")["items"]
        self.assertEqual([r["id"] for r in own], [req])
        self.assertEqual(own[0]["employee_name"], "시험직원 A")
        self.assertEqual(own[0]["minutes"],30)
        self.assertEqual(self.call(self.mb,"/api/admin/requests?status=pending")["items"], [])
        self.decide(self.ma,req,"approve")
        for d in (self.a, self.a2):
            s = self.status(d)
            self.assertIsNone(s["pending_request"])
            self.assertEqual(as_time(s["approved_until"]), local(2026,12,28,18,0))
            self.assertEqual(s["latest_request"]["status"],"approved")
        self.assertIsNone(self.status(self.b)["approved_until"])
        self.login(self.admin, "qa-chief")
        audit = self.call(self.admin,"/api/admin/audit")["items"]
        self.assertTrue(any(str(row.get("target")) == req for row in audit), "decision/request missing in audit")

    def test_03_rejected_request_is_explained_not_applied(self):
        req = self.submit(self.a)
        self.login(self.ma, "qa-a-mgr")
        self.decide(self.ma,req,"reject","오늘 작업 제외")
        s = self.status(self.a2)
        self.assertEqual(s["latest_request"]["status"],"rejected")
        self.assertEqual(s["latest_request"]["decision_note"],"오늘 작업 제외")
        self.assertIsNone(s["pending_request"]); self.assertIsNone(s["approved_until"])
        self.assertIs(s["enforce"],False)
        self.assertEqual([x["id"] for x in self.call(self.ma,"/api/admin/requests?status=rejected")["items"]],[req])

    def test_04_midnight_kst_resets_old_grant_and_weekend_is_inactive(self):
        req = self.submit(self.a); self.login(self.ma,"qa-a-mgr")
        self.decide(self.ma,req,"approve")
        self.clock = local(2026,12,29,0,1)
        s = self.status()
        self.assertEqual(s["work_date"],"2026-12-29")
        self.assertIsNone(s["approved_until"])
        self.clock = local(2027,1,2,17,15)  # Saturday
        s = self.status()
        self.assertFalse(s["workday"]); self.assertIs(s["enforce"],False)
        self.submit(self.a, expect=422)

    def test_05_employee_day_off_and_weekend_override(self):
        self.login(self.admin, "qa-chief")
        p="/api/admin/exceptions"
        self.call(self.admin,p,{"work_date":"2026-12-28","employee_id":"qa-001","workday":False,"cutoff":None}, expected=201)
        self.assertFalse(self.status()["workday"]); self.assertTrue(self.status(self.b)["workday"])
        self.submit(self.a, expect=422)
        self.clock = local(2027,1,2,15,45)
        self.call(self.admin, "/api/admin/me", expected=401)  # previous session expired
        self.login(self.admin, "qa-chief")
        self.call(self.admin,p,{"work_date":"2027-01-02","employee_id":"qa-001","workday":True,"cutoff":"16:00"}, expected=201)
        s = self.status()
        self.assertTrue(s["workday"]); self.assertEqual(as_time(s["cutoff"]),local(2027,1,2,16,0))
        self.assertFalse(self.status(self.b)["workday"])

    def test_06_reconnect_replay_does_not_duplicate_requests(self):
        req = self.submit(self.a)
        self.submit(self.a, id_=req, expect=200)
        self.login(self.ma, "qa-a-mgr")
        pending = self.call(self.ma, "/api/admin/requests?status=pending")["items"]
        self.assertEqual([x["id"] for x in pending], [req])
        self.assertIsNone(self.status()["approved_until"])
        self.assertEqual(self.status(self.a2)["pending_request"]["id"], req)

    def test_07_expired_request_does_not_grant_retroactive_time(self):
        req = self.submit(self.a)
        self.login(self.ma,"qa-a-mgr")
        self.clock = local(2026,12,28,18,1)
        self.decide(self.ma, req, "approve", expected=409)
        s = self.status()
        self.assertIsNone(s["pending_request"]); self.assertIsNone(s["approved_until"])
        self.assertIs(s["enforce"],False)
        old = self.call(self.ma,"/api/admin/requests?status=expired")["items"]
        self.assertEqual([x["id"] for x in old],[req])

    def test_08_admin_logout_requires_new_session(self):
        self.call(self.ma,"/api/admin/me",expected=401)
        login=self.login(self.ma,"qa-a-mgr")
        self.assertEqual(login["role"],"manager")
        me=self.call(self.ma,"/api/admin/me")
        self.assertEqual(me["department"],"QA-A")
        self.call(self.ma,"/api/admin/logout",{})
        self.call(self.ma,"/api/admin/me",expected=401)


    def test_09_late_request_and_second_extension_deadlines(self):
        self.clock = local(2026,12,28,17,40)
        req = self.submit(self.a)
        self.assertIsNone(self.status()["approved_until"])
        self.login(self.ma, "qa-a-mgr")
        row = self.call(self.ma, "/api/admin/requests?status=pending")["items"][0]
        self.assertEqual(as_time(row["requested_until"]), local(2026,12,28,18,10))
        self.decide(self.ma, req, "approve")
        self.clock = local(2026,12,28,17,55)
        req2 = self.submit(self.a2, 20)
        while_pending = self.status()
        self.assertEqual(as_time(while_pending["approved_until"]), local(2026,12,28,18,10))
        self.decide(self.ma, req2, "approve")
        self.assertEqual(as_time(self.status()["approved_until"]), local(2026,12,28,18,30))

    def test_10_global_holiday_and_person_override_precedence(self):
        self.login(self.admin, "qa-chief")
        p = "/api/admin/exceptions"
        self.call(self.admin,p,{"work_date":"2026-12-28","employee_id":None,"workday":False,"cutoff":None},expected=201)
        self.assertFalse(self.status(self.a)["workday"]); self.assertFalse(self.status(self.b)["workday"])
        e = self.call(self.admin,p,{"work_date":"2026-12-28","employee_id":"qa-001","workday":True,"cutoff":"18:30"},expected=201)
        self.assertTrue(self.status(self.a)["workday"]); self.assertFalse(self.status(self.b)["workday"])
        self.assertEqual(as_time(self.status(self.a2)["cutoff"]),local(2026,12,28,18,30))
        self.call(self.admin,p+"/"+e["id"],method="DELETE")
        self.assertFalse(self.status(self.a)["workday"])

if __name__=="__main__":
    unittest.main(argv=[sys.argv[0],*rest],verbosity=2)
