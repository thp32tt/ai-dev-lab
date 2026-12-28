"""Korean PC-OFF web console; all authentication & authorization live in the API."""
from flask import Blueprint, render_template, make_response, send_from_directory
from pathlib import Path

BASE = Path(__file__).resolve().parent
bp = Blueprint("pcoff_ui", __name__, template_folder=str(BASE / "templates"))

@bp.get("/")
def index():
    resp = make_response(render_template("admin/index.html"))
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["Content-Security-Policy"] = ("default-src 'self'; script-src 'self'; style-src 'self'; "
        "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'")
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    return resp

@bp.get("/ui-assets/<name>")
def asset(name):
    # Strictly known files and explicit ES module types (including on Windows).
    types = {"ui.css":"text/css","ui.mjs":"text/javascript","ui-core.mjs":"text/javascript"}
    if name not in types:
        from flask import abort
        abort(404)
    r = send_from_directory(BASE / "static" / "pcoff", name, mimetype=types[name], max_age=0)
    r.headers["X-Content-Type-Options"] = "nosniff"
    return r
