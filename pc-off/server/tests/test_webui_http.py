"""Run: python -m unittest discover -s tests -p 'test_webui_http.py'."""
import sys, unittest, re
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from flask import Flask
from webui import bp
class AdminWebTests(unittest.TestCase):
    def setUp(self):
        a=Flask(__name__);a.register_blueprint(bp);self.client=a.test_client()
    def test_page_assets_and_content_policies(self):
        r=self.client.get('/')
        self.assertEqual(r.status_code,200)
        self.assertIn("frame-ancestors 'none'",r.headers['Content-Security-Policy'])
        self.assertIn("no-store",r.headers['Cache-Control'])
        doc=r.text
        refs=re.findall(r'(?:src|href)="(/ui-assets/[^"]+)"',doc)
        self.assertEqual(len(refs),2)
        for ref in [*refs,'/ui-assets/ui-core.mjs']:
            with self.subTest(ref=ref):
                f=self.client.get(ref)
                try:
                    self.assertEqual(f.status_code,200)
                    self.assertEqual(f.mimetype,'text/css' if ref.endswith('.css') else 'text/javascript')
                    self.assertEqual(f.headers.get('X-Content-Type-Options'),'nosniff')
                finally: f.close()
    def test_no_generic_file_access(self):
        self.assertEqual(self.client.get('/ui-assets/webui.py').status_code,404)
if __name__=='__main__':unittest.main()
