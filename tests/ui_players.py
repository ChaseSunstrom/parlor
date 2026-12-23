"""The players in a real browser, with a finger, a mouse and a TV's keys. A film: Parlor's own controls (never the browser's), a double
tap skips ten seconds, its options in a sheet, the picture inside the screen on a phone on its side, turning the phone fills the screen, the
end offers what is next, an error says what to do and never the browser's words, its last place is sent as the page closes. A song: the whole
player with its line and Previous, closed by a drag down and by Back. The small film: a bar that opens by a tap and goes by a swipe. A video:
the seek map is dragged. A book: its outer thirds turn the page, the place stays when the phone is turned, a song can be paused over it. A
TV: menus inside the screen, the queue holds the arrows, no volume among a film's options, the reader's arrows only turn pages.
   cd app && nice ../.venv/bin/python ../tests/ui_players.py [OUT_DIR] [--only film,song,mini,video,book,tv,desk]   (needs Playwright, its Chromium and ffmpeg)"""
import json
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import auth
import core
import jf_standin as jfs
import test_cast as fakes
import uvicorn
import yt
from playwright.sync_api import sync_playwright

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
ONLY = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else None
if ONLY:
    ARGS = [a for a in ARGS if a != ",".join(ONLY)]
OUT = Path(ARGS[0] if ARGS else tempfile.mkdtemp(prefix="ui-players-"))
OUT.mkdir(parents=True, exist_ok=True)
PASSWORD = "Ui-players-pass-42!"  # pragma: allowlist secret (made up)
core.db()
auth.create_user("boss", PASSWORD, True)
jfs.point(core)
yt.video_info = lambda vid, user_id=None, fresh=False: {**fakes.INFO, "chapters": [{"start_time": 0, "end_time": 300, "title": "One"}, {"start_time": 300, "end_time": 600, "title": "Two"}]}
yt.related = lambda vid: [{"id": f"nextvideo0{i}", "title": f"The next one, number {i}", "channel": "A channel", "channel_id": fakes.INFO["channel_id"], "duration": 90, "type": "video"} for i in range(3)]
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    PORT = s.getsockname()[1]
server = uvicorn.Server(uvicorn.Config(env.yeerr.app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started:
    time.sleep(0.1)
BASE = f"http://127.0.0.1:{PORT}"
SHELL = next(iter(sorted(Path.home().glob(".cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))), None)
FILM = f"#/jf/play/{jfs.FILM}"
PLAYING = "(() => { const v = document.querySelector('#jfVideo'); return v && v.currentTime > 0.3 && !v.paused; })()"
errors, checks = [], {}


def screen(b, width, height, touch=True, tv=False):
    ctx = b.new_context(viewport={"width": width, "height": height}, color_scheme="dark", is_mobile=touch, has_touch=touch)
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.goto(BASE + "/")
    p.wait_for_selector("#gateForm")
    p.fill("#gName", "boss")
    p.fill("#gPw", PASSWORD)
    p.click("#gateForm .primary")
    p.wait_for_selector("#gateForm", state="detached", timeout=30000)
    if tv:
        p.goto(BASE + "/tv")  # its own keys (tv.js) are there at this address only
        p.wait_for_selector("body.tv #side", timeout=20000)
    return p


def check(name, fn):
    """one thing a person does; a step that never comes is a no, not the end of the run"""
    try:
        checks[name] = fn()
    except Exception as err:  # noqa: BLE001
        checks[name] = str(err).splitlines()[0][:160]


def play(p, address=FILM):
    p.evaluate("go('#/jf')")
    p.wait_for_selector("#view .jcard", timeout=20000)
    p.evaluate("miniOff()")
    p.evaluate("(a) => go(a)", address)
    p.wait_for_function(PLAYING, timeout=30000)
    p.evaluate("window.film = document.querySelector('#jfVideo'); film.playbackRate = 0.25")


def finger(p, points, ms=16):
    """a finger down, along these points, and up: real touch events, so scrolling and pointer events are the browser's own"""
    cdp = p.context.new_cdp_session(p)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": points[0][0], "y": points[0][1]}]})
    for x, y in points[1:]:
        p.wait_for_timeout(ms)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    cdp.detach()


def line(a, b, n=8):
    return [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n + 1)]


def film(b):
    p = screen(b, 390, 844)
    play(p)
    check("a film has Parlor's controls and never the browser's", lambda: p.evaluate("!film.controls && !!document.querySelector('.player .fctl')"))
    box = p.locator("#jfBox").bounding_box()
    check("the picture runs from edge to edge under the bar", lambda: box["x"] == 0 and box["width"] == 390 and p.evaluate("Math.abs(document.querySelector('#jfBox').getBoundingClientRect().top - document.querySelector('.bar').getBoundingClientRect().bottom) < 2"))

    def double():
        p.evaluate("film.pause(); film.currentTime = 2")
        p.wait_for_timeout(300)
        for _ in range(2):
            p.touchscreen.tap(360, box["y"] + 90)
            p.wait_for_timeout(20)
        p.wait_for_timeout(500)
        at = p.evaluate("film.currentTime")
        return True if 9 <= at <= min(12.6, p.evaluate("film.duration")) else at
    p.evaluate("Object.defineProperty(film, 'currentTime', { set(v) { (this.asked ||= []).push(v); Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime').set.call(this, v); }, get() { return Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime').get.call(this); }, configurable: true })")

    def ten():
        for _ in range(4):  # on a busy machine the second tap can come too late to be one of two
            p.evaluate("film.asked = []")
            if double() is True:
                break
        return p.evaluate("film.asked.length === 2") or p.evaluate("[film.asked, film.currentTime]")
    check("a double tap on the side skips ten seconds", ten)
    p.evaluate("film.currentTime = 1; film.play()")

    def tap_hides():
        p.wait_for_timeout(400)
        p.evaluate("document.querySelector('#jfBox').classList.remove('fon')")
        p.touchscreen.tap(195, box["y"] + 40)
        p.wait_for_timeout(350)
        on = p.evaluate("document.querySelector('#jfBox').classList.contains('fon') && !film.paused")
        p.wait_for_timeout(3200)
        return on and p.evaluate("!document.querySelector('#jfBox').classList.contains('fon')")
    check("a tap shows the controls without pausing, and they go by themselves", tap_hides)

    def options():
        p.click("[data-jf-options]")
        p.wait_for_selector("dialog.sheet[open]", timeout=4000)
        p.screenshot(path=str(OUT / "options.png"))
        p.click("dialog.sheet .sheet-list > :has-text('Subtitles')")
        p.click("dialog.sheet .sheet-list > :has-text('Off')")
        return p.evaluate("document.querySelector('#jfSubs').value === '' && !document.querySelector('dialog[open]')")
    check("sound, subtitles, quality and speed are behind one Options sheet", options)

    def one_row():
        tiles = p.evaluate("[...document.querySelectorAll('.vinfo .tiles > *')].filter((x) => x.getClientRects().length).map((x) => { const r = x.getBoundingClientRect(); return [r.top, r.bottom, r.width]; })")
        return 3 <= len(tiles) <= 5 and len({t[0] for t in tiles}) == 1 and tiles[0][1] < 740 and min(t[2] for t in tiles) >= 44 or tiles
    check("under it one row of at most five tiles, on the first screen", one_row)

    def flat():
        p.set_viewport_size({"width": 844, "height": 390})
        p.wait_for_timeout(700)
        full = p.evaluate("document.fullscreenElement?.id")
        if full:
            p.evaluate("document.exitFullscreen()")
            p.wait_for_timeout(400)
        r = p.evaluate("(() => { const r = document.querySelector('#jfBox').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight]; })()")
        return full == "jfBox" and r[1] <= r[2] + 1 or [full, r]
    check("a phone turned on its side fills the screen with the film; out of it the picture still fits", flat)
    p.screenshot(path=str(OUT / "film-on-its-side.png"))
    p.set_viewport_size({"width": 390, "height": 844})
    p.wait_for_timeout(500)

    def ends():
        play(p)
        p.evaluate("film.currentTime = film.duration - 0.2; film.playbackRate = 1; film.play()")
        p.wait_for_selector(".player .overlay .primary", timeout=10000)
        p.screenshot(path=str(OUT / "film-end.png"))
        said = p.inner_text(".player .overlay")
        controls = p.evaluate("getComputedStyle(document.querySelector('.player .fctl')).display")
        p.click(".player [data-over]")
        p.wait_for_function(f"{PLAYING} && !document.querySelector('.player .overlay')", timeout=15000)
        return "The end" in said and "Done" in said and controls == "none" or [said, controls]
    check("a film's end offers a way on, with no controls showing through, and Watch again plays it from the start", ends)

    def fails():
        play(p)
        p.evaluate("jfp.tried = true; film.pause(); jfp.p.method = 'transcode'; film.src = '/logo.svg'")
        p.wait_for_selector(".player .overlay:not(.wait)", timeout=10000)
        p.screenshot(path=str(OUT / "film-fails.png"))
        said = p.inner_text(".player .overlay")
        return "MEDIA" not in said and "Format" not in said and p.locator(".player .overlay [data-lower]").count() == 1 and p.locator(".player .overlay [data-again]").count() == 1 or said
    check("a film that fails offers a smaller picture and another try, never the browser's own words", fails)

    def leaves():
        play(p)
        p.evaluate("""window.sent = []; const f = window.fetch; window.fetch = (u, o) => { if (o?.method === 'POST') sent.push([String(u), !!o.keepalive, o.body]); return f(u, o); };
          film.pause(); film.currentTime = 7""")
        p.wait_for_timeout(700)
        p.evaluate("sent.length = 0; jfp.saved = 0; dispatchEvent(new PageTransitionEvent('pagehide'))")
        got = p.evaluate("sent")
        return any(u.endswith("/api/jf/progress") and kept and json.loads(body).get("position") == 7 for u, kept, body in got) or got
    check("closing the page sends the last place so that it arrives", leaves)

    def named():
        play(p)
        return p.evaluate("navigator.mediaSession.metadata?.title === 'Night Train'")
    check("the lock screen knows the film", named)
    p.context.close()


SONGS = "Array.from({ length: 4 }, (_, i) => ({ src: `/api/jf/stream/none${i}.mp3`, title: `Song ${i} with a name that is a good deal longer than the bar`, by: 'Someone', runtime: 200, image: null, href: '#/jf' }))"


def song(b):
    p = screen(b, 360, 740)
    p.evaluate("(async () => { const x = await api('/api/jf/item/%s'); dockPlay(x.tracks.map((s) => dockItem(s, x)), 1, false); })()" % jfs.ALBUM)
    p.wait_for_function("!dock.audio.paused && dock.audio.currentTime > 0.2", timeout=20000)

    def opens():
        p.click("#dock .dock-what")
        p.wait_for_function("document.querySelector('#queuePanel').open", timeout=4000)
        p.wait_for_timeout(500)
        p.screenshot(path=str(OUT / "song.png"))
        r = p.locator("#queueSeek").bounding_box()
        p.evaluate("dock.audio.pause()")
        finger(p, line((r["x"] + 10, r["y"] + r["height"] / 2), (r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)))
        p.wait_for_timeout(300)
        at, of = p.evaluate("[dock.audio.currentTime, dock.audio.duration]")
        was = p.evaluate("dock.at")
        p.evaluate("dock.audio.currentTime = 0")
        p.click("#queuePrev")
        p.wait_for_timeout(300)
        return abs(at / of - 0.5) < 0.08 and was == 1 and p.evaluate("dock.at") == 0 or [at, of, was]
    check("a tap on the song's bar opens all of it: its line is dragged, Previous goes back", opens)

    def down():
        finger(p, line((180, 120), (180, 420)))
        p.wait_for_timeout(400)
        dragged = p.evaluate("document.querySelector('#queuePanel').hidden && !document.querySelector('#queuePanel').open")
        at = p.evaluate("location.hash")
        p.evaluate("go('#/jf/movies')")
        p.wait_for_selector("#view .jcard", timeout=15000)
        r = p.locator("#dock").bounding_box()
        finger(p, line((120, r["y"] + 30), (120, r["y"] - 160)))
        p.wait_for_timeout(500)
        up = p.evaluate("document.querySelector('#queuePanel').open")
        p.go_back()
        p.wait_for_timeout(700)
        return dragged and up and p.evaluate("!document.querySelector('#queuePanel').open && document.querySelector('#queuePanel').hidden") or [dragged, up, at]
    check("it closes by a drag down, opens by a swipe up, and Back doesn't leave it over another page", down)

    def one_plays():
        p.evaluate("dock.audio.play()")
        p.wait_for_function("!dock.audio.paused", timeout=8000)
        play(p)
        stopped = p.evaluate("dock.audio.paused")
        p.evaluate("go('#/jf')")
        p.wait_for_selector("#mini", timeout=8000)
        p.evaluate("dockToggle()")
        p.wait_for_function("!dock.audio.paused", timeout=8000)
        p.wait_for_timeout(200)
        film_off = p.evaluate("film.paused")
        p.evaluate("film.play()")
        p.wait_for_timeout(400)
        again = p.evaluate("dock.audio.paused")
        p.click("#mini [data-mini=close]")
        p.wait_for_function("!dock.audio.paused", timeout=4000)
        return stopped and film_off and again or [stopped, film_off, again]
    check("one thing plays: what starts last pauses the other, and the song goes on after a short film", one_plays)
    p.context.close()


def mini(b):
    p = screen(b, 390, 844)
    play(p)
    p.evaluate("go('#/jf')")
    p.wait_for_selector("#mini", timeout=8000)
    p.wait_for_selector("#view .jcard", timeout=15000)
    p.wait_for_timeout(500)
    p.screenshot(path=str(OUT / "small-film.png"))
    r = p.locator("#mini").bounding_box()
    check("the small film is a bar over the tab bar, not a window over the page", lambda: r["x"] == 0 and r["width"] == 390 and r["height"] == 64 and abs(r["y"] + 64 - p.locator(".nav").bounding_box()["y"]) < 2 or r)

    def opens():
        p.touchscreen.tap(60, r["y"] + 30)
        p.wait_for_function(f"location.hash === '{FILM}' && !document.querySelector('#mini') && document.querySelector('#jfVideo') === film", timeout=6000)
        return p.evaluate("document.querySelector('#barTitle').textContent === 'Night Train' && !!document.querySelector('.fctl')")
    check("a tap on its picture opens it again, still playing", opens)

    def goes():
        p.evaluate("go('#/jf')")
        p.wait_for_selector("#mini", timeout=8000)
        p.wait_for_timeout(500)
        finger(p, line((250, r["y"] + 30), (60, r["y"] + 34)))
        p.wait_for_timeout(500)
        return p.evaluate("!document.querySelector('#mini') && jfp === null && location.hash === '#/jf'")
    check("a swipe takes it away: the film stops", goes)
    p.context.close()


def video(b):
    p = screen(b, 390, 844)
    p.evaluate(f"go('#/watch/{fakes.VID}')")
    p.wait_for_selector("#view #seekmap .sl-done", timeout=20000, state="attached")
    p.evaluate("""window.at = 0; const v = document.querySelector('#video'); Object.defineProperty(v, 'duration', { get: () => 600 }); Object.defineProperty(v, 'currentTime', { get: () => at, set: (x) => { at = x; } })""")
    p.wait_for_timeout(300)
    p.screenshot(path=str(OUT / "video.png"))
    r = p.locator("#seekmap").bounding_box()

    def drags():
        finger(p, line((40, r["y"] + 20), (195, r["y"] + 22)))
        p.wait_for_timeout(200)
        at = p.evaluate("at")
        return abs(at - 300) < 12 and r["height"] >= 44 or [at, r]
    check("a video's seek map is dragged with a finger", drags)
    check("a video that fails never shows the browser's words", lambda: "MEDIA" not in p.inner_text("#player") and "Format error" not in p.inner_text("#player"))

    def later():
        p.click(".tiles [data-yt-later]")
        p.wait_for_selector(".tiles [data-yt-later].on", timeout=5000)
        return p.inner_text(".tiles [data-yt-later]") == "Saved"
    check("Later is one tile and says when it is saved", later)

    def next_one():
        p.wait_for_selector("#aside .upcard", timeout=10000)
        p.evaluate("document.querySelector('#video').dispatchEvent(new Event('ended'))")
        p.wait_for_selector("#autoplay .primary", timeout=3000)
        p.screenshot(path=str(OUT / "video-next.png"))
        said = p.inner_text("#autoplay")
        p.click("#autoplay [data-cancel-next]")
        p.wait_for_timeout(6000)
        return "number 0" in said and p.evaluate("location.hash").endswith(fakes.VID) or said
    check("a video's end names the next one, and Stay here stays", next_one)
    p.context.close()


def book(b):
    p = screen(b, 390, 844)
    read = f"#/jf/read/{jfs.BOOK}"

    def opened():
        p.evaluate("(a) => go(a)", read)
        p.wait_for_selector("#rPage iframe", timeout=30000)
        p.wait_for_function("document.querySelector('#rAt').textContent.endsWith('%')", timeout=30000)
        p.wait_for_timeout(400)
    opened()
    here = lambda: p.evaluate("jfBook.rendition.currentLocation().start.cfi")  # noqa: E731

    def thirds():
        a = here()
        p.touchscreen.tap(310, 500)
        p.wait_for_timeout(600)
        c = here()
        p.touchscreen.tap(80, 500)
        p.wait_for_timeout(600)
        d = here()
        p.touchscreen.tap(195, 500)
        p.wait_for_timeout(500)
        return a != c and d == a and here() == a or [a, c, d]
    check("a tap in a page's outer third turns it, in the middle it doesn't", thirds)

    def turned():
        for _ in range(3):
            p.evaluate("jfBook.rendition.next()")
            p.wait_for_timeout(500)
        p.touchscreen.tap(330, 500)
        p.wait_for_timeout(500)
        a = here()
        for _ in range(2):
            p.set_viewport_size({"width": 844, "height": 390})
            p.wait_for_timeout(900)
            p.set_viewport_size({"width": 390, "height": 844})
            p.wait_for_timeout(900)
        return here() == a or [a, here()]
    check("the phone turned on its side and back, twice, leaves the same line on the page", turned)

    def menu():
        p.click("#rMenu")
        p.wait_for_selector("#bookMenu[open] #rToc", timeout=4000)
        p.screenshot(path=str(OUT / "book-menu.png"))
        p.click("#rBigger")
        size = p.inner_text("#rSize")
        p.click("#rToc button:last-child")
        p.wait_for_timeout(600)
        return size == "110%" and p.evaluate("!document.querySelector('dialog[open]')") and p.inner_text(".rtitle") != ""
    check("contents and text size are one sheet, the book's name is in the bar", menu)

    def song_over():
        p.evaluate("(async () => { const x = await api('/api/jf/item/%s'); dockPlay(x.tracks.map((s) => dockItem(s, x)), 0, false); })()" % jfs.ALBUM)
        p.wait_for_function("!dock.audio.paused", timeout=15000)
        p.wait_for_timeout(400)
        p.screenshot(path=str(OUT / "book-and-song.png"))
        p.click("#dockPlay")
        p.wait_for_timeout(300)
        return p.evaluate("dock.audio.paused && document.querySelector('#reader').getBoundingClientRect().bottom <= document.querySelector('#dock').getBoundingClientRect().top + 1")
    check("a song that plays while you read keeps its bar, and can be paused", song_over)
    p.context.close()


def tv(b):
    p = screen(b, 1920, 1080, touch=False, tv=True)

    def inside(sel):
        return p.evaluate("(s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.width > 100; }", sel)

    def menu():
        p.evaluate(f"go('#/jf/item/{jfs.ALBUM}')")
        p.wait_for_selector("[data-track-more]", timeout=15000, state="attached")
        p.evaluate("document.querySelector('[data-track-more]').click()")
        p.wait_for_selector("#queueMenu", timeout=4000)
        p.wait_for_timeout(300)
        p.screenshot(path=str(OUT / "tv-song-menu.png"))
        ok = inside("#queueMenu") and p.evaluate("document.activeElement.matches('#queueMenu [data-qm]')")
        for _ in range(6):
            p.evaluate("tvDo({ cmd: 'key', key: 'down' })")
        held = p.evaluate("!!document.activeElement.closest('#queueMenu')")
        p.evaluate("tvDo({ cmd: 'key', key: 'back' })")
        p.wait_for_timeout(200)
        return ok and held and p.evaluate(f"!document.querySelector('#queueMenu') && location.hash === '#/jf/item/{jfs.ALBUM}'") or [ok, held]
    check("on a TV the song's menu is inside the screen, holds the arrows, and Back closes only it", menu)

    def queue():
        p.evaluate("document.querySelector('[data-album-play]').click()")
        p.wait_for_function("dock.queue.length > 1", timeout=15000)
        p.evaluate("queueShow(true)")
        p.wait_for_timeout(300)
        p.screenshot(path=str(OUT / "tv-queue.png"))
        first = p.evaluate("!!document.activeElement.closest('#queuePanel')")
        for k in ("up", "up", "up", "down", "left", "left"):
            p.evaluate("(k) => tvDo({ cmd: 'key', key: k })", k)
        kept = p.evaluate("!!document.activeElement.closest('#queuePanel')")
        p.evaluate("tvDo({ cmd: 'key', key: 'back' })")
        p.wait_for_timeout(200)
        shut = p.evaluate("document.querySelector('#queuePanel').hidden && !document.querySelector('#queuePanel').open")
        seen = p.evaluate("(() => { const out = []; document.querySelector('#dockPlay').focus(); for (let i = 0; i < 4; i++) { tvMove('right'); out.push(document.activeElement.id); } return out; })()")
        return inside("#dock") and first and kept and shut and "dockClose" in seen and "dockSeek" not in seen or [first, kept, shut, seen]
    check("on a TV the queue takes the focus and keeps it, Back closes it, and the bar's last buttons can be reached", queue)

    def options():
        p.evaluate("dockStop()")
        play(p)
        p.evaluate("tvDo({ cmd: 'key', key: 'down' })")
        p.wait_for_timeout(200)
        p.screenshot(path=str(OUT / "tv-options.png"))
        got = p.evaluate("""[...document.querySelectorAll('#view .ptools :is(button, a, select, input)')].filter((x) => x.getClientRects().length).map((x) => x.id || x.getAttribute('aria-label') || x.textContent.trim())""")
        return p.evaluate("document.activeElement.matches('.ptools select')") and p.evaluate("!document.querySelector('.ptools input[type=range], .ptools [data-mini-ask]')") and len(got) >= 2 or got
    check("on a TV a film's options have names and no volume, small or full screen", options)

    def ended():
        play(p)
        p.evaluate("film.currentTime = film.duration - 0.2; film.playbackRate = 1; film.play()")
        p.wait_for_selector(".player .overlay .primary", timeout=10000)
        p.wait_for_timeout(200)
        return p.evaluate("document.activeElement.matches('.player .overlay .primary')")
    check("on a TV the end of a film has a lit button", ended)

    def reader():
        p.evaluate(f"go('#/jf/read/{jfs.BOOK}')")
        p.wait_for_selector("#rPage iframe", timeout=30000)
        p.wait_for_function("document.querySelector('#rAt').textContent.endsWith('%')", timeout=30000)
        at = lambda: p.evaluate("[jfBook.rendition.currentLocation().start.cfi, document.activeElement.id]")  # noqa: E731
        a = at()
        p.keyboard.press("ArrowRight")
        p.wait_for_timeout(700)
        c = at()
        p.keyboard.press("ArrowLeft")
        p.wait_for_timeout(700)
        return a[0] != c[0] and a[1] == c[1] and at() == a or [a, c, at()]
    check("on a TV the reader's arrows turn the page and leave the focus where it is", reader)
    p.context.close()


def desk(b):
    p = screen(b, 1440, 900, touch=False)
    play(p)
    p.mouse.move(700, 400)
    p.wait_for_timeout(300)
    p.screenshot(path=str(OUT / "film-desktop.png"))

    def mouse():
        r = p.locator("#jfBox").bounding_box()
        p.mouse.click(r["x"] + 200, r["y"] + 200)
        p.wait_for_timeout(500)
        off = p.evaluate("film.paused")
        p.keyboard.press(" ")
        p.wait_for_timeout(200)
        return off and p.evaluate("!film.paused") and r["y"] + r["height"] <= 900
    check("on a computer a click pauses, the space bar plays, and the picture is on the screen whole", mouse)

    def options():
        p.click(".fctl .frow [data-f=options]")
        p.wait_for_selector("dialog.sheet[open]", timeout=4000)
        p.wait_for_timeout(200)
        p.screenshot(path=str(OUT / "options-desktop.png"))
        r = p.locator("dialog.sheet[open]").bounding_box()
        p.keyboard.press("Escape")
        return r["x"] + r["width"] <= 1440 and r["y"] + r["height"] <= 900 and r["y"] > 0 and p.evaluate("!document.querySelector('dialog[open]')")
    check("its options stand by their button, inside the window", options)

    def moved():
        p.evaluate("go('#/jf')")
        p.wait_for_selector("#mini", timeout=8000)
        p.wait_for_timeout(500)
        p.screenshot(path=str(OUT / "small-film-desktop.png"))
        r = p.locator("#mini").bounding_box()
        p.mouse.move(r["x"] + 100, r["y"] + 80)
        p.mouse.down()
        p.mouse.move(700, 500, steps=5)
        p.mouse.move(400, 260, steps=5)
        p.mouse.up()
        p.wait_for_timeout(500)
        t = p.locator("#mini").bounding_box()
        stays = p.evaluate("location.hash === '#/jf' && !!document.querySelector('#mini')")
        p.mouse.click(t["x"] + 100, t["y"] + 80)
        p.wait_for_function(f"location.hash === '{FILM}'", timeout=5000)
        return stays and t["x"] < 400 and t["y"] < 200 or [t, stays]
    check("the small film's window is dragged to another corner, and a click opens it", moved)
    p.context.close()


try:
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=str(SHELL) if SHELL else None, args=["--autoplay-policy=no-user-gesture-required"])
        for name, part in {"film": film, "song": song, "mini": mini, "video": video, "book": book, "tv": tv, "desk": desk}.items():
            if ONLY and name not in ONLY:
                continue
            try:
                part(b)
            except Exception as err:  # noqa: BLE001  (the rest is still looked at)
                for i, c in enumerate(b.contexts):
                    c.pages[-1].screenshot(path=str(OUT / f"stopped-{name}-{i}.png"))
                    print(c.pages[-1].evaluate("[location.hash, document.querySelector('#view').innerHTML.slice(0, 600)]"))
                checks[f"{name} got to its end"] = str(err).splitlines()[0][:200]
        b.close()
finally:
    server.should_exit = True
for k, v in checks.items():
    print(f"  {'✓' if v is True else '✗'} {k}" + ("" if v in (True, False) else f"  {v}"))
print("page errors:", errors or "none")
ok = bool(checks) and all(v is True for v in checks.values()) and not errors
print("RESULT:", "ok" if ok else f"FAIL: {sum(v is not True for v in checks.values())} of {len(checks)}", f"(screens in {OUT})")
sys.stdout.flush()
sys.exit(0 if ok else 1)
