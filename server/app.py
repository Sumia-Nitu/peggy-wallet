"""Small production-style web server for the website: static files + an accounts API.

Standard library only (no pip install). Run from the repository root:

    python -m server                      # http://127.0.0.1:8000
    python -m server --port 9000 --db data/accounts.db

API (JSON):
    GET  /api/health                      -> {"ok": true, "app": ..., "accounts": "server"}
    POST /api/auth/signup                 {email, password, name}
    POST /api/auth/login                  {email, password, remember}
    POST /api/auth/logout                 (CSRF)
    GET  /api/auth/me                     -> user, csrf token, recent activity (401 when signed out)
    GET  /api/auth/session                -> same, but 200 with signedIn=false when signed out
    POST /api/auth/password               {current, new}       (CSRF)
    POST /api/auth/delete                 {password}           (CSRF)
    POST /api/auth/reset-request          {email}  (always 200; dev link printed to the console)
    POST /api/auth/reset                  {token, password}

Every response carries security headers (CSP, frame-ancestors none, nosniff, no referrer).
State-changing requests from a signed-in session must send the X-CSRF-Token header.
"""
from __future__ import annotations

import argparse
import hmac
import json
import mimetypes
import os
import sys
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .auth import REMEMBER_TTL, SESSION_TTL, AccountStore, AuthError

ROOT = Path(__file__).resolve().parent.parent
MAX_BODY = 16 * 1024
DENY = {"server", "tests", ".git", ".github", "data", "outputs_private"}
CSP = ("default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob:; "
       "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; "
       "connect-src 'self' https://open.er-api.com https://date.nager.at https://api.wise.com https://eth.blockscout.com https://eth-sepolia.blockscout.com "
       "https://api.anthropic.com https://api.openai.com https://generativelanguage.googleapis.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; "
       "frame-ancestors 'none'; base-uri 'self'; form-action 'self'")


class Handler(BaseHTTPRequestHandler):
    server_version = "PeggyServer/1.0"
    store: AccountStore = None          # set by make_server
    app_name = "peggy"
    secure_cookies = False
    reset_links: list = []              # last reset links (also printed), exposed only to tests

    # ------------------------------------------------------------------ plumbing
    def log_message(self, fmt, *args):  # quieter, and never logs request bodies
        if os.environ.get("PEGGY_QUIET") != "1":
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def _headers(self, status: int, ctype: str, length: int, extra: dict | None = None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        for k, v in (extra or {}).items():
            if isinstance(v, list):
                for item in v:
                    self.send_header(k, item)
            else:
                self.send_header(k, v)
        self.end_headers()

    def _json(self, status: int, payload: dict, cookies: list | None = None):
        body = json.dumps(payload).encode()
        self._headers(status, "application/json; charset=utf-8", len(body), {"Cache-Control": "no-store", **({"Set-Cookie": cookies} if cookies else {})})
        self.wfile.write(body)

    def _error(self, e: AuthError):
        self._json(e.status, {"ok": False, "error": str(e), "code": e.code})

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise AuthError("Request too large.", 413, "too_large")
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            raise AuthError("Expected JSON.", 415, "unsupported_media_type")
        try:
            data = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            raise AuthError("Malformed JSON.", 400, "bad_json")
        if not isinstance(data, dict):
            raise AuthError("Expected a JSON object.", 400, "bad_json")
        return data

    def _token(self) -> str | None:
        c = SimpleCookie(self.headers.get("Cookie") or "")
        m = c.get(f"{self.app_name}_sid")
        return m.value if m else None

    def _cookie(self, token: str, max_age: int) -> str:
        return (f"{self.app_name}_sid={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}"
                + ("; Secure" if self.secure_cookies else ""))

    def _addr(self) -> str:
        return self.client_address[0]

    def _session(self, need_csrf: bool):
        sess = self.store.session(self._token())
        if sess is None:
            raise AuthError("Please sign in.", 401, "unauthenticated")
        if need_csrf and not hmac.compare_digest(self.headers.get("X-CSRF-Token") or "", sess.csrf):
            raise AuthError("Security check failed. Reload the page and try again.", 403, "csrf")
        return sess

    @staticmethod
    def _user(sess) -> dict:
        return {"email": sess.email, "name": sess.name, "since": sess.created_at, "expires": sess.expires}

    # ------------------------------------------------------------------ API
    def do_POST(self):
        path = urlsplit(self.path).path
        try:
            if not path.startswith("/api/"):
                raise AuthError("Not found.", 404, "not_found")
            data = self._body()
            addr = self._addr()
            if path == "/api/auth/signup":
                self.store.sign_up(data.get("email", ""), data.get("password", ""), data.get("name", ""), addr)
                token, sess = self.store.sign_in(data.get("email", ""), data.get("password", ""), addr)
                return self._json(201, {"ok": True, "user": self._user(sess), "csrf": sess.csrf}, [self._cookie(token, SESSION_TTL)])
            if path == "/api/auth/login":
                remember = bool(data.get("remember"))
                token, sess = self.store.sign_in(data.get("email", ""), data.get("password", ""), addr, remember)
                return self._json(200, {"ok": True, "user": self._user(sess), "csrf": sess.csrf},
                                  [self._cookie(token, REMEMBER_TTL if remember else SESSION_TTL)])
            if path == "/api/auth/logout":
                self._session(need_csrf=True)
                self.store.sign_out(self._token())
                return self._json(200, {"ok": True}, [self._cookie("", 0)])
            if path == "/api/auth/password":
                sess = self._session(need_csrf=True)
                self.store.change_password(sess, data.get("current", ""), data.get("new", ""), addr)
                return self._json(200, {"ok": True})
            if path == "/api/auth/delete":
                sess = self._session(need_csrf=True)
                self.store.delete_account(sess, data.get("password", ""), addr)
                return self._json(200, {"ok": True}, [self._cookie("", 0)])
            if path == "/api/auth/reset-request":
                token = self.store.request_reset(data.get("email", ""), addr)
                if token:
                    host = self.headers.get("Host") or "127.0.0.1"
                    link = f"http://{host}/#reset?token={token}"
                    self.reset_links.append(link)
                    sys.stderr.write(f"\n[password reset] {data.get('email', '')}: {link}\n(development server: links are printed here instead of emailed)\n\n")
                return self._json(200, {"ok": True, "message": "If that email has an account, a reset link has been sent."})
            if path == "/api/auth/reset":
                self.store.reset_password(data.get("token", ""), data.get("password", ""), addr)
                return self._json(200, {"ok": True})
            raise AuthError("Not found.", 404, "not_found")
        except AuthError as e:
            self._error(e)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/health":
            return self._json(200, {"ok": True, "app": self.app_name, "accounts": "server"})
        if path == "/api/auth/session":            # 200 either way, so a signed-out visitor sees no error
            try:
                sess = self._session(need_csrf=False)
            except AuthError:
                return self._json(200, {"ok": True, "signedIn": False, "user": None})
            return self._json(200, {"ok": True, "signedIn": True, "user": self._user(sess), "csrf": sess.csrf, "activity": self.store.activity(sess)})
        if path == "/api/auth/me":
            try:
                sess = self._session(need_csrf=False)
                return self._json(200, {"ok": True, "user": self._user(sess), "csrf": sess.csrf, "activity": self.store.activity(sess)})
            except AuthError as e:
                return self._error(e)
        if path.startswith("/api/"):
            return self._error(AuthError("Not found.", 404, "not_found"))
        self._static(path)

    def do_HEAD(self):
        self.do_GET()

    # ------------------------------------------------------------------ static files
    def _static(self, path: str):
        rel = unquote(path).lstrip("/") or "index.html"
        parts = Path(rel).parts
        if any(p.startswith(".") or p == ".." for p in parts) or (parts and parts[0] in DENY) or rel.endswith((".db", ".py", ".env")):
            return self._plain(404, "Not found")
        target = (ROOT / rel).resolve()
        if ROOT not in target.parents and target != ROOT:
            return self._plain(404, "Not found")
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            return self._plain(404, "Not found")
        body = target.read_bytes()
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self._headers(200, ctype, len(body), {"Cache-Control": "no-cache"})
        if self.command != "HEAD":
            self.wfile.write(body)

    def _plain(self, status: int, text: str):
        body = text.encode()
        self._headers(status, "text/plain; charset=utf-8", len(body))
        if self.command != "HEAD":
            self.wfile.write(body)


def make_server(host: str, port: int, db: Path | str, app_name: str, iterations: int | None = None) -> ThreadingHTTPServer:
    kw = {"iterations": iterations} if iterations else {}
    store = AccountStore(db, **kw)
    handler = type("BoundHandler", (Handler,), {"store": store, "app_name": app_name,
                                                "secure_cookies": os.environ.get("PEGGY_SECURE_COOKIES") == "1", "reset_links": []})
    return ThreadingHTTPServer((host, port), handler)


def main(app_name: str = "peggy") -> None:
    ap = argparse.ArgumentParser(description="Serve the website with real email + password accounts.")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--db", default=str(ROOT / "data" / "accounts.db"))
    a = ap.parse_args()
    Path(a.db).parent.mkdir(parents=True, exist_ok=True)
    srv = make_server(a.host, a.port, a.db, app_name)
    print(f"Serving {ROOT.name} with accounts at http://{a.host}:{a.port}  (database: {a.db})  Ctrl+C to stop")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
