"""Local operator commands; run on the server under its dedicated account."""
import argparse
import getpass
import os
from pathlib import Path
import sqlite3
import sys

from werkzeug.exceptions import HTTPException
from pcoff_api import add_admin, add_device, create_app, db, digest, one, revoke_device, run, write, audit, stamp, now

def main(argv=None):
    p=argparse.ArgumentParser(description="PC-OFF 중앙 서버 관리 (수동 종료 안내 전용)")
    sub=p.add_subparsers(dest="cmd",required=True)
    s=sub.add_parser("add-user");s.add_argument("username");s.add_argument("--role",choices=("admin","manager"),required=True);s.add_argument("--department",default="")
    s=sub.add_parser("add-device");s.add_argument("employee_id");s.add_argument("--name",required=True);s.add_argument("--department",required=True);s.add_argument("--device",required=True)
    s=sub.add_parser("revoke-device");s.add_argument("device_id")
    s=sub.add_parser("list-devices")
    s=sub.add_parser("disable-user");s.add_argument("username")
    s=sub.add_parser("backup");s.add_argument("output",help="기존 파일은 덮어쓰지 않음. SQLite 온라인 백업.")
    s=sub.add_parser("serve");s.add_argument("--port",type=int,default=8080)
    o=p.parse_args(argv)
    if os.name!="nt":os.umask(0o077)
    app=create_app()
    with app.app_context():
        if o.cmd=="add-user":
            if o.role=="manager" and not o.department.strip():p.error("manager는 --department가 필요합니다.")
            pw=getpass.getpass("관리 로그인 암호 (12~256자): ")
            if pw!=getpass.getpass("암호 재입력: "):p.error("암호가 일치하지 않습니다.")
            add_admin(o.username,pw,o.role,o.department);print("관리 로그인 등록 완료")
        elif o.cmd=="add-device":
            token=add_device(o.employee_id,o.name,o.department,o.device)
            print("Device ID: "+one("SELECT id FROM devices WHERE token=?",(digest(token),))[0])
            print("Device token (only shown now): "+token)
        elif o.cmd=="revoke-device":
            revoke_device(o.device_id);print("기기 인증 폐기 완료")
        elif o.cmd=="list-devices":
            for d in run("SELECT d.id,d.name,d.emp,e.department,d.revoked FROM devices d JOIN employees e ON e.id=d.emp ORDER BY e.department,e.name,d.name"):
                print("\t".join(map(str,d)))
        elif o.cmd=="disable-user":
            with write():
                u=one("SELECT username,department FROM accounts WHERE username=?",(o.username,))
                if not u: raise ValueError("해당 관리 계정이 없습니다.")
                run("DELETE FROM sessions WHERE username=?",(o.username,))
                run("DELETE FROM accounts WHERE username=?",(o.username,))
                audit("local-admin","user_disabled",u["username"],u["department"])
            print("관리 로그인 및 세션 폐기 완료")
        elif o.cmd=="backup":
            path=Path(o.output);fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.close(fd);ok=False
            try:
                out=sqlite3.connect(path)
                try:
                    db().backup(out)
                    if out.execute("PRAGMA quick_check").fetchone()[0]!="ok":raise ValueError("백업 검증 실패")
                    ok=True
                finally:out.close()
            finally:
                if not ok:path.unlink(missing_ok=True)
            print("검증한 백업: "+str(path))
        elif o.cmd=="serve":
            if not 1<=o.port<=65535:p.error("포트를 확인하세요.")
            from waitress import serve
            print("PC-OFF: http://127.0.0.1:"+str(o.port),flush=True)
            serve(app,host="127.0.0.1",port=o.port,threads=4,max_request_body_size=8192)
if __name__=="__main__":
    try:main()
    except (ValueError,HTTPException,sqlite3.IntegrityError,OSError) as e:
        print("처리 실패: "+str(e),file=sys.stderr);sys.exit(2)
