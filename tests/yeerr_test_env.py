"""Imported first by every test: a throwaway data, video and music folder, then the app."""
import os
import sys
import tempfile
import threading
import time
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
import musicpages  # noqa: E402
import musicreq  # noqa: E402
import uvicorn  # noqa: E402
import wal  # noqa: E402
import yt  # noqa: E402

bookreq.start = gamereq.start = lambda: None  # the tests step the request workers themselves: a live one would step in between
WORKERS = ((bulk, "start"), (cast, "start"), (library, "start"), (musicreq, "start"), (core, "start_watch"), (core, "start_backups"),
           (music, "start_worker"), (musicpages, "start"), (yt, "start"))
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


def start_server(app, port=0, **config):
    """A real server in this process, on a thread of its own: (server, its port). Whoever starts one stops it with stop_server()"""
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, **{"log_level": "warning", **config}))
    server.thread = threading.Thread(target=server.run, daemon=True)
    server.thread.start()
    end = time.monotonic() + 60
    while not server.started:
        assert server.thread.is_alive() and time.monotonic() < end, "the test's server didn't start"
        time.sleep(0.02)
    return server, server.servers[0].sockets[0].getsockname()[1]


def stop_server(server):
    """It, its open streams and its threads are gone when this returns: a stream left open asks for its session again and again,
    in whatever folder the next test uses"""
    loop = server.servers[0].get_loop()
    server.should_exit = True
    end = time.monotonic() + 30
    while server.thread.is_alive() and time.monotonic() < end:
        try:  # uvicorn waits for open connections as long as they like: they are cut, which ends their streams
            for c in list(server.server_state.connections):
                loop.call_soon_threadsafe(c.transport.abort)
        except RuntimeError:  # the set changed meanwhile, or the loop is closed already
            pass
        server.thread.join(0.1)
    assert not server.thread.is_alive(), "the test's server didn't stop"


def servers():
    """every server still running in this process, however it was started"""
    return [t for t in threading.enumerate() if isinstance(getattr(getattr(t, "_target", None), "__self__", None), uvicorn.Server)]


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
