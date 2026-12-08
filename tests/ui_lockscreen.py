"""The phone's lock screen for what a TV plays, in a real browser standing in for the Android app (a fake Capacitor whose
MediaSession plugin records what the page tells it, and whose HTTP plugin is fetch): a paired TV playing a film puts its
title, its playing state and its length on the app's media session; the lock screen's pause, jumps and seek line reach
the TV; it follows the TV paused and stopped from another page with the screen off; a TV set playing in its own player
(cast.py) does the same; music the phone has loaded keeps the session; a plain browser gets none (it would need to play
sound itself). The TV is a real paired one (its stream and its state, as the TV page sends them); the TV set is faked in
the browser's network layer.
   python tests/ui_lockscreen.py [OUT_DIR]   (needs Playwright and its Chromium)"""
import json
import re
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import auth
import core
import httpx
import uvicorn
from playwright.sync_api import sync_playwright
from yeerr_test_env import H

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="ui-lockscreen-"))
OUT.mkdir(parents=True, exist_ok=True)
PASSWORD = "Ui-lock-pass-42!"  # pragma: allowlist secret (made up)
core.db()
auth.create_user("phoneuser", PASSWORD, False)

with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    PORT = s.getsockname()[1]
server = uvicorn.Server(uvicorn.Config(env.yeerr.app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started:
    time.sleep(0.1)
BASE = f"http://127.0.0.1:{PORT}"
SHELL = next(iter(sorted(Path.home().glob(".cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))), None)
errors, checks, sent, hw_sent = [], {}, [], []
FILM = {"title": "Harbour Lights", "by": "Season 1 · Low Tide", "image": "/api/jf/image/abc", "playing": True, "at": 120, "length": 5400,
        "kind": "video", "page": "#/jf/play/0123456789abcdef0123456789abcdef"}
HW = {"playing": None}

# the TV: paired to phoneuser, its stream open (it's on), and what it plays said the way the TV page says it
owner = httpx.Client(base_url=BASE, headers=H, timeout=10)
assert owner.post("/api/auth/login", json={"name": "phoneuser", "password": PASSWORD}).status_code == 200
screen = httpx.Client(base_url=BASE, headers=H, timeout=10)
got = screen.post("/api/tv/code").json()
assert owner.post("/api/tv/pair", json={"code": got["code"], "name": "Den TV"}).status_code == 200
assert screen.post("/api/tv/claim", json={"claim": got["claim"]}).json()["paired"]
TID = screen.get("/api/tv/me").json()["tv"]["id"]


def listen():
    """the TV's own stream: the commands the remote (and the lock screen) send it"""
    try:
        with screen.stream("GET", "/api/tv/events", timeout=None) as r:
            for line in r.iter_lines():
                if line.startswith("data: ") and json.loads(line[6:]).get("type") == "do":
                    sent.append(json.loads(line[6:]))
    except httpx.HTTPError:
        pass


def tv_says(state):
    assert screen.post("/api/tv/state", json={"state": state}).status_code == 200


threading.Thread(target=listen, daemon=True).start()
time.sleep(1)
tv_says(FILM)

# the Android app's Capacitor: its HTTP plugin (the page's changes go through it) and the media session plugin, recorded
APP = """window.msLog = []; window.msH = {}; window.msState = 'none';
window.Capacitor = { isNativePlatform: () => true, Plugins: {
  CapacitorHttp: { async request({ url, method, headers, data }) {
    const r = await fetch(url, { method, headers, body: data, credentials: 'include' });
    return { status: r.status, data: await r.text(), headers: Object.fromEntries(r.headers) }; } },
  MediaSession: {
    setMetadata(m) { msLog.push(['meta', m.title]); window.msMeta = m; return Promise.resolve(); },
    setPlaybackState({ playbackState }) { msLog.push(['state', playbackState]); window.msState = playbackState; return Promise.resolve(); },
    setPositionState(p) { window.msPos = p; return Promise.resolve(); },
    setActionHandler({ action }, fn) { msH[action] = typeof fn === 'function' ? fn : null; return 'id'; } } } };"""
HIDE = """(hidden) => { for (const [k, v] of [['hidden', hidden], ['visibilityState', hidden ? 'hidden' : 'visible']])
  Object.defineProperty(document, k, { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }"""


def fake_set(route):
    """the TV set that plays in its own player (cast.py)"""
    req, url = route.request, route.request.url
    if "/api/tv/hw/9/playing" in url:
        if req.method == "POST":
            hw_sent.append(json.loads(req.post_data or "{}"))
            return route.fulfill(status=200, json={"ok": True})
        return route.fulfill(status=200, json={"playing": HW["playing"]})
    return route.fulfill(status=200, json={"sets": [{"id": 9, "name": "Living room LG", "plays": True, "keys": []}]})


def app_only(route):
    """what the Android app itself answers: its server, and no device token held"""
    url = route.request.url
    if "/_parlor/server" in url:
        return route.fulfill(status=200, json={"server": BASE})
    if "do=held" in url:
        return route.fulfill(status=200, json={"held": True})
    return route.fulfill(status=404, json={})


def phone(ctx, name, app):
    if app:
        ctx.add_init_script(APP)
        ctx.route("**/_parlor/**", app_only)
    ctx.route(re.compile(r"/api/tv/hw(/|$)"), fake_set)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
    page.goto(BASE + "/")
    page.wait_for_selector("#gateForm", timeout=30000)
    page.fill("#gName", "phoneuser")
    page.fill("#gPw", PASSWORD)
    page.click("#gateForm .primary")
    page.wait_for_selector("#gateForm", state="detached", timeout=30000)
    page.goto(BASE + f"/#/tvs/{TID}")
    if not waits(page, "document.querySelector('#rTitle')?.textContent === 'Harbour Lights'", timeout=30000):
        page.screenshot(path=str(OUT / f"no-remote-{name}.png"))
        raise SystemExit(f"{name}: the remote never showed the TV's film: {page.evaluate('[location.hash, document.querySelector(\"main, #view\")?.innerText.slice(0, 300)]')} {errors}")
    return page


def waits(page, js, arg=None, timeout=8000):
    try:
        page.wait_for_function(js, arg=arg, timeout=timeout)
        return True
    except Exception as e:  # noqa: BLE001  (the check says what didn't happen)
        print("  waited for:", js, "->", str(e).splitlines()[0])
        return False


def sent_has(store, want, timeout=5):
    """a command like `want` got there (the TV's own also carry their number)"""
    end = time.time() + timeout
    while time.time() < end:
        if any(all(m.get(k) == v for k, v in want.items()) for m in store):
            return True
        time.sleep(0.1)
    return False


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(SHELL) if SHELL else None)
    app = phone(b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, color_scheme="dark"), "app", True)
    on = waits(app, "window.msState === 'playing' && window.msMeta?.title === 'Harbour Lights'")
    meta = app.evaluate("[window.msMeta, window.msPos, Object.keys(msH).filter((k) => msH[k]).sort()]")
    print("session:", meta)
    checks["the app's lock screen shows the TV's film: its title, playing, its length, its picture from Parlor"] = (
        on and meta[0]["artist"] == FILM["by"] and (meta[1] or {}).get("duration") == FILM["length"]
        and meta[0]["artwork"] and meta[0]["artwork"][0]["src"] == BASE + FILM["image"])
    checks["its buttons are play, pause, the jumps and the seek line (no next or previous)"] = meta[2] == ["pause", "play", "seekbackward", "seekforward", "seekto"]
    app.evaluate("msH.pause?.({ action: 'pause' })")
    app.evaluate("msH.seekforward?.({ action: 'seekforward' })")
    app.evaluate("msH.seekbackward?.({ action: 'seekbackward' })")
    app.evaluate("msH.seekto?.({ action: 'seekto', seekTime: 600.4 })")
    got = all(sent_has(sent, w) for w in ({"cmd": "pause"}, {"cmd": "seek", "by": 30}, {"cmd": "seek", "by": -10}, {"cmd": "seek", "to": 600}))
    print("sent to the TV:", sent)
    checks["the lock screen's pause, jumps and seek line reach the TV"] = got

    app.goto(BASE + "/#/settings")  # another page, then the screen goes off
    app.wait_for_timeout(500)
    app.evaluate(HIDE, True)
    tv_says({**FILM, "playing": False, "at": 600})
    paused = waits(app, "window.msState === 'paused'")
    tv_says({"page": "#/"})
    stopped = waits(app, "window.msState === 'none'")
    checks["on another page with the screen off it follows the TV: paused, then stopped (the notification goes)"] = paused and stopped

    app.evaluate(HIDE, False)
    app.goto(BASE + f"/#/tvs/{TID}")
    HW["playing"] = {"title": "Fog Bell", "state": "playing", "at": 30, "length": 1800}
    own = waits(app, "window.msState === 'playing' && window.msMeta?.title === 'Fog Bell'", timeout=12000)
    if own:
        app.evaluate("msH.pause?.({ action: 'pause' })")
        app.evaluate("msH.seekto?.({ action: 'seekto', seekTime: 900 })")
    print("sent to the TV set:", hw_sent)
    app.goto(BASE + "/#/settings")  # another page, the screen off: it is still asked (every 12 s then)
    app.wait_for_timeout(500)
    app.evaluate(HIDE, True)
    HW["playing"] = {**HW["playing"], "state": "paused"}
    set_paused = waits(app, "window.msState === 'paused'", timeout=20000)
    HW["playing"] = None
    gone = waits(app, "window.msState === 'none'", timeout=20000)
    app.evaluate(HIDE, False)
    checks["a TV set playing in its own player does the same: shown, paused and moved from the lock screen, followed from another page with the screen off, gone when it stops"] = (
        own and set_paused and gone and sent_has(hw_sent, {"do": "pause"}) and sent_has(hw_sent, {"do": "seek", "to": 900}))

    tv_says(FILM)
    held = waits(app, "window.msMeta?.title === 'Harbour Lights'")
    # music this phone has loaded (the dock tells the session about its song itself)
    app.evaluate("dock.playing = { title: 'A song on the phone' }; session.meta(dock.playing); msLog.length = 0")
    tv_says({**FILM, "at": 125})
    app.wait_for_timeout(2500)
    took = app.evaluate("msLog.some(([k, v]) => k === 'meta' && v === 'Harbour Lights')")
    app.evaluate("dock.playing = null")
    tv_says({**FILM, "at": 130})  # a playing TV says where it is every 2 s
    back = waits(app, "window.msState === 'playing' && window.msMeta?.title === 'Harbour Lights'")
    checks["music the phone has loaded keeps the lock screen; the TV takes it once the music is gone"] = held and not took and back
    app.screenshot(path=str(OUT / "remote-app.png"))

    web = phone(b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, color_scheme="dark"), "browser", False)
    web.wait_for_timeout(1500)
    checks["a plain browser's lock screen gets nothing (it would have to play sound itself)"] = web.evaluate("navigator.mediaSession.metadata === null && navigator.mediaSession.playbackState === 'none'")
    b.close()

for k, v in checks.items():
    print(("  ✓ " if v else "  ✗ ") + k)
print("page errors:", errors or "none")
ok = len(checks) == 7 and all(checks.values()) and not errors
print("RESULT:", "ok" if ok else "FAIL", f"(screens in {OUT})")
screen.close()
server.should_exit = True
sys.exit(0 if ok else 1)
