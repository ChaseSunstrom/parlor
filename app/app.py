"""Parlor: YouTube, movies and TV (Seerr) and your music library (music-fndr) in one app.

Run from the music folder (music-fndr writes relative to the working directory):
    cd /music && uvicorn --app-dir /app app:app
"""

import logging
import os
import re
import resource
import socket
import threading
import time
from collections import Counter

import anyio
from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from pathlib import Path

import acl
import api
import appdl
import art
import auth
import bulk
import cast
import core
import errors
import jf
import library
import live
import music  # music-fndr, whole (vendored by scripts/vendor-music.sh)
import musicpages
import musicreq
import private
import gamelookup
import bookreq
import gamereq
import games
import pwa
import tv
import tvhw
import security
import seerr
import qbit
import subsonic
import activity
import stack
import thin
import vault
import wal
import yt

log = logging.getLogger("parlor")


# --- open files: a Parlor left running keeps answering ----------------------------------------
# Linux gives a process 1024 open files unless it asks for more. On the live box a slow leak reached that after about
# two days: asyncio couldn't accept a connection ("Too many open files"), so pages never loaded until a restart. Parlor
# takes the hard limit, and says what it holds once the count is high and still growing, so a leak names itself.

def raise_file_limit() -> int:
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    if hard == resource.RLIM_INFINITY:
        hard = 1 << 20
    if soft == resource.RLIM_INFINITY or soft < hard:
        resource.setrlimit(resource.RLIMIT_NOFILE, (hard, resource.getrlimit(resource.RLIMIT_NOFILE)[1]))
    return resource.getrlimit(resource.RLIMIT_NOFILE)[0]


def _ip(h: str) -> str:
    """an address as /proc/net/tcp writes it (hex, each 4 bytes backwards)"""
    b = bytes.fromhex(h)
    b = b"".join(b[i:i + 4][::-1] for i in range(0, len(b), 4))
    ip = socket.inet_ntop(socket.AF_INET if len(b) == 4 else socket.AF_INET6, b)
    return ip.removeprefix("::ffff:")


TCP_STATES = {"01": "open", "06": "closing", "08": "closed by the other end", "0A": "listening"}  # the rest: "other"


def open_files() -> Counter:
    """what this process holds open: a file by its path, a socket by the address at its other end and its state, pipes
    and the like by kind. /proc/net/tcp lists the whole network's sockets: only this process's are decoded"""
    held, sockets = Counter(), Counter()
    for fd in os.listdir("/proc/self/fd"):
        try:
            what = os.readlink(f"/proc/self/fd/{fd}")
        except OSError:
            continue
        m = re.fullmatch(r"socket:\[(\d+)\]", what)
        if m:
            sockets[m[1]] += 1
        elif what.endswith(" (deleted)"):  # each has its own name: one kind per folder
            held[f"deleted files in {os.path.dirname(what)}"] += 1
        else:
            held[re.sub(r"\[\d+\]", "", what)] += 1
    for name in ("tcp", "tcp6"):
        try:
            with open(f"/proc/net/{name}") as table:
                next(table)
                for line in table:
                    f = line.split()
                    if f[9] in sockets:
                        held[f"socket to {_ip(f[2].split(':')[0])} ({TCP_STATES.get(f[3], 'other')})"] += sockets.pop(f[9])
        except (OSError, ValueError, IndexError, StopIteration):
            continue
    if sockets:
        held["socket, not TCP"] += sum(sockets.values())
    return held


def files_check(warn=512):
    """over `warn` open files and more than when it last said: what they are, most first"""
    held = open_files()
    total = sum(held.values())
    if total <= warn:
        files_check.last = 0  # back down: the next climb is said again
    elif total > files_check.last:
        files_check.last = total
        log.warning("Parlor holds %d open files (it may hold %d); most: %s", total, resource.getrlimit(resource.RLIMIT_NOFILE)[0],
                    ", ".join(f"{n} {what}" for what, n in held.most_common(8)))


files_check.last = 0


def watch_files():
    while True:
        time.sleep(600)
        try:
            files_check()
        except Exception:  # a look, never a reason to stop
            log.exception("couldn't count the open files")


def _close_idle_only():
    """uvicorn's keep-alive timer (5 seconds) is meant for a connection nobody is using. A request that arrived while
    the one before was finishing starts with that timer still running, and when it went off the answer was cut in the
    middle: an event stream to a TV (deaf until it reconnects), a film. Now it closes a connection only between
    answers. tests/test_keepalive.py fails without this; drop it when uvicorn does the same."""
    from uvicorn.protocols.http.h11_impl import H11Protocol
    timed_out = H11Protocol.timeout_keep_alive_handler
    if getattr(timed_out, "idle_only", False):
        return

    def handler(self):
        if self.cycle is None or self.cycle.response_complete:
            timed_out(self)
    handler.idle_only = True
    H11Protocol.timeout_keep_alive_handler = handler


_close_idle_only()
app = FastAPI(title="Parlor", description=api.__doc__, docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json",
              swagger_ui_oauth2_redirect_url=None)  # the docs need a sign-in like the rest of /api
# /api/auth/logout too: it only drops the cookie it is sent, and an expired one must still take its device token with it
PUBLIC = {"/api/health", "/api/auth/state", "/api/auth/login", "/api/auth/logout", "/api/auth/setup", "/api/auth/signup", "/api/auth/device/signin",
          "/api/tv/code", "/api/tv/claim", "/api/tv/me"} | security.PUBLIC  # a TV pairs before it has a session
# what a TV's session never does, whoever it acts as: it sits in the living room, and its owner or the person picked on it
# manages their account from their own phone (passwords, PINs, keys, other devices, pairing more screens)
TV_NEVER = ("/api/me/sessions", "/api/me/api-keys", "/api/me/app-passwords", "/api/me/password", "/api/me/pin", "/api/me/youtube-cookies",
            "/api/auth/logout-everywhere", "/api/tv/pair", "/api/tv/link")


@app.middleware("http")
async def guard(request: Request, call_next):
    """Every API call needs a session, and every change needs a header other
    websites can't send without a CORS preflight (which is never granted)."""
    path = request.url.path
    if path.startswith(("/api/", "/music/api/", "/rest/", "/qbit/", "/games/", "/cast/")) and not security.is_open(path):
        return errors.answer(423, "Parlor is locked: enter the passphrase")
    if wal.stopped and path.startswith(("/api/", "/music/", "/rest/", "/qbit/", "/games/", "/cast/", "/hooks/", "/lookup/")) and path != "/api/health":
        return errors.answer(503, wal.stopped, "database_stopped", "")
    if path.startswith(("/api/", "/music/api/")) and (key := request.headers.get("x-api-key") or _bearer(request)):
        # another program, with an API key: no cookies are involved, so no cross-site header is needed either
        user, refused = await anyio.to_thread.run_sync(api.user_for_key, key, request.method, path)
        if refused:
            return errors.answer(*refused, "bad_key" if refused[0] == 401 else "key_not_allowed", "")
        lacking = await anyio.to_thread.run_sync(acl.allowed, user, path, request.method)
        if lacking:
            return errors.answer(403, f"{lacking} isn't open to your account; ask an admin", "section_closed")
        request.state.user = user
        return await call_next(request)
    if path.startswith(("/music/docs", "/music/redoc", "/music/openapi.json")):  # music-fndr's own docs: signed-in people only
        if not await anyio.to_thread.run_sync(core.session_user, core.session_cookie(request)):
            return errors.answer(401, "Sign in first")
    if path.startswith(("/api/", "/music/api/")):
        if request.method not in ("GET", "HEAD") and request.headers.get("x-requested-with") not in core.HEADERS:
            return errors.answer(403, f"Missing X-Requested-With: {core.HEADER}", "missing_header", "")
        if path not in PUBLIC:
            user = await anyio.to_thread.run_sync(core.session_user, core.session_cookie(request))
            if not user:
                return errors.answer(401, "Sign in first")
            if user["tv"] and path.startswith(TV_NEVER):
                return errors.answer(403, "Not from a TV: do this from your own phone or computer", "not_from_a_tv", "")
            lacking = await anyio.to_thread.run_sync(acl.allowed, user, path, request.method)
            if lacking:
                return errors.answer(403, f"{lacking} isn't open to your account; ask an admin", "section_closed")
            renew = user.pop("renew", False)
            request.state.user = user
            response = await call_next(request)
            # the browser keeps the cookie 30 days from when it was given: given again while the device is in use, or it is signed
            # out mid-use on day 31. Not on a picture (kept for weeks) nor on an answer that signs this device out
            if renew and response.status_code < 400 and "set-cookie" not in response.headers and "max-age" not in response.headers.get("cache-control", ""):
                token = core.session_cookie(request)
                if await anyio.to_thread.run_sync(core.renew, token):
                    core.set_cookie(response, request, token)
            return response
    return await call_next(request)


def _bearer(request: Request) -> str:
    """A Parlor key in Authorization: Bearer; any other bearer token (a proxy's, an SSO's) is left alone."""
    auth = request.headers.get("authorization") or ""
    token = auth[7:].strip() if auth[:7].lower() == "bearer " else ""
    return token if token.startswith("pk_") else ""


@app.exception_handler(Exception)
def failed(_: Request, exc: Exception):
    if isinstance(exc, wal.Stopped):
        return errors.answer(503, str(exc), "database_stopped", "")
    log.exception("request failed")
    return errors.answer(500, "Something went wrong on the server; its log has the details.")


@music.app.middleware("http")
async def spotify_failed(request: Request, call_next):
    """The music routes' last word when Spotify answers with something they can't read, or not at all. Caught here: that app's
    own handler answers and then raises again, and inside Parlor that cut the answer off before its words (an empty 502)."""
    try:
        return await call_next(request)
    except Exception as e:
        exc = e
        log.exception("a music request failed")
    if "429" in str(getattr(exc, "error", None) or ""):
        return errors.answer(502, "Spotify is rate-limiting this server; it usually clears up within an hour", "spotify_busy", errors.LATER)
    return errors.answer(502, "Spotify didn't answer as expected", "spotify_down")


errors.install(app)
errors.install(music.app)
app.add_middleware(thin.Thin)  # outermost: what travels, and how long it took


@app.get("/api/health")
def health():
    """Healthy means a plain query works (Docker's health check asks this). While Parlor waits for its passphrase there is nothing to ask."""
    if not vault.locked() and not core.readable():
        return errors.answer(503, wal.stopped or "Parlor can't read its database.", "database_down", "An admin finds the reason in Parlor's log.")
    return {"ok": True}


app.include_router(auth.router)
app.include_router(appdl.router)  # /api/app/android: Parlor's Android app, for download and the app's update check
app.include_router(security.router)
app.include_router(acl.router)
app.include_router(art.router)  # /api/art: thumbnails and posters kept on disk, from a short list of hosts
app.include_router(api.router)
app.include_router(private.router)
app.include_router(yt.router)
app.include_router(bulk.router)  # /api/seerr/sets: whole collections, studios, networks and keywords (before seerr's own routes)
app.include_router(seerr.router)
app.include_router(stack.router)
app.include_router(activity.router)
app.include_router(musicreq.router)
app.include_router(bookreq.router)  # /api/books/requests: browse and ask for books
app.include_router(gamereq.router)
app.include_router(musicreq.hooks)  # Lidarr's webhook: /hooks/lidarr/<secret>
app.include_router(jf.router)
app.include_router(subsonic.router)  # /rest/*: Subsonic clients, with their own login
app.include_router(qbit.router)
app.include_router(qbit.page)  # /qbit/: qBittorrent's own page, for admins
app.include_router(live.router)  # /api/live: YouTube lives and Twitch, in Parlor's player
app.include_router(games.router)  # /api/games: Steam, retro games, streaming from a PC
app.include_router(gamelookup.router)  # /lookup/games: Questarr's game lookups, answered from Steam's store (its own key, no session)
app.include_router(games.page)  # /games/stream/: the bridge to a gaming PC, behind the sign-in
app.include_router(pwa.router)  # /sw.js: the app kept on devices, for offline
app.include_router(cast.router)  # /api/tv/hw/{id}/play: a film in a TV set's own player
app.include_router(cast.links)  # /cast/<name>: the link that TV fetches the film by, with no sign-in
app.include_router(tvhw.router)  # /api/tv/sets, /api/tv/hw: the TV set's own power, input and volume (before tv's /api/tv/{id})
app.include_router(tv.router)  # /api/tv: pairing TVs, casting and the remote
app.include_router(tv.page)  # /tv: Parlor on a TV
app.include_router(musicpages.router)  # the music folder's pages, before music's own
app.mount("/music", music.app)  # its API answers at /music/api/...


@app.on_event("startup")
async def startup():
    # each stream to a player holds a worker thread for as long as it plays
    anyio.to_thread.current_default_thread_limiter().total_tokens = 200
    log.info("Parlor may hold %d open files", raise_file_limit())
    threading.Thread(target=watch_files, daemon=True, name="open-files").start()
    await anyio.to_thread.run_sync(start)


def start():
    if vault.locked():  # the key is sealed by the owner's passphrase: everything waits for it
        log.warning("Parlor is locked: open it in a browser and enter the passphrase")
        security.on_unlock = lambda: threading.Thread(target=start, daemon=True, name="start").start()
        return
    try:
        core.db()  # creates the tables (and encrypts an old plain database once)
    except wal.Stopped:  # every page says why; ending here would only start it again and again
        return
    auth.purge()  # sessions nobody came back to
    vault.lock_down(core.DATA)
    private.sweep()  # what a crash mid-change left behind
    core.start_watch()  # the database's WAL is where it belongs, looked at every few seconds
    core.start_backups()  # a copy of the database each night, the last 7 kept
    music.others_busy = yt.busy  # music's yt-dlp update waits for video downloads too
    yt.heal_soon = music.heal_soon  # one yt-dlp healer for both
    yt.restarting = lambda: music.healing.is_set() or music.restart_wanted.is_set()
    music.start_worker()  # a mounted app's own startup hook doesn't run
    musicpages.start()  # reads the songs' tags before anyone opens the page
    yt.start()
    library.start()  # keeps the music index (for /rest) current
    bulk.start()  # carries on with whole-set requests a restart interrupted
    bookreq.start()  # follows book requests: Prowlarr, qBittorrent, the Books library
    gamereq.start()  # follows game requests through Questarr
    musicreq.start()  # follows music requests through Lidarr, YouTube as the fallback
    cast.start()  # follows a film on a TV set with no phone looking: its place is kept
    if stack.on():
        stack.read_keys_from_disk()
        stack.start(retries=10)  # what needs no password; the apps may still be starting
        stack.rechecker()  # the weekly search for better copies


class Page(StaticFiles):
    """the page's own files. A browser may keep them, but asks each time whether they changed (an unchanged file costs
    one small 304): with no rule it guesses, keeps a file for a tenth of its age, and an update doesn't show for hours"""

    def file_response(self, *args, **kw):
        r = super().file_response(*args, **kw)
        r.headers.setdefault("Cache-Control", "no-cache")
        return r


app.mount("/", Page(directory=Path(__file__).parent / "static", html=True), name="ui")
