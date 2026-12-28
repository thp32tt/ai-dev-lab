from pathlib import Path
import hashlib, unittest, zipfile, re, email
BASE=Path(__file__).resolve().parents[1]
class DistributionTests(unittest.TestCase):
    def test_all_bundled_wheels_pinned_licensed_and_crc_clean(self):
        all_hash=set(re.findall(r'--hash=sha256:([0-9a-f]{64})',(BASE/'requirements.lock').read_text()))
        wheels=list((BASE/'wheels').glob('*.whl'))
        self.assertEqual(len(wheels),10)
        self.assertEqual(all_hash,{hashlib.sha256(p.read_bytes()).hexdigest() for p in wheels})
        for wh in wheels:
            with self.subTest(name=wh.name), zipfile.ZipFile(wh) as z:
                self.assertIsNone(z.testzip())
                self.assertTrue(any('LICEN' in name.upper() and '.dist-info/' in name for name in z.namelist()))
    def test_deploy_restricts_binding_and_privileges(self):
        text=(BASE/'docker'/'compose.yaml').read_text()
        for s in ('127.0.0.1:17820:8080','no-new-privileges:true','read_only: true','10001:10001','cap_drop:'): self.assertIn(s,text)
        for s in ('privileged:', 'network_mode: host', 'docker.sock','PCOFF_LOCAL_HTTP'): self.assertNotIn(s,text)
    def test_shortcut_visible_opt_in_no_os_power_management(self):
        text=(BASE/'windows'/'StartupShortcut.ps1').read_text().lower()
        self.assertIn('mandatory=$true',text);self.assertIn('specialfolder]::startup',text)
        for s in ('shutdown.exe','stop-computer','schtasks','register-scheduledtask','start-process','reg.exe','executionpolicy'): self.assertNotIn(s,text)
    def test_docs_paths(self):
        readme=(BASE/'README.ko.md').read_text()
        for s in ('client\\bin\\PCOff.exe','PCOFF_LOCAL_HTTP','17820','restore-new','--require-hashes','revoke-device','인증서'):self.assertIn(s,readme)
if __name__=='__main__': unittest.main()
