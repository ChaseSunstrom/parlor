"""Shared bits: the SQLite database, settings, accounts and sessions."""

import hashlib
import datetime
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
from pathlib import Path

from fastapi import HTTPException, Request

import vault
import wal

log = logging.getLogger("parlor.core")
DATA = Path(os.environ.get("DATA_DIR", "/data"))
VIDEOS = Path(os.environ.get("VIDEO_DIR", "/videos"))
SESSION_DAYS = 30
RENEW = 86400  # seconds between fresh cookies for a session in use
COOKIE = "parlor_session"
OLD_COOKIE = "yeerr_session"  # compat: the cookie from before the rename still signs you in
HEADER = "parlor"  # X-Requested-With value every change must carry (other sites can't send it)
HEADERS = {HEADER, "yeerr"}  # compat: a page loaded before the rename sends the old value

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw TEXT,                      -- scrypt hash; NULL for Jellyfin accounts
  admin INTEGER NOT NULL DEFAULT 0,
  jellyfin_id TEXT UNIQUE,
  seerr_id INTEGER,             -- the Seerr user requests are made as
  jf_user TEXT,                 -- the Jellyfin user (name or id) they play as, set by an admin
  created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,       -- sha256 of the cookie, so a leaked database isn't a login
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created REAL NOT NULL,
  seen REAL NOT NULL,
  agent TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS subs (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  name TEXT, avatar TEXT, added REAL NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);
CREATE TABLE IF NOT EXISTS history (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  item TEXT NOT NULL,           -- JSON card: title, channel, duration...
  position REAL NOT NULL DEFAULT 0,
  watched REAL NOT NULL,
  PRIMARY KEY (user_id, video_id)
);
CREATE TABLE IF NOT EXISTS later (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  item TEXT NOT NULL,
  added REAL NOT NULL,
  PRIMARY KEY (user_id, video_id)
);
CREATE TABLE IF NOT EXISTS prefs (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,          -- JSON
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,          -- YouTube id of a downloaded video
  item TEXT NOT NULL,
  path TEXT NOT NULL,           -- relative to VIDEOS
  size INTEGER, quality TEXT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added REAL NOT NULL
);
-- the music folder's tag index (library.py); ids are hashes of the relative path, album and artist
CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,          -- tr-<hash of path>
  path TEXT NOT NULL UNIQUE,    -- relative to the music folder
  title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, album_artist TEXT NOT NULL,
  album_id TEXT NOT NULL, artist_id TEXT NOT NULL,   -- al-<hash>, ar-<hash>
  track INTEGER, disc INTEGER, year INTEGER, genre TEXT,
  secs REAL NOT NULL DEFAULT 0, bitrate INTEGER, size INTEGER NOT NULL, mtime REAL NOT NULL, suffix TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tracks_album ON tracks(album_id);
CREATE INDEX IF NOT EXISTS tracks_artist ON tracks(artist_id);
-- Subsonic API (subsonic.py): per-account stars, ratings and plays for tracks (tr-), albums (al-) and artists (ar-)
CREATE TABLE IF NOT EXISTS sub_meta (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  starred REAL, rating INTEGER, plays INTEGER NOT NULL DEFAULT 0, played REAL,
  PRIMARY KEY (user_id, item)
);
CREATE TABLE IF NOT EXISTS sub_playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, comment TEXT, public INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, changed REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sub_playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES sub_playlists(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, track_id TEXT NOT NULL,
  PRIMARY KEY (playlist_id, pos)
);
CREATE TABLE IF NOT EXISTS sub_queue (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tracks TEXT NOT NULL, current TEXT, position INTEGER, changed REAL NOT NULL, changed_by TEXT
);
CREATE TABLE IF NOT EXISTS sub_bookmarks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL, position INTEGER NOT NULL, comment TEXT, created REAL NOT NULL, changed REAL NOT NULL,
  PRIMARY KEY (user_id, track_id)
);
-- passwords for music apps: the Subsonic token login (md5 of secret + salt) needs the secret itself, so these
-- are random and separate from the account password; the secret also works as an OpenSubsonic apiKey
CREATE TABLE IF NOT EXISTS app_passwords (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, secret TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, created REAL NOT NULL, used REAL
);
-- API keys for other programs (api.py): hashed, each acting as its person; "search" keys only read
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, scope TEXT NOT NULL, hint TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, created REAL NOT NULL, used REAL
);
-- music requests followed through Lidarr, with YouTube as the fallback (musicreq.py)
CREATE TABLE IF NOT EXISTS music_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  album INTEGER UNIQUE, artist INTEGER, title TEXT NOT NULL DEFAULT '', artist_name TEXT NOT NULL DEFAULT '', image TEXT,
  state TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', via TEXT NOT NULL DEFAULT 'lidarr',
  created REAL NOT NULL, updated REAL NOT NULL, searched REAL, next_at REAL NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0, yt_tries INTEGER NOT NULL DEFAULT 0,  -- errors in a row talking to Lidarr; YouTube downloads that failed
  left_bytes INTEGER, moved REAL, job TEXT, command INTEGER, candidates TEXT, spotify TEXT
);
-- games asked for, followed through Questarr (gamereq.py): one per game (its Steam app id); picks are the releases an admin may choose from
CREATE TABLE IF NOT EXISTS game_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  app INTEGER NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '', image TEXT, year INTEGER,
  state TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', ext TEXT, game TEXT, picks TEXT, release TEXT,  -- ext, game: its request and its game in Questarr
  created REAL NOT NULL, updated REAL NOT NULL, next_at REAL NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0
);
-- books asked for (bookreq.py): one per Open Library work; tried: releases not to take again; gone: checks qBittorrent didn't list it
CREATE TABLE IF NOT EXISTS book_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  work TEXT NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', image TEXT, year INTEGER,
  state TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', release TEXT, tried TEXT, gone INTEGER NOT NULL DEFAULT 0,
  created REAL NOT NULL, updated REAL NOT NULL, next_at REAL NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0
);
-- private items (private.py): each person's key pair, the private half sealed by their password and by a recovery code
CREATE TABLE IF NOT EXISTS person_keys (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pub BLOB NOT NULL, sealed_pw BLOB NOT NULL, sealed_code BLOB NOT NULL, created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS private_items (
  id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file TEXT NOT NULL, size INTEGER NOT NULL, meta BLOB NOT NULL, created REAL NOT NULL  -- meta: sealed with the item's key
);
-- TVs (tv.py): codes a TV shows while it pairs (hashed, minutes long), and paired TVs, each tied to its own session
CREATE TABLE IF NOT EXISTS tv_codes (
  code TEXT PRIMARY KEY, claim TEXT NOT NULL UNIQUE, created REAL NOT NULL,  -- sha256 of the code and of the TV's claim secret
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, name TEXT          -- set when a phone enters the code
);
CREATE TABLE IF NOT EXISTS tvs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  session TEXT NOT NULL UNIQUE REFERENCES sessions(token) ON DELETE CASCADE,  -- signing out everywhere unpairs it
  created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS tv_links (                                    -- a code a TV shows so a phone can add itself as a remote
  code TEXT PRIMARY KEY, tv_id INTEGER NOT NULL REFERENCES tvs(id) ON DELETE CASCADE, created REAL NOT NULL  -- sha256 of the code
);
CREATE TABLE IF NOT EXISTS tv_remotes (                                  -- an account that added itself to one TV by its code
  tv_id INTEGER NOT NULL REFERENCES tvs(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created REAL NOT NULL, PRIMARY KEY (tv_id, user_id)
);
-- TV sets (tvhw.py): the hardware an admin added, and who may press its buttons. secret: an LG's key or a Samsung's token
CREATE TABLE IF NOT EXISTS tv_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL DEFAULT '',
  mac TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '', created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS tv_access (
  set_id INTEGER NOT NULL REFERENCES tv_sets(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (set_id, user_id)
);
CREATE TABLE IF NOT EXISTS twitch_follows (  -- Twitch channels each person follows in Parlor (live.py); no Twitch account needed
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, login TEXT NOT NULL, added REAL NOT NULL,
  PRIMARY KEY (user_id, login)
);
CREATE TABLE IF NOT EXISTS bulk_jobs (  -- whole sets requested through Seerr (bulk.py): each title's outcome, written as it goes
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, set_id INTEGER NOT NULL, name TEXT NOT NULL, created REAL NOT NULL,
  status TEXT NOT NULL,  -- queued, running, done or stopped
  note TEXT NOT NULL DEFAULT '',  -- why it stopped
  titles TEXT NOT NULL  -- JSON list: type, id, title, year, poster, state (waiting, requested, skipped, failed, left), why
);
CREATE TABLE IF NOT EXISTS private_shares (
  item_id TEXT NOT NULL REFERENCES private_items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wrapped BLOB NOT NULL,  -- the item's key, sealed to this person's public key
  PRIMARY KEY (item_id, user_id)
);
"""

COLUMNS = [
    ("videos", "keep", "INTEGER NOT NULL DEFAULT 0"),  # 1: never deleted by the retention rule
    ("users", "jf_user", "TEXT"),  # the Jellyfin user (name or id) they play as, set by an admin
    ("users", "blocked", "TEXT NOT NULL DEFAULT ''"),  # sections an admin closed to them (acl.py)
    ("users", "libraries", "TEXT"),  # NULL: every Jellyfin library; else a JSON list of library ids (jfaccess.py)
    ("users", "max_rating", "INTEGER"),  # NULL: no age limit; else Jellyfin's MaxParentalRating on their own user (jfaccess.py)
    ("users", "jf_own", "INTEGER NOT NULL DEFAULT 0"),  # 1: jf_user is a Jellyfin user Parlor made for them alone
    ("users", "steam_id", "TEXT"),  # their Steam profile's 17-digit id, for Games (games.py)
    ("users", "steam_token", "TEXT"),  # their sign-in to Steam, made by QR code (games.py): read only there, never sent out
    ("users", "household", "INTEGER NOT NULL DEFAULT 0"),  # 1: an admin made them part of the household: a TV can act as them (tv.py)
    ("users", "pin", "TEXT"),  # scrypt hash of the PIN that guards switching a TV to them; NULL: none
    ("tvs", "viewer_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL"),  # who the TV acts as; NULL: its owner
    ("sessions", "renewed", "REAL"),  # when its cookie was last given: once a day while in use, so the browser's 30 days slide like the server's
    ("tv_codes", "before", "TEXT"),  # the code this TV showed just before, good for its last minute (tv.py)
    ("sessions", "device", "TEXT"),  # sha256 of the Android app's device token (auth.py): it trades it for a new cookie once this one expires; ends with the row
]

_local = threading.local()
_ready: set = set()


def _connect(path: Path, timeout: float):
    """A new connection, with wal.lock held. Never to a second WAL: one opened after the WAL was deleted would make its own"""
    for _ in range(3):
        wal_look()
        try:
            conn = vault.connect(path, timeout=timeout, isolation_level=None, check_same_thread=False)
        except Exception:
            if not wal_lost():
                raise
            continue  # the files went in that very moment: the look deals with it
        if not wal_lost():
            return conn
        conn.close()  # it has written nothing yet
    raise wal.Stopped("Parlor is saving its database. Try again in a minute.")


def db() -> sqlite3.Connection:
    """This thread's connection (sqlite connections can't be shared across threads)."""
    path = DATA / "yeerr.db"  # compat: the database keeps its first name
    if wal.stopped:
        raise wal.Stopped(wal.stopped)
    conn = getattr(_local, "db", None)
    if conn is None or getattr(_local, "path", None) != path:
        path.parent.mkdir(parents=True, exist_ok=True)
        with wal.lock:  # one thread converts an old plain database; the others wait for it
            if not wal.holds(path):
                wal.check_start(path, vault.read)
            conn = _connect(path, 30)
            mode = conn.execute("PRAGMA journal_mode=WAL").fetchone()[0]
            conn.row_factory = vault.row_type(conn)
            conn.execute("PRAGMA foreign_keys=ON")
            if path not in _ready:
                conn.executescript(SCHEMA)
                for table, column, decl in COLUMNS:  # columns added after a table first shipped
                    if column not in {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}:
                        try:
                            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
                        except vault.OperationalError:  # another process added it first
                            pass
                _ready.add(path)
            if mode == "wal":  # in any other mode Parlor's own writes need the lock that hold() keeps others from
                wal.hold(path, lambda: vault.connect(path, timeout=10, isolation_level=None, check_same_thread=False))
        _local.db, _local.path = conn, path
    if wal.saving and not conn.in_transaction:  # what is under way finishes; the rest waits until the WAL is saved
        with wal.lock:
            pass
        if wal.stopped:
            raise wal.Stopped(wal.stopped)
    return conn


BACKUPS, KEEP_BACKUPS, BACKUP_HOUR = "backups", 7, 3
_BACKUP_NAME = re.compile(r"yeerr-\d{4}-\d{2}-\d{2}\.db")


def backup_db(day: datetime.date) -> Path:
    """A copy of the database for this day in DATA/backups, made by SQLite itself from a live connection (VACUUM INTO:
    a consistent snapshot, encrypted with the same key when the database is), then the oldest beyond KEEP_BACKUPS go.
    Written under a temporary name first, so a failure never leaves a half copy that looks whole."""
    folder = DATA / BACKUPS
    folder.mkdir(parents=True, exist_ok=True)
    os.chmod(folder, 0o700)
    final = folder / f"yeerr-{day.isoformat()}.db"
    tmp = folder / (final.name + ".partial")
    tmp.unlink(missing_ok=True)
    try:
        db().execute("VACUUM INTO ?", (str(tmp),))
        os.chmod(tmp, 0o600)
        os.replace(tmp, final)
    finally:
        tmp.unlink(missing_ok=True)
    for old in sorted(p for p in folder.iterdir() if _BACKUP_NAME.fullmatch(p.name))[:-KEEP_BACKUPS]:
        old.unlink(missing_ok=True)
    return final


def backup_due(now: datetime.datetime) -> bool:
    """After 3 in the morning, and today's copy isn't there yet."""
    return now.hour >= BACKUP_HOUR and not (DATA / BACKUPS / f"yeerr-{now.date().isoformat()}.db").exists()


def wal_lost() -> list:
    """the database's files that aren't where Parlor has them open (wal.py)"""
    return wal.lost(DATA / "yeerr.db")


def wal_look():
    """Nothing when they are all in place. Else what was in them is saved and Parlor restarts, or wal.Stopped"""
    wal.look(DATA / "yeerr.db", vault.connect_copy, vault.read, vault.write)


def start_watch():
    """Every few seconds: are the database's files still in their place? (Called once at startup.)"""
    def loop():
        while not wal.stopped:
            try:
                wal_look()
            except wal.Stopped:  # it said why in the log
                pass
            except Exception:
                log.exception("a file of the database is lost and couldn't be saved yet; Parlor tries again in half a minute")
            time.sleep(wal.LOOK)

    threading.Thread(target=loop, daemon=True, name="db-watch").start()


def readable() -> bool:
    """a plain question to the database gets its answer: what every page needs, so what "healthy" means. Asked on this
    thread's connection and on a fresh one, which reads the file: an open one may answer from memory while the file is broken"""
    ask = "SELECT key FROM settings LIMIT 1"
    try:
        one(ask)
        with wal.lock:
            fresh = _connect(DATA / "yeerr.db", 5)
        try:
            fresh.execute(ask).fetchone()
        finally:
            fresh.close()
        why = ""
    except Exception as exc:  # MemoryError is what SQLCipher makes of a page it can't read
        why = type(exc).__name__
    if why != readable.last:
        readable.last = why
        log.error("Parlor can't read its database (%s): every page fails until it can", why) if why else log.warning("Parlor reads its database again")
    return not why


readable.last = ""


def notice() -> dict:
    """what an admin still has to be told about the database ({} when nothing)"""
    return wal.notice(DATA / "yeerr.db", vault.read)


def notice_seen():
    wal.seen(DATA / "yeerr.db", vault.read, vault.write)


def start_backups():
    """A copy each night (called once at startup; the loop looks hourly, so a Parlor that was off at 3 catches up)."""
    def loop():
        while True:
            try:
                if backup_due(now := datetime.datetime.now()):
                    log.info("copied the database to %s", backup_db(now.date()).name)
            except Exception:
                log.exception("the nightly copy of the database failed")
            time.sleep(3600)

    threading.Thread(target=loop, daemon=True, name="db-backup").start()


def rows(sql, *args):
    return [dict(r) for r in db().execute(sql, args)]


def one(sql, *args):
    r = db().execute(sql, args).fetchone()
    return dict(r) if r else None


# --- settings: stored by an admin, with environment variables as defaults ----

ENV_DEFAULTS = {
    "seerr_url": "SEERR_URL",
    "seerr_key": "SEERR_API_KEY",
    "jellyfin_url": "JELLYFIN_URL",
    "jellyfin_key": "JELLYFIN_API_KEY",
    "jellyfin_user": "JELLYFIN_USER",
    "open_signup": "OPEN_SIGNUP",
    "video_keep_days": "VIDEO_KEEP_DAYS",
}


READERS: dict = {}  # setting -> a function reading it where its app keeps it (the stack's own apps), so no copy is stored


def setting(key: str, default: str = "") -> str:
    if key in READERS and (value := READERS[key]()):
        return value
    row = one("SELECT value FROM settings WHERE key = ?", key)
    if row and row["value"] is not None:
        return row["value"]
    return os.environ.get(ENV_DEFAULTS.get(key, ""), default) if key in ENV_DEFAULTS else default


def set_setting(key: str, value: str):
    db().execute("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                 (key, value))


# --- passwords and sessions ---------------------------------------------------

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${digest.hex()}"


def check_password(password: str, stored) -> bool:
    try:
        kind, salt, digest = (stored or "").split("$")
        mine = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1, dklen=32)
    except (ValueError, TypeError):
        return False
    return kind == "scrypt" and hmac.compare_digest(mine.hex(), digest)


LINKED = "EXISTS (SELECT 1 FROM tv_remotes r WHERE r.tv_id = t.id AND r.user_id = v.id)"  # SQL: the person v was added to the TV t by its code


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_session(user_id: int, agent: str = "") -> str:
    token = secrets.token_urlsafe(32)
    now = time.time()
    db().execute("INSERT INTO sessions(token, user_id, created, seen, renewed, agent) VALUES (?, ?, ?, ?, ?, ?)",
                 (_digest(token), user_id, now, now, now, agent[:200]))
    return token


def session_user(token: str):
    if not token:
        return None
    # a TV acts as its viewer while that person is still in the household or added to this TV, else as its owner (the session's own account)
    row = one("""SELECT u.id, u.name, u.admin, u.jellyfin_id, u.seerr_id, u.pw IS NOT NULL AS local, s.seen, s.renewed, t.id AS tv
                 FROM sessions s LEFT JOIN tvs t ON t.session = s.token
                 JOIN users u ON u.id = COALESCE((SELECT v.id FROM users v WHERE v.id = t.viewer_id AND (v.household = 1 OR """ + LINKED + """)), s.user_id)
                 WHERE s.token = ?""", _digest(token))
    if not row:
        return None
    now = time.time()
    if now - row["seen"] > SESSION_DAYS * 86400:
        # the cookie is done, but a row that holds an app's device token stays: the app signs in again with it, and nothing else ends it but You → Devices
        db().execute("DELETE FROM sessions WHERE token = ? AND device IS NULL", (_digest(token),))
        return None
    if now - row["seen"] > 3600:  # sliding expiry, written at most hourly
        db().execute("UPDATE sessions SET seen = ? WHERE token = ?", (now, _digest(token)))
    row.pop("seen")
    row["renew"] = now - (row.pop("renewed") or 0) > RENEW  # the guard takes this off and gives the cookie again (renew)
    row["admin"], row["local"] = bool(row["admin"]) and not row["tv"], bool(row["local"])  # a TV in the living room is never an admin (tv: its id, kept for the guard)
    return row


def renew(token: str) -> bool:
    """This session's cookie is about to be given again: noted, once, and only while the session still stands."""
    now = time.time()
    return db().execute("UPDATE sessions SET renewed = ? WHERE token = ? AND (renewed IS NULL OR renewed < ?)", (now, _digest(token), now - RENEW)).rowcount == 1


def unpick(user_id: int):
    """No TV acts as this person any more (they signed out everywhere, changed their password or PIN, or left the household):
    a TV goes back to its owner, and picking them again asks for the PIN again."""
    db().execute("UPDATE tvs SET viewer_id = NULL WHERE viewer_id = ?", (user_id,))


def drop_session(token: str):
    db().execute("DELETE FROM sessions WHERE token = ?", (_digest(token or ""),))


def set_cookie(response, request: Request, token: str):
    https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=https, path="/")


# --- request helpers ------------------------------------------------------------

def session_cookie(request: Request) -> str:
    return request.cookies.get(COOKIE) or request.cookies.get(OLD_COOKIE) or ""


def me(request: Request) -> dict:
    """The signed-in user (the middleware already refused anyone else)."""
    return request.state.user


def admin(request: Request) -> dict:
    user = request.state.user
    if not user["admin"]:
        raise HTTPException(403, "Only an admin can do that")
    return user


NAME = re.compile(r"^[\w .@-]{1,40}$")


def valid_name(name: str) -> str:
    name = (name or "").strip()
    if not NAME.match(name):
        raise HTTPException(422, "Names are 1 to 40 letters, numbers, spaces or . @ - _")
    return name


def valid_password(password: str) -> str:
    if len(password or "") < 8:
        raise HTTPException(422, "Passwords need at least 8 characters")
    return password


def dumps(x) -> str:
    return json.dumps(x, separators=(",", ":"))
