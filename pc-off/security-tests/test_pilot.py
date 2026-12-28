"""PC-OFF 독립 인수 검증. 임시 SQLite/합성 계정/루프백 소켓만 사용한다."""
from __future__ import annotations
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread, Barrier
from socketserver import ThreadingMixIn
import sys, unittest, uuid
from wsgiref.simple_server import make_server, WSGIServer, WSGIRequestHandler

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'server'))

class LocalServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True

class NoLog(WSGIRequestHandler):
    def log_message(self, *ignored):
        pass

class Session:
    def __init__(self, port, bearer=None):
        self.port, self.bearer, self.cookie, self.csrf = port, bearer, '', ''
    def req(self, method, path, body=None, *, use_csrf=True):
        conn=HTTPConnection('127.0.0.1',self.port,timeout=8)
        headers={'Accept':'application/json'}
        if self.cookie: headers['Cookie']=self.cookie
        if self.csrf and use_csrf: headers['X-CSRF-Token']=self.csrf
        if self.bearer: headers['Authorization']='Bearer '+self.bearer
        wire=None
        if body is not None:
            headers['Content-Type']='application/json'
            wire=json.dumps(body,ensure_ascii=False).encode('utf-8')
        try:
            conn.request(method,path,wire,headers)
            response=conn.getresponse()
            data=response.read()
            c=SimpleCookie()
            for name,value in response.getheaders():
                if name.lower()=='set-cookie': c.load(value)
            if c:
                self.cookie='; '.join(k+'='+v.value for k,v in c.items() if v.value)
            return response.status, json.loads(data) if data else {}, dict(response.getheaders()), c
        finally: conn.close()

AUSER='qa-user-alpha'; BUSER='qa-user-beta'
PWA='test fixture only A 712!'; PWB='test fixture only B 824!'
class PilotAcceptance(unittest.TestCase):
    def setUp(self):
        from pcoff_api import create_app, add_admin, add_device
        tmp=TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.clock=[datetime(2026,12,28,8,25,tzinfo=timezone.utc)] # KST 17:25 Monday
        self.db_path=str(Path(tmp.name)/'qa.sqlite3'); self.app=create_app(self.db_path,testing=True,clock=lambda:self.clock[0])
        with self.app.app_context():
            add_admin(AUSER,PWA,'manager','QA-A'); add_admin(BUSER,PWB,'manager','QA-B')
            self.keya=add_device('QA01','가상 직원 갑','QA-A','QA-PC1')
            self.keyb=add_device('QA02','가상 직원 을','QA-B','QA-PC2')
        self.http=make_server('127.0.0.1',0,self.app,server_class=LocalServer,handler_class=NoLog)
        self.port=self.http.server_port
        th=Thread(target=self.http.serve_forever,kwargs={'poll_interval':.025},daemon=True); th.start()
        # Reverse cleanup order: stop accept loop, join, close, then remove db.
        self.addCleanup(self.http.server_close); self.addCleanup(th.join,5); self.addCleanup(self.http.shutdown)
        self.a=Session(self.port,self.keya); self.b=Session(self.port,self.keyb)
    def manager(self, name=AUSER, password=PWA):
        s=Session(self.port)
        status,body,_,cookie=s.req('POST','/api/admin/login',{'username':name,'password':password})
        self.assertEqual(status,200); s.csrf=body['csrf']; self.assertTrue(s.csrf)
        self.assertTrue(cookie); return s,cookie
    def new(self,who,minutes=30,reason='QA 검증용',ident=None):
        ident=ident or str(uuid.uuid4())
        res=who.req('POST','/api/v1/requests',{'minutes':minutes,'reason':reason,'request_id':ident})
        return ident,res[0]
    def state(self,user):
        status,data,headers,_=user.req('GET','/api/v1/status')
        self.assertEqual(status,200); self.assertIs(data['enforce'],False)
        self.assertEqual(data['work_date'],self.clock[0].astimezone(timezone(timedelta(hours=9))).date().isoformat())
        return data
    def test_separate_employee_state_and_decisions(self):
        a,ca=self.new(self.a,30,'QA-A 일괄정산'); b,cb=self.new(self.b,45,'QA-B 인수인계')
        self.assertEqual((ca,cb),(201,201))
        ma,_=self.manager(); mb,_=self.manager(BUSER,PWB)
        for m,want in ((ma,a),(mb,b)):
            code,rows,*_=m.req('GET','/api/admin/requests?status=pending')
            self.assertEqual(code,200); self.assertEqual([r['id'] for r in rows['items']],[want])
        self.assertEqual(ma.req('POST',f'/api/admin/requests/{a}/decision',{'decision':'approve','note':'검토 완료'})[0],200)
        self.assertEqual(mb.req('POST',f'/api/admin/requests/{b}/decision',{'decision':'reject','note':'다음 근무일 처리'})[0],200)
        aa,bb=self.state(self.a),self.state(self.b)
        self.assertEqual(aa['latest_request']['id'],a); self.assertEqual(bb['latest_request']['id'],b)
        self.assertEqual(aa['approved_until'],'2026-12-28T09:00:00Z'); self.assertIsNone(bb['approved_until'])
        self.assertNotIn(b,json.dumps(aa)); self.assertNotIn(a,json.dumps(bb))
    def test_concurrent_network_retry_consumes_allowance_once(self):
        ident=str(uuid.uuid4()); barrier=Barrier(2)
        def submit(_):
            s=Session(self.port,self.keya); barrier.wait(timeout=3)
            return self.new(s,30,'한 번의 신청',ident)[1]
        with ThreadPoolExecutor(2) as pool: outcomes=list(pool.map(submit,range(2)))
        self.assertEqual(sorted(outcomes),[200,201])
        m,_=self.manager()
        rows=m.req('GET','/api/admin/requests?status=pending')[1]['items']
        self.assertEqual([x['id'] for x in rows],[ident])
        self.assertEqual(m.req('POST',f'/api/admin/requests/{ident}/decision',{'decision':'approve'})[0],200)
        self.assertEqual(self.state(self.a)['approved_until'],'2026-12-28T09:00:00Z')
    def test_server_restart_does_not_lose_decision(self):
        ident,code=self.new(self.a,45); self.assertEqual(code,201)
        m,_=self.manager(); self.assertEqual(m.req('POST',f'/api/admin/requests/{ident}/decision',{'decision':'approve'})[0],200)
        import pcoff_api
        # A new app object & fresh client open the same persistent SQLite file.
        restored=pcoff_api.create_app(self.db_path,testing=True,clock=lambda:self.clock[0])
        with restored.test_client() as c:
            r=c.get('/api/v1/status',headers={'Authorization':'Bearer '+self.keya})
            self.assertEqual(r.status_code,200); self.assertEqual(r.json['approved_until'],'2026-12-28T09:15:00Z')
            self.assertEqual(r.json['latest_request']['id'],ident); self.assertIs(r.json['enforce'],False)
    def test_new_korean_workday_does_not_inherit_yesterdays_request(self):
        ident,n=self.new(self.a); self.assertEqual(n,201)
        m,_=self.manager(); self.assertEqual(m.req('POST',f'/api/admin/requests/{ident}/decision',{'decision':'approve'})[0],200)
        self.clock[0]=datetime(2026,12,28,15,1,tzinfo=timezone.utc) # KST Dec 29 00:01
        st=self.state(self.a); self.assertIsNone(st['approved_until']); self.assertIsNone(st['pending_request'])
        self.assertEqual(st['work_date'],'2026-12-29')
    def test_session_cookie_logout_and_no_state_change_without_csrf(self):
        ident,n=self.new(self.a); self.assertEqual(n,201)
        m,cookies=self.manager(); self.assertTrue(any(v['httponly'] and str(v['samesite']).lower() in ('lax','strict') for v in cookies.values()))
        self.assertEqual(m.req('POST',f'/api/admin/requests/{ident}/decision',{'decision':'approve'},use_csrf=False)[0],403)
        self.assertEqual(self.state(self.a)['pending_request']['id'],ident)
        self.assertEqual(m.req('POST','/api/admin/logout',{})[0],200)
        self.assertEqual(m.req('GET','/api/admin/me')[0],401)
    def test_support_does_not_need_device_secret_for_ui(self):
        m,_=self.manager()
        for s,path in ((m,'/api/admin/me'),(m,'/api/admin/requests'),(self.a,'/api/v1/status')):
            status,data,_,_=s.req('GET',path); self.assertEqual(status,200)
            rendered=json.dumps(data,ensure_ascii=False)
            for hidden in (self.keya,self.keyb,PWA,PWB): self.assertNotIn(hidden,rendered)
        self.assertEqual(Session(self.port).req('GET','/api/v1/status')[0],401)
        self.assertEqual(Session(self.port).req('GET','/api/admin/requests')[0],401)
    def test_revoked_device_stops_but_peer_can_keep_working(self):
        from pcoff_api import revoke_device, add_device
        m,_=self.manager(); result=m.req('GET','/api/admin/audit')
        ids=[row['target'] for row in result[1]['items'] if row['action']=='device_registered']
        self.assertEqual(len(ids),1)
        with self.app.app_context():
            revoke_device(ids[0]); replacement=add_device('QA01','가상 직원 갑','QA-A','QA-PC-new')
        self.assertEqual(self.a.req('GET','/api/v1/status')[0],401)
        self.assertEqual(self.new(self.a)[1],401)
        self.assertEqual(self.state(self.b)['employee_name'],'가상 직원 을')
        self.assertEqual(self.state(Session(self.port,replacement))['device_name'],'QA-PC-new')
    def test_production_cookie_and_cache_directives(self):
        from os import environ
        from unittest.mock import patch
        import pcoff_api
        with patch.dict(environ,{'PCOFF_LOCAL_HTTP':'0'}):
            app=pcoff_api.create_app(self.db_path,testing=False,clock=lambda:self.clock[0])
        c=app.test_client(); https='https://localhost'
        r=c.post('/api/admin/login',json={'username':AUSER,'password':PWA},base_url=https)
        self.assertEqual(r.status_code,200)
        cookies=SimpleCookie(); cookies.load(r.headers['Set-Cookie'])
        self.assertTrue(any(v['secure'] and v['httponly'] and v['samesite'].lower()=='strict' for v in cookies.values()))
        for path in ['/api/admin/me','/api/admin/requests','/api/admin/audit']:
            page=c.get(path,base_url=https); self.assertEqual(page.status_code,200)
            self.assertIn('no-store',page.headers.get('Cache-Control',''))
            self.assertEqual(page.headers.get('X-Content-Type-Options'),'nosniff')
    def test_manager_and_employee_sessions_are_not_interchangeable(self):
        m,_=self.manager()
        self.assertEqual(m.req('GET','/api/v1/status')[0],401)
        self.assertEqual(self.a.req('GET','/api/admin/me')[0],401)
        st,b,_,_=m.req('GET','/api/admin/audit')
        self.assertEqual(st,200)
        for row in b['items']:
            self.assertEqual(row['department'],'QA-A')
            self.assertNotIn('reason',row)
    def test_rest_day_keeps_user_in_control(self):
        self.clock[0]=datetime(2027,1,2,7,tzinfo=timezone.utc)
        st=self.state(self.a); self.assertFalse(st['workday'])
        self.assertEqual(self.new(self.a)[1],422)
if __name__=='__main__':
    unittest.main(verbosity=2)
