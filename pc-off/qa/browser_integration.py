"""Private synthetic UI acceptance test of actual Flask/Chromium integration."""
import os, sys, tempfile, threading, uuid
from datetime import datetime, timezone
from pathlib import Path
from wsgiref.simple_server import make_server, WSGIRequestHandler
from playwright.sync_api import sync_playwright, expect
from pcoff_api import create_app, add_admin, add_device
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory(prefix='pcoff-browser-') as tmp:
    app=create_app(str(Path(tmp)/'qa.db'), testing=True, clock=lambda:datetime(2026,12,28,8,15,tzinfo=timezone.utc))
    assert any(r.rule=='/' for r in app.url_map.iter_rules())
    with app.app_context():
        add_admin('pilot-manager','synthetic-manager-password','manager','테스트 A팀')
        add_admin('pilot-admin','synthetic-admin-password','admin','')
        a=add_device('A001','테스트 직원 A','테스트 A팀','PC A')
        b=add_device('B001','테스트 직원 B','테스트 B팀','PC B')
    c=app.test_client()
    for token,reason in [(a,'업무 마무리 <script>alert(1)</script>'),(b,'부서 분리 점검')]:
        res=c.post('/api/v1/requests',json={'request_id':str(uuid.uuid4()),'minutes':30,'reason':reason},headers={'Authorization':'Bearer '+token})
        assert res.status_code==201,res.data
    srv=make_server('127.0.0.1',0,app,handler_class=Quiet)
    t=threading.Thread(target=srv.serve_forever,daemon=True);t.start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ.get('PCOFF_CHROMIUM'),headless=True,args=['--no-sandbox'])
            page=browser.new_page(viewport={'width':1280,'height':900})
            errors=[];page.on('pageerror',lambda err: errors.append(str(err)))
            page.goto(f'http://127.0.0.1:{srv.server_port}/')
            expect(page.locator('#auth')).to_be_visible()
            page.locator('#username').fill('pilot-manager');page.locator('#password').fill('synthetic-manager-password');page.get_by_role('button',name='로그인',exact=True).click()
            expect(page.locator('#req-list')).to_contain_text('테스트 직원 A')
            expect(page.locator('#req-list')).not_to_contain_text('테스트 직원 B')
            expect(page.locator('#req-list')).to_contain_text('<script>alert(1)</script>')
            expect(page.locator('[data-view=policy]')).not_to_be_visible()
            page.get_by_role('button',name='테스트 직원 A 신청 승인').click()
            expect(page.locator('#decision-dialog')).to_be_visible()
            page.locator('#note').fill('확인 완료');page.locator('#decision-ok').click()
            expect(page.locator('#req-list')).not_to_contain_text('테스트 직원 A')
            page.locator('#status-filter').select_option('approved')
            expect(page.locator('#req-list')).to_contain_text('확인 완료')
            s=c.get('/api/v1/status',headers={'Authorization':'Bearer '+a}).json
            assert s['approved_until']=='2026-12-28T09:00:00Z' and s['enforce'] is False,s
            page.locator('#logout').click();expect(page.locator('#auth')).to_be_visible()
            page.locator('#username').fill('pilot-admin');page.locator('#password').fill('synthetic-admin-password');page.get_by_role('button',name='로그인',exact=True).click()
            expect(page.locator('#req-list')).to_contain_text('테스트 직원 B')
            page.locator('#status-filter').select_option('all')
            expect(page.locator('#req-list')).to_contain_text('테스트 직원 A')
            if shot:=os.environ.get('PCOFF_TEST_SCREENSHOT'):
                page.screenshot(path=shot,full_page=True)
            page.locator('[data-view=policy]').click()
            expect(page.locator('#cutoff')).to_have_value('17:30')
            page.locator('#cutoff').fill('17:45')
            page.get_by_role('button',name='정책 저장').click()
            expect(page.locator('#cutoff')).to_have_value('17:45')
            assert c.get('/api/v1/status',headers={'Authorization':'Bearer '+b}).json['cutoff']=='2026-12-28T08:45:00Z'
            page.locator('[data-view=audit]').click();expect(page.locator('#audit-list')).to_contain_text('근무 정책 변경')
            assert not errors,errors
            browser.close()
            print('PASS Chromium: real login, manager department isolation, escaped hostile text, approval + device status, admin policy update & audit, no JS errors')
    finally: srv.shutdown();srv.server_close()
