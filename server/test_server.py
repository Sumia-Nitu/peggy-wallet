"""End-to-end tests for the accounts server (standard library only)."""
import json
import os
import threading
import unittest
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

os.environ["PEGGY_QUIET"] = "1"
from server.app import make_server  # noqa: E402
from server.auth import AccountStore, password_problems  # noqa: E402

GOOD = "Correct-Horse-7"


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.srv = make_server("127.0.0.1", 0, ":memory:", "test", iterations=2_000)   # fast hashing for tests
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.jar = CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()

    def call(self, method, path, body=None, csrf=None, opener=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        if csrf:
            req.add_header("X-CSRF-Token", csrf)
        def parse(raw):
            try:
                return json.loads(raw or b"{}")
            except ValueError:
                return {"text": raw.decode(errors="replace")}
        try:
            with (opener or self.op).open(req) as r:
                return r.status, parse(r.read()), r.headers
        except urllib.error.HTTPError as e:
            return e.code, parse(e.read()), e.headers

    def test_signup_login_me_logout(self):
        s, j, h = self.call("POST", "/api/auth/signup", {"email": "Student@Example.com", "password": GOOD, "name": "Rahim"})
        self.assertEqual(s, 201, j)
        self.assertIn("HttpOnly", h["Set-Cookie"]); self.assertIn("SameSite=Strict", h["Set-Cookie"])
        s, me, _ = self.call("GET", "/api/auth/me")
        self.assertEqual((s, me["user"]["email"]), (200, "student@example.com"))
        s, j, _ = self.call("POST", "/api/auth/logout", {})                       # no CSRF token
        self.assertEqual(s, 403)
        s, j, _ = self.call("POST", "/api/auth/logout", {}, csrf=me["csrf"])
        self.assertEqual(s, 200)
        self.assertEqual(self.call("GET", "/api/auth/me")[0], 401)
        s, j, _ = self.call("GET", "/api/auth/session")
        self.assertEqual((s, j["signedIn"], j["user"]), (200, False, None))
        s, j, _ = self.call("POST", "/api/auth/login", {"email": "student@example.com", "password": GOOD})
        self.assertEqual(s, 200)

    def test_generic_errors_and_lockout(self):
        self.call("POST", "/api/auth/signup", {"email": "a@example.com", "password": GOOD})
        s1, j1, _ = self.call("POST", "/api/auth/login", {"email": "a@example.com", "password": "wrong-Password-1"})
        s2, j2, _ = self.call("POST", "/api/auth/login", {"email": "nobody@example.com", "password": "wrong-Password-1"})
        self.assertEqual((s1, j1["error"]), (s2, j2["error"]))                      # no account enumeration
        for _ in range(5):
            self.call("POST", "/api/auth/login", {"email": "a@example.com", "password": "wrong-Password-1"})
        s, j, _ = self.call("POST", "/api/auth/login", {"email": "a@example.com", "password": GOOD})
        self.assertEqual(s, 429)

    def test_weak_password_and_bad_email(self):
        self.assertEqual(self.call("POST", "/api/auth/signup", {"email": "x@example.com", "password": "short"})[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/signup", {"email": "not-an-email", "password": GOOD})[0], 400)
        self.assertTrue(password_problems("password123"))
        self.assertTrue(password_problems("rahimsecret!!A1", "rahim@example.com"))
        self.assertFalse(password_problems(GOOD))

    def test_change_password_and_delete(self):
        self.call("POST", "/api/auth/signup", {"email": "c@example.com", "password": GOOD})
        csrf = self.call("GET", "/api/auth/me")[1]["csrf"]
        self.assertEqual(self.call("POST", "/api/auth/password", {"current": "nope-Nope-123", "new": "Another-Pass-88"}, csrf)[0], 401)
        self.assertEqual(self.call("POST", "/api/auth/password", {"current": GOOD, "new": "Another-Pass-88"}, csrf)[0], 200)
        self.assertEqual(self.call("POST", "/api/auth/delete", {"password": "Another-Pass-88"}, csrf)[0], 200)
        self.assertEqual(self.call("POST", "/api/auth/login", {"email": "c@example.com", "password": "Another-Pass-88"})[0], 401)

    def test_password_reset_single_use(self):
        self.call("POST", "/api/auth/signup", {"email": "r@example.com", "password": GOOD})
        s, j, _ = self.call("POST", "/api/auth/reset-request", {"email": "r@example.com"})
        s2, j2, _ = self.call("POST", "/api/auth/reset-request", {"email": "unknown@example.com"})
        self.assertEqual((s, j["message"]), (s2, j2["message"]))
        token = self.srv.RequestHandlerClass.reset_links[-1].split("token=")[1]
        self.assertEqual(self.call("POST", "/api/auth/reset", {"token": token, "password": "Brand-New-Pass-5"})[0], 200)
        self.assertEqual(self.call("POST", "/api/auth/reset", {"token": token, "password": "Brand-New-Pass-6"})[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/login", {"email": "r@example.com", "password": "Brand-New-Pass-5"})[0], 200)

    def test_static_security(self):
        for bad in ["/server/auth.py", "/../etc/passwd", "/.git/config", "/data/accounts.db", "/%2e%2e/%2e%2e/etc/passwd"]:
            with self.subTest(bad):
                self.assertEqual(self.call("GET", bad)[0], 404)
        req = urllib.request.Request(self.base + "/api/health")
        with urllib.request.urlopen(req) as r:
            self.assertIn("frame-ancestors 'none'", r.headers["Content-Security-Policy"])
            self.assertEqual(r.headers["X-Content-Type-Options"], "nosniff")

    def test_rejects_non_json_and_large_bodies(self):
        req = urllib.request.Request(self.base + "/api/auth/login", data=b"email=a", method="POST")
        req.add_header("Content-Type", "application/x-www-form-urlencoded")
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req)
        self.assertEqual(cm.exception.code, 415)
        self.assertEqual(self.call("POST", "/api/auth/login", {"email": "a" * 20000})[0], 413)

    def test_hash_upgrade_and_store(self):
        st = AccountStore(":memory:", iterations=1_000)
        st.sign_up("u@example.com", GOOD)
        st.iterations = 3_000
        st.sign_in("u@example.com", GOOD)
        self.assertEqual(st.db.execute("SELECT iterations FROM users").fetchone()[0], 3_000)


if __name__ == "__main__":
    unittest.main()
