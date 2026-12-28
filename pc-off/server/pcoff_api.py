"""PC-OFF notification-only server. SQLite is local to a single server instance."""
import hashlib
import json
import os
import re
import secrets
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, date, time, timedelta, timezone
from pathlib import Path

from flask import Flask, abort, current_app, g, jsonify, request
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

UTC = timezone.utc
KST = timezone(timedelta(hours=9))
COOKIE = "pcoff_session"
DEFAULT = dict(start="08:30", cutoff="17:30", timezone="Asia/Seoul", weekdays=[1,2,3,4,5],
               warning_minutes=[15,5,0], max_minutes=240, enforce=False)
SCHEMA = """
CREATE TABLE IF NOT EXISTS policy(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY, name TEXT NOT NULL, department TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, emp TEXT NOT NULL REFERENCES employees(id),
 name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS accounts(username TEXT PRIMARY KEY, pw TEXT NOT NULL, role TEXT NOT NULL, department TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username), csrf TEXT NOT NULL, expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS failures(bucket TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS fail_ts ON failures(at);
CREATE INDEX IF NOT EXISTS fail_id ON failures(bucket);
CREATE TABLE IF NOT EXISTS exceptions(id TEXT PRIMARY KEY, work_date TEXT NOT NULL, emp TEXT NOT NULL, workday INTEGER NOT NULL, cutoff TEXT,
 UNIQUE(work_date,emp));
CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, work_date TEXT NOT NULL, emp TEXT NOT NULL REFERENCES employees(id),
 department TEXT NOT NULL, name TEXT NOT NULL, minutes INTEGER NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL,
 requested_at TEXT NOT NULL, requested_until TEXT NOT NULL, approved_until TEXT, decided_by TEXT, decision_note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS req_day ON requests(emp,work_date,requested_at);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON requests(emp,work_date) WHERE status='pending';
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES devices(id), kind TEXT NOT NULL, occurred TEXT NOT NULL, received TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, department TEXT NOT NULL);
"""

def now():
    return current_app.config["CLOCK"]().astimezone(UTC)
def stamp(t):
    return t.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00","Z")
def instant(s):
    if not isinstance(s,str) or len(s)>40: abort(422,description="시간 형식이 잘못되었습니다.")
    try: t=datetime.fromisoformat(s.replace("Z","+00:00"))
    except ValueError: abort(422,description="시간 형식이 잘못되었습니다.")
    if t.utcoffset() is None: abort(422,description="시간대가 필요합니다.")
    return t.astimezone(UTC)
def db():
    if "db" not in g:
        c=sqlite3.connect(current_app.config["DB"],timeout=10,isolation_level=None)
        c.row_factory=sqlite3.Row; c.execute("PRAGMA foreign_keys=ON");g.db=c
    return g.db
def one(q,args=()): return db().execute(q,args).fetchone()
def allrows(q,args=()): return db().execute(q,args).fetchall()
def run(q,args=()): return db().execute(q,args)
@contextmanager
def write():
    run("BEGIN IMMEDIATE")
    try: yield
    except BaseException: db().rollback();raise
    else: db().commit()
def digest(s): return hashlib.sha256(s.encode()).hexdigest()
def txt(v,maximum=100,allow_empty=False):
    if not isinstance(v,str) or len(v)>maximum or any(ord(c)<32 for c in v) or (not allow_empty and not v.strip()):
        abort(422,description="문자열 길이나 형식을 확인하세요.")
    return v.strip()
def ident(v):
    try: return str(uuid.UUID(v)) if isinstance(v,str) else abort(422)
    except ValueError: abort(422,description="UUID가 필요합니다.")
def intv(v,lo,hi):
    if type(v) is not int or not lo<=v<=hi: abort(422,description="허용 범위를 벗어난 값입니다.")
    return v
def hm(v):
    if not isinstance(v,str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]",v): abort(422,description="시간은 HH:MM으로 입력하세요.")
    return v
def body(keys,required=()):
    j=request.get_json(silent=True)
    if not isinstance(j,dict) or not set(j)<=set(keys) or not set(required)<=set(j): abort(422,description="요청 항목을 확인하세요.")
    return j
def policy(): return json.loads(one("SELECT data FROM policy WHERE id=1")[0])
def shift(emp,t):
    p=policy(); day=t.astimezone(KST).date(); wd=day.isoweekday() in p["weekdays"];h=p["cutoff"]
    for e in allrows("SELECT workday,cutoff FROM exceptions WHERE work_date=? AND emp IN ('',?) ORDER BY CASE WHEN emp='' THEN 0 ELSE 1 END",(day.isoformat(),emp)):
        wd=bool(e["workday"]);h=e["cutoff"] or h
    return p,day.isoformat(),wd,datetime.combine(day,time.fromisoformat(h),KST).astimezone(UTC)
def audit(actor,action,target,dept):
    run("INSERT INTO audit(at,actor,action,target,department) VALUES(?,?,?,?,?)",(stamp(now()),actor,action,target,dept))
def expire(t):
    ts=stamp(t);day=t.astimezone(KST).date().isoformat()
    rows=allrows("SELECT id,department FROM requests WHERE status='pending' AND (requested_until<=? OR work_date<?)",(ts,day))
    for r in rows:
        run("UPDATE requests SET status='expired' WHERE id=? AND status='pending'",(r["id"],))
        audit("system","expired",r["id"],r["department"])
def view(r):
    if not r:return None
    d=dict(r);d["employee_name"]=d.pop("name");d["employee_id"]=d.pop("emp");return d
def device():
    h=request.headers.get("Authorization","")
    if not h.startswith("Bearer ") or not (20<=len(h)<=256): abort(401)
    r=one("SELECT d.id,d.name device_name,e.id emp,e.name employee_name,e.department FROM devices d JOIN employees e ON e.id=d.emp WHERE d.token=? AND d.revoked=0",(digest(h[7:]),))
    if not r:abort(401,description="PC 등록 인증이 필요합니다.")
    return r
def admin(write_req=False,only=False):
    s=request.cookies.get(COOKIE,"")
    r=one("SELECT a.username,a.role,a.department,s.csrf FROM sessions s JOIN accounts a ON a.username=s.username WHERE s.token=? AND s.expires>?",
          (digest(s),stamp(now()))) if 20<=len(s)<=128 else None
    if not r:abort(401,description="로그인이 필요합니다.")
    if only and r["role"]!="admin":abort(403)
    token=request.headers.get("X-CSRF-Token","")
    if write_req and (not token.isascii() or not secrets.compare_digest(token,r["csrf"])):abort(403,description="화면을 새로고침해 주세요.")
    return r
def add_admin(username,password,role,department=""):
    username=txt(username,80);department=txt(department,80,role=="admin")
    if role not in ("admin","manager") or not isinstance(password,str) or not (12<=len(password)<=256): raise ValueError("역할 또는 암호 길이(12~256자)를 확인하세요.")
    pw=generate_password_hash(password)
    with write():
        run("INSERT INTO accounts VALUES(?,?,?,?)",(username,pw,role,department))
        audit("local-admin","user_created",username,department)
def add_device(employee_id,employee_name,department,device_name):
    emp,name,dept,pc=[txt(v,80) for v in (employee_id,employee_name,department,device_name)]
    token=secrets.token_urlsafe(32);did=str(uuid.uuid4())
    with write():
        old=one("SELECT * FROM employees WHERE id=?",(emp,))
        if old and (old["name"],old["department"])!=(name,dept):raise ValueError("기존 사용자 정보와 다릅니다.")
        run("INSERT OR IGNORE INTO employees VALUES(?,?,?)",(emp,name,dept))
        run("INSERT INTO devices(id,emp,name,token) VALUES(?,?,?,?)",(did,emp,pc,digest(token)))
        audit("local-admin","device_registered",did,dept)
    return token
def revoke_device(did):
    with write():
        r=one("SELECT e.department FROM devices d JOIN employees e ON d.emp=e.id WHERE d.id=?",(did,))
        if not r: raise ValueError("등록된 PC가 아닙니다.")
        run("UPDATE devices SET revoked=1 WHERE id=?",(did,));audit("local-admin","device_revoked",did,r[0])

def create_app(db_path=None,testing=False,clock=None):
    app=Flask(__name__)
    app.config.update(DB=str(db_path or os.getenv("PCOFF_DB","pcoff.sqlite3")),TESTING=testing,
        CLOCK=clock or (lambda:datetime.now(UTC)),MAX_CONTENT_LENGTH=8192,
        LOCAL_HTTP=(os.getenv("PCOFF_LOCAL_HTTP")=="1" or testing))
    @app.teardown_appcontext
    def close(_):
        c=g.pop("db",None)
        if c:c.close()
    with app.app_context():
        db().execute("PRAGMA journal_mode=WAL")
        db().executescript(SCHEMA)
        run("INSERT OR IGNORE INTO policy VALUES(1,?)",(json.dumps(DEFAULT),))
    @app.before_request
    def local_guard():
        if current_app.config["LOCAL_HTTP"] and not app.testing and request.remote_addr not in ("127.0.0.1","::1"):
            abort(403,description="HTTP 시연은 서버 자체에서만 사용할 수 있습니다.")
    @app.after_request
    def headers(r):
        r.headers["Cache-Control"]="no-store";r.headers["X-Content-Type-Options"]="nosniff"
        r.headers["Referrer-Policy"]="no-referrer"
        r.headers["Content-Security-Policy"]="default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        return r
    @app.errorhandler(HTTPException)
    def http_err(e):
        return jsonify(error=e.name,message=e.description),e.code
    @app.errorhandler(sqlite3.OperationalError)
    def busy(e):
        if getattr(e,"sqlite_errorcode",None) in (sqlite3.SQLITE_BUSY,sqlite3.SQLITE_LOCKED):return jsonify(error="busy",message="잠시 후 다시 시도하세요."),503
        raise e
    @app.get("/healthz")
    def health():
        one("SELECT 1");return {"status":"ok","enforce":False}
    @app.get("/api/v1/status")
    def status():
        d=device();t=now()
        with write():
            expire(t);p,day,wd,cutoff=shift(d["emp"],t)
            args=(d["emp"],day)
            latest=one("SELECT * FROM requests WHERE emp=? AND work_date=? ORDER BY requested_at DESC,rowid DESC LIMIT 1",args)
            pending=one("SELECT * FROM requests WHERE emp=? AND work_date=? AND status='pending'",args)
            approved=one("SELECT MAX(approved_until) FROM requests WHERE emp=? AND work_date=? AND status='approved'",args)[0]
        return dict(server_now=stamp(t),work_date=day,workday=wd,cutoff=stamp(cutoff),approved_until=approved,
            latest_request=view(latest),pending_request=view(pending),enforce=False,warning_minutes=p["warning_minutes"],
            max_minutes=p["max_minutes"],employee_name=d["employee_name"],device_name=d["device_name"])
    @app.post("/api/v1/requests")
    def submit():
        d=device();j=body(["request_id","minutes","reason"],["request_id","minutes","reason"])
        rid=ident(j["request_id"]);mins=intv(j["minutes"],1,720);reason=txt(j["reason"],200);t=now()
        with write():
            expire(t)
            old=one("SELECT * FROM requests WHERE id=?",(rid,))
            if old:
                if (old["emp"],old["minutes"],old["reason"])!=(d["emp"],mins,reason):abort(409,description="요청 번호가 이미 사용되었습니다.")
                return view(old),200
            p,day,wd,cutoff=shift(d["emp"],t)
            if not wd:abort(422,description="해당 날짜는 휴무일입니다.")
            args=(d["emp"],day)
            if one("SELECT id FROM requests WHERE emp=? AND work_date=? AND status='pending'",args):abort(409,description="심사 중인 신청이 있습니다.")
            prev=one("SELECT MAX(approved_until) FROM requests WHERE emp=? AND work_date=? AND status='approved'",args)[0]
            base=max(cutoff,t,instant(prev) if prev else cutoff);until=base+timedelta(minutes=mins)
            if until>cutoff+timedelta(minutes=p["max_minutes"]) or until.astimezone(KST).date()!=cutoff.astimezone(KST).date():abort(422,description="당일 최대 연장시간을 초과합니다.")
            run("INSERT INTO requests(id,work_date,emp,department,name,minutes,reason,status,requested_at,requested_until) VALUES(?,?,?,?,?,?,?,'pending',?,?)",
                  (rid,day,d["emp"],d["department"],d["employee_name"],mins,reason,stamp(t),stamp(until)))
            audit(d["emp"],"requested",rid,d["department"])
            return view(one("SELECT * FROM requests WHERE id=?",(rid,))),201
    @app.post("/api/v1/events")
    def event():
        d=device();j=body(["event_id","kind","occurred_at"],["event_id","kind","occurred_at"]);eid=ident(j["event_id"]);kind=j["kind"]
        if kind not in ("notice_shown","notice_dismissed"):abort(422)
        when=instant(j["occurred_at"]);t=now()
        if when>t+timedelta(minutes=5) or when<t-timedelta(days=7):abort(422)
        with write():
            old=one("SELECT device,kind,occurred FROM events WHERE id=?",(eid,))
            if old:
                if tuple(old)!=(d["id"],kind,stamp(when)):abort(409)
                return {"id":eid},200
            run("INSERT INTO events VALUES(?,?,?,?,?)",(eid,d["id"],kind,stamp(when),stamp(t)))
        return {"id":eid},201
    @app.post("/api/admin/login")
    def login():
        j=body(["username","password"],["username","password"]);u=txt(j["username"],80);pw=j["password"]
        if not isinstance(pw,str) or len(pw)>256:abort(401)
        t=now();threshold=stamp(t-timedelta(minutes=10)); buckets=("user:"+digest(u),"ip:"+digest(request.remote_addr or "local"))
        with write():
            run("DELETE FROM failures WHERE at<=?",(threshold,))
            if any(one("SELECT count(*) FROM failures WHERE bucket=?",(b,))[0]>=lim for b,lim in zip(buckets,(8,50))):abort(429)
            # Reserve attempts atomically before the expensive KDF, then release DB lock.
            for b in buckets:run("INSERT INTO failures VALUES(?,?)",(b,stamp(t)))
        row=one("SELECT * FROM accounts WHERE username=?",(u,))
        if not check_password_hash(row["pw"] if row else app.config["DUMMY_PW"],pw) or not row:abort(401,description="로그인 정보를 확인하세요.")
        token=secrets.token_urlsafe(32);csrf=secrets.token_urlsafe(24)
        with write():
            run("DELETE FROM sessions WHERE expires<=? OR token=?",(stamp(t),digest(request.cookies.get(COOKIE,""))))
            run("DELETE FROM failures WHERE bucket=?",(buckets[0],))
            run("DELETE FROM failures WHERE rowid=(SELECT rowid FROM failures WHERE bucket=? ORDER BY rowid DESC LIMIT 1)",(buckets[1],))
            run("INSERT INTO sessions VALUES(?,?,?,?)",(digest(token),u,csrf,stamp(t+timedelta(hours=8))))
        resp=jsonify(username=u,role=row["role"],department=row["department"],csrf=csrf)
        resp.set_cookie(COOKIE,token,max_age=28800,httponly=True,secure=not app.config["LOCAL_HTTP"],samesite="Strict",path="/")
        return resp
    app.config["DUMMY_PW"]=generate_password_hash(secrets.token_urlsafe(24))
    @app.get("/api/admin/me")
    def me():return dict(admin())
    @app.post("/api/admin/logout")
    def logout():
        admin(True)
        with write():run("DELETE FROM sessions WHERE token=?",(digest(request.cookies[COOKIE]),))
        r=jsonify(ok=True);r.delete_cookie(COOKIE,path="/",secure=not app.config["LOCAL_HTTP"],samesite="Strict",httponly=True);return r
    @app.get("/api/admin/requests")
    def requests_list():
        a=admin();st=request.args.get("status","all")
        if st not in ("pending","approved","rejected","expired","all"):abort(422)
        with write():
            expire(now())
            rows=allrows("SELECT * FROM requests WHERE (?='admin' OR department=?) AND (?='all' OR status=?) ORDER BY requested_at DESC,rowid DESC LIMIT 500",(a["role"],a["department"],st,st))
        return {"items":[view(r) for r in rows]}
    @app.post("/api/admin/requests/<rid>/decision")
    def decide(rid):
        a=admin(True);j=body(["decision","note"],["decision"]);act=j["decision"]
        if act not in ("approve","reject"):abort(422)
        note=txt(j.get("note",""),200,True);t=now()
        with write():
            r=one("SELECT * FROM requests WHERE id=? AND (?='admin' OR department=?)",(rid,a["role"],a["department"]))
            if not r:abort(404)
            p,day,wd,cutoff=shift(r["emp"],t);until=instant(r["requested_until"])
            if r["status"]!="pending" or until<=t or r["work_date"]!=day:abort(409,description="이미 처리되었거나 기한이 지난 신청입니다.")
            if act=="approve" and (not wd or until>cutoff+timedelta(minutes=p["max_minutes"]) or until<=cutoff):abort(409,description="현재 근무정책에 맞지 않습니다.")
            new="approved" if act=="approve" else "rejected"
            run("UPDATE requests SET status=?,approved_until=?,decided_by=?,decision_note=? WHERE id=? AND status='pending'",
                (new,r["requested_until"] if act=="approve" else None,a["username"],note,rid))
            audit(a["username"],new,rid,r["department"]);return view(one("SELECT * FROM requests WHERE id=?",(rid,)))
    @app.route("/api/admin/policy",methods=["GET","PUT"])
    def policy_api():
        if request.method=="GET":admin();return policy()
        a=admin(True,True);j=body(DEFAULT.keys())
        with write():
            p=policy();p.update(j)
            if p["timezone"]!="Asia/Seoul" or p["enforce"] is not False or hm(p["start"])>=hm(p["cutoff"]):abort(422)
            intv(p["max_minutes"],1,720)
            for k,lo,hi in (("weekdays",1,7),("warning_minutes",0,120)):
                v=p[k]
                if not isinstance(v,list) or not 1<=len(v)<=hi-lo+1 or any(type(x) is not int or not lo<=x<=hi for x in v) or len(v)!=len(set(v)):abort(422)
                p[k]=sorted(v,reverse=k=="warning_minutes")
            if 0 not in p["warning_minutes"]:abort(422)
            run("UPDATE policy SET data=? WHERE id=1",(json.dumps(p),));audit(a["username"],"policy_updated","policy","")
        return p
    @app.route("/api/admin/exceptions",methods=["GET","POST"])
    def exc():
        a=admin(request.method=="POST",True)
        if request.method=="GET":
            return {"items":[dict(id=r["id"],work_date=r["work_date"],employee_id=r["emp"] or None,workday=bool(r["workday"]),cutoff=r["cutoff"])
                             for r in allrows("SELECT * FROM exceptions ORDER BY work_date DESC,emp LIMIT 500")]}
        j=body(["work_date","employee_id","workday","cutoff"],["work_date","workday"])
        try: day=date.fromisoformat(j["work_date"]);assert day.isoformat()==j["work_date"]
        except (TypeError,ValueError,AssertionError):abort(422)
        wd=j["workday"];emp=txt("" if j.get("employee_id") is None else j["employee_id"],80,True);cut=j.get("cutoff")
        if type(wd) is not bool:abort(422)
        if cut is not None:hm(cut)
        eid=str(uuid.uuid4())
        with write():
            if emp and not one("SELECT id FROM employees WHERE id=?",(emp,)):abort(422,description="등록된 사용자 ID가 아닙니다.")
            if one("SELECT id FROM exceptions WHERE emp=? AND work_date=?",(emp,day.isoformat())):abort(409)
            run("INSERT INTO exceptions VALUES(?,?,?,?,?)",(eid,day.isoformat(),emp,int(wd),cut));audit(a["username"],"exception_created",eid,"")
        return {"id":eid,"work_date":day.isoformat(),"employee_id":emp or None,"workday":wd,"cutoff":cut},201
    @app.delete("/api/admin/exceptions/<eid>")
    def exc_delete(eid):
        a=admin(True,True)
        with write():
            if not run("DELETE FROM exceptions WHERE id=?",(eid,)).rowcount:abort(404)
            audit(a["username"],"exception_deleted",eid,"")
        return {"ok":True}
    @app.get("/api/admin/audit")
    def audit_list():
        a=admin()
        rows=allrows("SELECT at,actor,action,target,department FROM audit WHERE ?='admin' OR department=? ORDER BY id DESC LIMIT 500",(a["role"],a["department"]))
        return {"items":[dict(r) for r in rows]}
    try: from webui import bp
    except ModuleNotFoundError as err:
        if err.name!="webui":raise
    else: app.register_blueprint(bp)
    return app
