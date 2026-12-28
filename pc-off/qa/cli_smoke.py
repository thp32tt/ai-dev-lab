#!/usr/bin/env python3
"""Fresh DB -> operator add-device -> Waitress -> restart -> retained assignment -> revoke.
Uses 127.0.0.1, temp data, no actual employee records or OS power/session actions.
"""
import argparse, json, os, re, socket, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--server-dir', type=Path, default=Path(__file__).resolve().parent.parent/'server')
root=p.parse_args().server_dir.resolve()
program=str(root/'manage.py')
opener=build_opener(ProxyHandler({}))
def check(value, message):
    if not value: raise RuntimeError(message)

with tempfile.TemporaryDirectory(prefix='pcoff-cli-qa-') as tmp:
    env=dict(os.environ,PCOFF_DB=str(Path(tmp)/'test.sqlite'),PCOFF_LOCAL_HTTP='1',PYTHONIOENCODING='utf-8',PYTHONUNBUFFERED='1')
    def cli(*args):
        c=subprocess.run([sys.executable,program,*args],env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=12)
        check(c.returncode==0,f'CLI action {args[0]} failed ({c.returncode})')
        return c.stdout.decode('utf-8')
    registration=cli('add-device','QA-CLI-001','--name','시험 직원','--department','시험부서','--device','시험 PC')
    token=re.search(r'^Device token \(only shown now\): (\S+)$',registration,re.MULTILINE)[1]
    device=re.search(r'^Device ID: (\S+)$',registration,re.MULTILINE)[1]
    check(device in cli('list-devices'), 'device not in list')
    print('OK  provision through CLI; credential omitted')

    def service_round(revoked=False):
        # Reserve an available port without modifying firewall/network or any user's port.
        with socket.socket() as s:
            s.bind(('127.0.0.1',0));port=s.getsockname()[1]
        proc=subprocess.Popen([sys.executable,program,'serve','--port',str(port)],env=env,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        def get(path, token=None):
            r=Request(f'http://127.0.0.1:{port}'+path,headers={'Authorization':'Bearer '+token} if token else {})
            try:
                u=opener.open(r,timeout=1)
            except HTTPError as e: u=e
            with u: return u.status,json.loads(u.read())
        try:
            deadline=time.monotonic()+10
            while time.monotonic()<deadline:
                if proc.poll() is not None: raise RuntimeError('Waitress process exited before becoming ready')
                try:
                    if get('/healthz')==(200,{'status':'ok','enforce':False}): break
                except (URLError,ConnectionError,TimeoutError): pass
                time.sleep(.05)
            else: raise RuntimeError('Waitress not ready on loopback')
            code,st=get('/api/v1/status',token)
            if revoked: check(code==401,'revoked test device still authorized')
            else:
                check((code,st.get('employee_name'),st.get('device_name'),st.get('enforce'))==(200,'시험 직원','시험 PC',False),'incorrect device assignment')
        finally:
            if proc.poll() is None: proc.terminate()
            try: proc.wait(timeout=5)
            except subprocess.TimeoutExpired: proc.kill();proc.wait(timeout=5)

    service_round();print('OK  run actual Waitress entrypoint and read synthetic assignment')
    service_round();print('OK  assignment survives server restart')
    cli('revoke-device',device);service_round(revoked=True);print('OK  operator revokes device; old credential no longer accepted')
