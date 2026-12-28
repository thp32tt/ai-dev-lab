"""Optional Chrome E2E, no external service. Test accounts and DB exist only in TemporaryDirectory.
After integrating UI into server/: PYTHONPATH=. python tests/browser_smoke.py
Requires playwright and a chromium engine; optionally set PCOFF_TEST_CHROMIUM to its path.
"""
import os,sys,uuid,threading,time,unittest
from datetime import datetime,timezone
from pathlib import Path
from tempfile import TemporaryDirectory
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from pcoff_api import create_app, add_admin,add_device
from werkzeug.serving import make_server
from playwright.sync_api import sync_playwright,expect

class BrowserSmoke(unittest.TestCase):
    def test_manager_and_administrator_paths(self):
        with TemporaryDirectory() as tmp:
            app=create_app(str(Path(tmp)/'test.db'),testing=True,clock=lambda:datetime(2026,12,28,8,25,tzinfo=timezone.utc))
            with app.app_context():
                add_admin('reviewer','test-only-manager-pass','manager','A')
                add_admin('pilot-admin','test-only-admin-pass','admin','')
                tokens=[add_device('E'+str(n),'테스트 '+str(n),'A' if n<2 else 'B','PC'+str(n)) for n in range(3)]
            api=app.test_client()
            for tok in tokens:
                r=api.post('/api/v1/requests',headers={'Authorization':'Bearer '+tok},json={'request_id':str(uuid.uuid4()),'minutes':30,'reason':'<em>문자 그대로</em>'})
                self.assertEqual(r.status_code,201,r.text)
            server=make_server('127.0.0.1',0,app);port=server.server_port
            thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            try:
                with sync_playwright() as tools:
                    binary=os.environ.get('PCOFF_TEST_CHROMIUM')
                    browser=tools.chromium.launch(executable_path=binary or None,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
                    ctx=browser.new_context(locale='ko-KR',viewport={'width':1280,'height':800});page=ctx.new_page();page.set_default_timeout(4000)
                    faults=[];page.on('pageerror',lambda e:faults.append(str(e)))
                    page.goto(f'http://127.0.0.1:{port}/')
                    def login(u,p):
                        page.get_by_label('사용자 이름').fill(u);page.get_by_label('비밀번호').fill(p);page.get_by_role('button',name='로그인',exact=True).click()
                        expect(page.locator('#req-list')).not_to_contain_text('불러오는 중')
                    login('reviewer','test-only-manager-pass')
                    expect(page.locator('#req-list tr')).to_have_count(2)
                    expect(page.locator('#req-list em')).to_have_count(0)
                    expect(page.locator('#req-list .why').first).to_have_text('<em>문자 그대로</em>')
                    expect(page.get_by_role('button',name='근무 정책')).not_to_be_visible()
                    page.get_by_role('button',name='테스트 0 신청 승인').click()
                    page.get_by_role('button',name='취소',exact=True).click();expect(page.locator('#req-list tr')).to_have_count(2)
                    page.get_by_role('button',name='테스트 0 신청 승인').click();page.get_by_label('처리 메모').fill('확인 완료')
                    page.get_by_role('button',name='승인 확정').click();expect(page.locator('#req-list tr')).to_have_count(1)
                    page.get_by_role('button',name='테스트 1 신청 반려').click();page.get_by_label('처리 메모').fill('테스트 반려')
                    page.get_by_role('button',name='반려 확정').click();expect(page.locator('#req-list')).to_contain_text('이 상태의 신청이 없습니다')
                    page.get_by_label('신청 상태').select_option('all');expect(page.locator('#req-list tr')).to_have_count(2)
                    expect(page.locator('#req-list')).to_contain_text('확인 완료')
                    statuses=[api.get('/api/v1/status',headers={'Authorization':'Bearer '+t}).json['latest_request']['status'] for t in tokens]
                    self.assertEqual(statuses,['approved','rejected','pending'])
                    page.get_by_role('button',name='로그아웃').click();login('pilot-admin','test-only-admin-pass')
                    expect(page.locator('#req-list')).to_contain_text('테스트 2')
                    page.get_by_role('button',name='근무 정책').click();expect(page.get_by_label('근무 시작')).to_have_value('08:30')
                    page.get_by_label('퇴근 시각',exact=True).fill('17:45');page.get_by_role('button',name='정책 저장').click()
                    expect(page.locator('#notice')).to_contain_text('저장했습니다')
                    p=api.get('/api/v1/status',headers={'Authorization':'Bearer '+tokens[0]}).json;self.assertEqual(p['cutoff'],'2026-12-28T08:45:00Z');self.assertFalse(p['enforce'])
                    page.get_by_role('button',name='예외일',exact=True).click();expect(page.locator('#exception-list')).to_contain_text('등록된 예외일이 없습니다')
                    page.get_by_label('적용일').fill('2026-12-28');page.get_by_label('등록된 직원 ID').fill('E1')
                    page.once('dialog',lambda d:d.accept());page.get_by_role('button',name='예외일 등록').click();expect(page.locator('#exception-list')).to_contain_text('E1')
                    p=api.get('/api/v1/status',headers={'Authorization':'Bearer '+tokens[1]}).json;self.assertFalse(p['workday'])
                    page.once('dialog',lambda d:d.accept());page.get_by_role('button',name='2026-12-28 E1 예외일 삭제').click();expect(page.locator('#exception-list')).to_contain_text('등록된 예외일이 없습니다')
                    self.assertTrue(api.get('/api/v1/status',headers={'Authorization':'Bearer '+tokens[1]}).json['workday'])
                    page.get_by_role('button',name='처리 기록').click();expect(page.locator('#audit-list')).to_contain_text('예외일 삭제');expect(page.locator('#audit-list')).to_contain_text('연장 반려');expect(page.locator('#audit-list')).to_contain_text('근무 정책 변경');expect(page.locator('#audit-list')).to_contain_text('연장 신청');expect(page.locator('#audit-list')).not_to_contain_text('requested')
                    page.get_by_role('button',name='연장 신청',exact=True).click();page.get_by_label('신청 상태').select_option('all');expect(page.locator('#req-list tr')).to_have_count(3)
                    if shot:=os.environ.get('PCOFF_TEST_SCREENSHOT'):
                        page.screenshot(path=shot,full_page=True)
                    page.set_viewport_size({'width':390,'height':844});self.assertTrue(page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
                    page.reload();expect(page.locator('#account')).to_contain_text('pilot-admin')
                    page.get_by_role('button',name='로그아웃').click();expect(page.get_by_role('button',name='로그인',exact=True)).to_be_visible()
                    self.assertFalse(faults,faults)
                    print('Headless Chromium',browser.version,'· manager approve/reject, policy, exceptions add/delete, audit, sign-out, mobile layout OK')
                    ctx.close();browser.close()
            finally:server.shutdown();thread.join(3);server.server_close()

if __name__=='__main__':unittest.main()
