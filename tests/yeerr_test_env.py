"""Imported first by every test: a throwaway data, video and music folder, then the app."""
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "app"))
if (HERE.parent / ".tmp").is_dir():  # a checkout with its own scratch folder (git-ignored): the throwaway data goes there, not into /tmp
    tempfile.tempdir = str(HERE.parent / ".tmp")
TMP = Path(tempfile.mkdtemp(prefix="yeerr-test-"))
for name in ("data", "videos", "music"):
    (TMP / name).mkdir()
os.environ.update(DATA_DIR=str(TMP / "data"), VIDEO_DIR=str(TMP / "videos"), MUSIC_DIR=str(TMP / "music"),
                  SEERR_URL="", SEERR_API_KEY="", JELLYFIN_URL="", OPEN_SIGNUP="0", UPDATE_HOURS="0")
os.chdir(TMP / "music")  # music-fndr writes relative to the working directory

from fastapi.testclient import TestClient  # noqa: E402

import app as yeerr  # noqa: E402
import bookreq  # noqa: E402
import bulk  # noqa: E402
import cast  # noqa: E402
import core  # noqa: E402
import gamereq  # noqa: E402
import library  # noqa: E402
import music  # noqa: E402
import musicreq  # noqa: E402
import wal  # noqa: E402

bookreq.start = gamereq.start = lambda: None  # the tests step the request workers themselves: a live one would step in between
WORKERS = ((bulk, "start"), (cast, "start"), (library, "start"), (musicreq, "start"), (core, "start_watch"), (core, "start_backups"))
real = {f"{part.__name__}.{name}": getattr(part, name) for part, name in WORKERS}  # for a test of the start itself


def no_workers():
    """For the test files that start the server: its other workers don't start with it. They would go on through every test after it,
    in whatever folder that one uses. (The browser scripts, each a process of its own, keep them.)"""
    for part, name in WORKERS:
        setattr(part, name, lambda: None)



def _no_restart():
    raise RuntimeError("a test asked Parlor to restart")


# a test that turns healing on must never pip-install into the dev venv or end the run (exit 3): tests of them patch their own
music.update_ytdlp = lambda pre=False: False
music.restart = wal.restart = _no_restart

H = {"X-Requested-With": "parlor"}


def client():
    return TestClient(yeerr.app)


def signed_in(name, password="correct horse", admin=False):
    """A client signed in as `name`, creating the account (the first one is the admin)."""
    c = client()
    if not core.one("SELECT 1 AS x FROM users LIMIT 1"):  # first run: "admin" is always the first account
        assert c.post("/api/auth/setup", json={"name": "admin", "password": "correct horse"}, headers=H).status_code == 200
        if name == "admin":
            return c
        c = client()
    if not core.one("SELECT 1 AS x FROM users WHERE name = ?", name):
        import auth

        auth.create_user(name, password, admin)
    r = c.post("/api/auth/login", json={"name": name, "password": password}, headers=H)
    assert r.status_code == 200, r.text
    return c
