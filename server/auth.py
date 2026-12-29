"""Account store: email + password accounts in SQLite, using only the Python standard library.

Security design
---------------
* Passwords: PBKDF2-HMAC-SHA256, 600,000 iterations (OWASP 2023), 16-byte random salt per user.
  The iteration count is stored per user, so it can be raised later and old hashes upgraded on sign-in.
* Comparisons use hmac.compare_digest (constant time).
* Sessions: 32-byte random tokens. Only the SHA-256 of a token is stored, so a stolen database
  cannot be replayed as sessions. Each session carries its own CSRF token.
* Brute force: at most 5 failed sign-ins per email per 15 minutes and 30 per client address,
  then a temporary lock. Error messages never reveal whether an email is registered.
* Password reset: single-use tokens, stored hashed, valid for 30 minutes. In development the
  link is printed to the server console instead of being emailed.
"""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

ITERATIONS = 600_000
SESSION_TTL = 8 * 3600
REMEMBER_TTL = 30 * 86400
RESET_TTL = 30 * 60
WINDOW = 15 * 60
MAX_FAILS_EMAIL = 5
MAX_FAILS_ADDR = 30
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$")
COMMON = {"password", "password1", "password123", "123456789", "1234567890", "qwertyuiop", "iloveyou",
          "letmein123", "welcome123", "admin12345", "abc1234567", "passw0rd!", "football123", "monkey12345"}


class AuthError(Exception):
    """An error that is safe to show to the user."""

    def __init__(self, message: str, status: int = 400, code: str = "bad_request"):
        super().__init__(message)
        self.status, self.code = status, code


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def password_problems(password: str, email: str = "") -> list[str]:
    """Return the policy rules a password breaks (empty list = acceptable)."""
    p = password or ""
    issues = []
    if len(p) < 10:
        issues.append("at least 10 characters")
    if len(p) > 256:
        issues.append("at most 256 characters")
    classes = sum(bool(re.search(r, p)) for r in (r"[a-z]", r"[A-Z]", r"\d", r"[^A-Za-z0-9]"))
    if len(p) < 16 and classes < 3:
        issues.append("three of: lower case, upper case, digit, symbol (or 16+ characters)")
    if p.lower() in COMMON:
        issues.append("not a common password")
    local = normalize_email(email).split("@")[0]
    if len(local) >= 4 and local in p.lower():
        issues.append("must not contain your email name")
    return issues


def hash_password(password: str, salt: Optional[bytes] = None, iterations: int = ITERATIONS) -> tuple[str, str, int]:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return salt.hex(), digest.hex(), iterations


def verify_password(password: str, salt_hex: str, hash_hex: str, iterations: int) -> bool:
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), iterations)
    return hmac.compare_digest(digest.hex(), hash_hex)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass
class Session:
    user_id: int
    email: str
    name: str
    csrf: str
    expires: int
    created_at: int


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_login INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS attempts_key ON attempts(key, at);
CREATE TABLE IF NOT EXISTS resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  addr TEXT NOT NULL DEFAULT ''
);
"""


class AccountStore:
    """Thread-safe account store. One SQLite connection guarded by a lock (simple and sufficient here)."""

    def __init__(self, path: Path | str, clock=time.time, iterations: int = ITERATIONS):
        self.clock = clock
        self.iterations = iterations
        self.lock = threading.Lock()
        self.db = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.execute("PRAGMA journal_mode = WAL") if str(path) != ":memory:" else None
        self.db.executescript(SCHEMA)

    def now(self) -> int:
        return int(self.clock())

    # ------------------------------------------------------------------ rate limiting
    def _fails(self, key: str) -> int:
        since = self.now() - WINDOW
        return self.db.execute("SELECT COUNT(*) FROM attempts WHERE key = ? AND at > ?", (key, since)).fetchone()[0]

    def _record_fail(self, *keys: str) -> None:
        for k in keys:
            self.db.execute("INSERT INTO attempts(key, at) VALUES (?, ?)", (k, self.now()))

    def _check_rate(self, email: str, addr: str) -> None:
        if self._fails("email:" + email) >= MAX_FAILS_EMAIL or self._fails("addr:" + addr) >= MAX_FAILS_ADDR:
            raise AuthError("Too many attempts. Wait 15 minutes and try again.", 429, "rate_limited")

    def _event(self, user_id: Optional[int], kind: str, addr: str = "") -> None:
        self.db.execute("INSERT INTO events(user_id, kind, at, addr) VALUES (?, ?, ?, ?)", (user_id, kind, self.now(), addr))

    # ------------------------------------------------------------------ accounts
    def sign_up(self, email: str, password: str, name: str = "", addr: str = "") -> int:
        email = normalize_email(email)
        name = (name or "").strip()[:80]
        if not EMAIL_RE.match(email):
            raise AuthError("Enter a valid email address.", 400, "invalid_email")
        problems = password_problems(password, email)
        if problems:
            raise AuthError("Password needs " + "; ".join(problems) + ".", 400, "weak_password")
        salt, digest, it = hash_password(password, iterations=self.iterations)
        with self.lock:
            self._check_rate(email, addr)
            try:
                cur = self.db.execute("INSERT INTO users(email, name, salt, hash, iterations, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                                      (email, name, salt, digest, it, self.now()))
            except sqlite3.IntegrityError:
                # Do not reveal that the account exists; count it like a failure to slow enumeration.
                self._record_fail("addr:" + addr)
                raise AuthError("This email cannot be used to create an account. Try signing in instead.", 409, "unavailable")
            self._event(cur.lastrowid, "signup", addr)
            return cur.lastrowid

    def sign_in(self, email: str, password: str, addr: str = "", remember: bool = False) -> tuple[str, Session]:
        email = normalize_email(email)
        with self.lock:
            self._check_rate(email, addr)
            row = self.db.execute("SELECT id, name, salt, hash, iterations FROM users WHERE email = ?", (email,)).fetchone()
            if row is None:
                # Spend the same time as a real check so timing does not reveal unknown emails.
                verify_password(password or "", "00" * 16, "00" * 32, self.iterations)
                self._record_fail("email:" + email, "addr:" + addr)
                raise AuthError("Email or password is incorrect.", 401, "invalid_credentials")
            uid, name, salt, digest, it = row
            if not verify_password(password or "", salt, digest, it):
                self._record_fail("email:" + email, "addr:" + addr)
                self._event(uid, "login_failed", addr)
                raise AuthError("Email or password is incorrect.", 401, "invalid_credentials")
            if it < self.iterations:                                   # transparent hash upgrade
                s, d, i = hash_password(password, iterations=self.iterations)
                self.db.execute("UPDATE users SET salt = ?, hash = ?, iterations = ? WHERE id = ?", (s, d, i, uid))
            self.db.execute("DELETE FROM attempts WHERE key = ?", ("email:" + email,))
            self.db.execute("UPDATE users SET last_login = ? WHERE id = ?", (self.now(), uid))
            self._event(uid, "login", addr)
            return self._new_session(uid, email, name, REMEMBER_TTL if remember else SESSION_TTL)

    def _new_session(self, uid: int, email: str, name: str, ttl: int) -> tuple[str, Session]:
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(24)
        now = self.now()
        self.db.execute("INSERT INTO sessions(token_hash, user_id, csrf, created_at, expires) VALUES (?, ?, ?, ?, ?)",
                        (token_hash(token), uid, csrf, now, now + ttl))
        return token, Session(uid, email, name, csrf, now + ttl, now)

    def session(self, token: Optional[str]) -> Optional[Session]:
        if not token:
            return None
        with self.lock:
            row = self.db.execute(
                "SELECT s.user_id, u.email, u.name, s.csrf, s.expires, s.created_at FROM sessions s JOIN users u ON u.id = s.user_id "
                "WHERE s.token_hash = ?", (token_hash(token),)).fetchone()
            if row is None:
                return None
            if row[4] <= self.now():
                self.db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(token),))
                return None
            return Session(*row)

    def sign_out(self, token: Optional[str]) -> None:
        if token:
            with self.lock:
                self.db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(token),))

    def change_password(self, sess: Session, current: str, new: str, addr: str = "") -> None:
        with self.lock:
            salt, digest, it = self.db.execute("SELECT salt, hash, iterations FROM users WHERE id = ?", (sess.user_id,)).fetchone()
            if not verify_password(current or "", salt, digest, it):
                self._record_fail("email:" + sess.email, "addr:" + addr)
                raise AuthError("Your current password is incorrect.", 401, "invalid_credentials")
            problems = password_problems(new, sess.email)
            if problems:
                raise AuthError("Password needs " + "; ".join(problems) + ".", 400, "weak_password")
            s, d, i = hash_password(new, iterations=self.iterations)
            self.db.execute("UPDATE users SET salt = ?, hash = ?, iterations = ? WHERE id = ?", (s, d, i, sess.user_id))
            self.db.execute("DELETE FROM sessions WHERE user_id = ? AND csrf != ?", (sess.user_id, sess.csrf))  # sign out elsewhere
            self._event(sess.user_id, "password_changed", addr)

    def delete_account(self, sess: Session, password: str, addr: str = "") -> None:
        with self.lock:
            salt, digest, it = self.db.execute("SELECT salt, hash, iterations FROM users WHERE id = ?", (sess.user_id,)).fetchone()
            if not verify_password(password or "", salt, digest, it):
                self._record_fail("email:" + sess.email, "addr:" + addr)
                raise AuthError("Your password is incorrect.", 401, "invalid_credentials")
            self.db.execute("DELETE FROM users WHERE id = ?", (sess.user_id,))
            self._event(None, "account_deleted", addr)

    def activity(self, sess: Session, limit: int = 8) -> list[dict]:
        with self.lock:
            rows = self.db.execute("SELECT kind, at FROM events WHERE user_id = ? ORDER BY id DESC LIMIT ?", (sess.user_id, limit)).fetchall()
        return [{"kind": k, "at": at} for k, at in rows]

    # ------------------------------------------------------------------ password reset
    def request_reset(self, email: str, addr: str = "") -> Optional[str]:
        """Return a reset token for a registered email, or None. Callers must answer identically either way."""
        email = normalize_email(email)
        with self.lock:
            self._check_rate(email, addr)
            self._record_fail("addr:" + addr)                     # resets count toward the address budget
            row = self.db.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
            if row is None:
                return None
            token = secrets.token_urlsafe(32)
            self.db.execute("INSERT INTO resets(token_hash, user_id, expires) VALUES (?, ?, ?)", (token_hash(token), row[0], self.now() + RESET_TTL))
            self._event(row[0], "reset_requested", addr)
            return token

    def reset_password(self, token: str, new: str, addr: str = "") -> None:
        with self.lock:
            row = self.db.execute("SELECT r.user_id, r.expires, r.used, u.email FROM resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ?",
                                  (token_hash(token or ""),)).fetchone()
            if row is None or row[2] or row[1] <= self.now():
                raise AuthError("This reset link is invalid or has expired.", 400, "invalid_token")
            uid, _, _, email = row
            problems = password_problems(new, email)
            if problems:
                raise AuthError("Password needs " + "; ".join(problems) + ".", 400, "weak_password")
            s, d, i = hash_password(new, iterations=self.iterations)
            self.db.execute("UPDATE users SET salt = ?, hash = ?, iterations = ? WHERE id = ?", (s, d, i, uid))
            self.db.execute("UPDATE resets SET used = 1 WHERE token_hash = ?", (token_hash(token),))
            self.db.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))
            self._event(uid, "password_reset", addr)
