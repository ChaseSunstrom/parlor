"""The page's half of the Android app (js/android.js) in a real browser, with the app itself played by a few lines: what the
app is told (is there something for Back, which film plays, what the lock screen shows), and what it asks of the page
(Back, a shared link, going small, quiet). The app's own half is checked on an emulator (tests/live_android.py).
   python tests/ui_android.py [OUT_DIR]   (needs Playwright, its Chromium and ffmpeg)"""
import json
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

TEMP = Path(__file__).resolve().parent.parent / ".tmp"  # git-ignored, and on the disk: /tmp may be memory
TEMP.mkdir(exist_ok=True)
tempfile.tempdir = str(TEMP)
import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import auth
import core
import jf_standin as jfs
import uvicorn
from PIL import Image
from playwright.sync_api import sync_playwright

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="ui-android-"))
OUT.mkdir(parents=True, exist_ok=True)
PASSWORD = "Ui-android-pass-42!"  # pragma: allowlist secret (made up)
core.db()
auth.create_user("boss", PASSWORD, True)
jfs.point(core)
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    PORT = s.getsockname()[1]
server = uvicorn.Server(uvicorn.Config(env.yeerr.app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started:
    time.sleep(0.1)
BASE = f"http://127.0.0.1:{PORT}"
CHROME = next(iter(sorted(Path.home().glob(".cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))), None)
# the app, as the page sees it: its plugins write down what they're told; its native HTTP is the browser's own
APP = """
window.said = []; window.acts = {};
const plugin = (name, methods) => Object.fromEntries(methods.map((m) => [m, (o, fn) => { said.push([`${name}.${m}`, o ?? null]);
  if (m === 'setActionHandler') { if (fn) acts[o.action] = fn; else delete acts[o.action]; }
  return Promise.resolve({}); }]));
window.Capacitor = { isNativePlatform: () => true, Plugins: {
  Shell: plugin('Shell', ['drawn', 'back', 'film', 'saving', 'keep', 'share']),
  MediaSession: plugin('MediaSession', ['setMetadata', 'setPlaybackState', 'setPositionState', 'setActionHandler']),
  CapacitorHttp: { request: async ({ url, method, headers, data }) => { const r = await fetch(url, { method, headers, body: data });
    return { status: r.status, headers: Object.fromEntries(r.headers), data: await r.text() }; } } } };
window.last = (name) => said.filter(([n]) => n === name).at(-1)?.[1];
"""
state = {"server": BASE, "start": {}}
errors, checks = [], {}


def native(route):
    """/_parlor/…: what ParlorClient.java answers"""
    path = route.request.url.split("/_parlor/")[1]
    body = {}
    if path.startswith("server?set="):
        from urllib.parse import unquote
        state["server"] = unquote(path[11:])
    if path.startswith("server"):
        body = {"server": state["server"]}
    elif path.startswith("start"):
        body, state["start"] = state["start"], {}
    elif path.startswith("find"):
        body = {"found": [BASE]}
    elif path.startswith("device"):
        body = {"held": True}
    elif path.startswith("app"):
        body = {"code": 9999999999, "version": "test"}
    route.fulfill(status=200, content_type="application/json", body=json.dumps(body))


def page_html(route):
    """index.html as scripts/build-android.sh puts it into the app"""
    html = (Path(env.HERE).parent / "app" / "static" / "index.html").read_text()
    tag = '<script src="js/home.js"></script>'
    assert tag in html
    route.fulfill(status=200, content_type="text/html", body=html.replace(tag, '<script src="js/android.js"></script>\n' + tag))


def opened(b, start=None, width=390, height=844):
    ctx = b.new_context(viewport={"width": width, "height": height}, color_scheme="dark", is_mobile=True, has_touch=True, service_workers="block")
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("dialog", lambda d: d.accept())
    p.add_init_script(APP)
    p.route("**/_parlor/**", native)
    p.route(BASE + "/", page_html)
    state["start"] = start or {}
    p.goto(BASE + "/")
    return p


def sign_in(p):
    p.wait_for_selector("#gateForm")
    p.fill("#gName", "boss")
    p.fill("#gPw", PASSWORD)
    p.click("#gateForm .primary")
    p.wait_for_selector("#gateForm", state="detached", timeout=30000)
    p.wait_for_function("ME && ME.name === 'boss'")


def back(p):
    did = p.evaluate("parlorAndroid.back()")
    p.wait_for_timeout(250)
    return did


def goes(p, expr, seconds=15):
    try:
        p.wait_for_function(expr, timeout=seconds * 1000)
        return True
    except Exception:  # noqa: BLE001  (a check that fails says so; the rest still runs)
        print("  didn't come true:", expr, "|", p.evaluate("[location.hash, JSON.stringify(said.slice(-6))]"))
        return False


FILM = f"#/jf/play/{jfs.FILM}"
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(CHROME) if CHROME else None, args=["--autoplay-policy=no-user-gesture-required"])

    # the first start: no address yet; one is found on the network, and a press connects to it
    state["server"] = ""
    p = opened(b)
    p.wait_for_selector("#serverForm")
    found = goes(p, "document.querySelector('#serverFound button')")
    p.wait_for_timeout(700)
    p.screenshot(path=str(OUT / "first-start.png"))
    checks["the launch picture goes once the address screen is drawn"] = goes(p, "said.some(([n]) => n === 'Shell.drawn')")
    checks["a page that starts takes the last one's song off the lock screen"] = p.evaluate("JSON.stringify(said.slice(0, 2))") == '[["MediaSession.setPlaybackState",{"playbackState":"none"}],["Shell.saving",{"left":0}]]'
    checks["on the address screen Back leaves the app"] = p.evaluate("parlorAndroid.back()") is False and p.evaluate("last('Shell.back')?.on") is False
    if found:
        p.click("#serverFound button")
    checks["a Parlor found on the network is one press away"] = found and goes(p, "document.querySelector('#gateForm')") and state["server"] == BASE
    p.context.close()
    state["server"] = ""
    p = opened(b, {"to": "http://10.0.0.5:8800"})  # MainActivity has looked at the link's address (Address.fromLink)
    p.wait_for_selector("#serverForm")
    p.wait_for_timeout(300)
    checks["a parlor://connect link fills in the address and connects to nothing by itself"] = p.input_value("#serverUrl") == "http://10.0.0.5:8800" and state["server"] == ""
    p.context.close()
    state["server"] = BASE

    # a page of this very Parlor, shared into the app while it is closed
    p = opened(b, {"text": f"look at this {BASE}/#/jf/movies", "server": BASE})
    checks["a link of this Parlor opens its page, the app closed before too"] = goes(p, "document.querySelector('#gateForm')") and p.evaluate("location.hash") == "#/jf/movies"
    p.context.close()

    # Back: closes what's open, then goes to the page before, then leaves from Home
    p = opened(b)
    sign_in(p)
    p.wait_for_function("!document.querySelector('#view > .note .spin')")
    checks["at Home Back is Android's own (it shows the way out as the gesture starts)"] = goes(p, "last('Shell.back')?.on === false") and p.evaluate("parlorAndroid.back()") is False
    p.evaluate("go('#/jf')")
    p.wait_for_selector("#view .jcard, #view .jart", timeout=20000)
    checks["on another page Back is the page's"] = goes(p, "last('Shell.back')?.on === true")
    p.evaluate("document.querySelector('#account').click()")
    did = back(p)
    checks["Back closes a menu, and only that"] = did and p.is_hidden("#accountMenu") and p.evaluate("location.hash") == "#/jf"
    p.evaluate("document.body.insertAdjacentHTML('beforeend', '<dialog id=dlg><button>x</button></dialog>'); document.querySelector('#dlg').showModal()")
    did = back(p)
    checks["Back closes a dialog"] = did and not p.evaluate("document.querySelector('#dlg').open")
    p.evaluate("document.body.insertAdjacentHTML('beforeend', '<div id=sheet data-overlay>hello <button data-close onclick=\"this.parentNode.remove()\">x</button></div>')")
    did = back(p)
    checks["Back closes a new sheet that says data-overlay"] = did and p.locator("#sheet").count() == 0
    p.evaluate("document.addEventListener('parlor:back', (e) => { window.took = 1; e.preventDefault(); }, { once: true })")
    checks["a page can take Back for itself"] = back(p) is True and p.evaluate("window.took") == 1 and p.evaluate("location.hash") == "#/jf"
    p.evaluate("setDrawer(true)")
    p.wait_for_timeout(400)
    did = back(p)
    checks["Back closes the downloads panel"] = did and not p.evaluate("document.querySelector('#queue').classList.contains('open')")
    back(p)
    checks["then it goes to the page before"] = goes(p, "['', '#', '#/'].includes(location.hash)")

    # a film: the lock screen gets its name, picture and buttons; it goes small; closed, it stops
    p.evaluate(f"go('{FILM}')")
    p.wait_for_function("(() => { const v = document.querySelector('#jfVideo'); return v && v.currentTime > 0.3 && !v.paused; })()", timeout=30000)
    p.evaluate("document.querySelector('#jfVideo').playbackRate = 0.25")
    title = p.evaluate("last('MediaSession.setMetadata')")
    checks["a film's name and picture reach the lock screen"] = bool(title and title["title"] and title["artwork"]) and goes(p, "last('MediaSession.setPlaybackState')?.playbackState === 'playing'")
    checks["its length and place too"] = goes(p, "last('MediaSession.setPositionState')?.duration > 10")
    checks["the app knows a film plays, its shape and place"] = goes(p, "(() => { const f = last('Shell.film'); return f?.playing && f.width === 426 && f.height === 240 && f.w > 100; })()")
    p.evaluate("acts.pause({})")
    checks["the lock screen's pause pauses it"] = goes(p, "document.querySelector('#jfVideo').paused && last('MediaSession.setPlaybackState').playbackState === 'paused' && last('Shell.film').playing === false")
    p.evaluate("acts.play({})")
    p.wait_for_function("last('Shell.film').playing")
    p.evaluate("acts.seekto({ seekTime: 6 })")
    checks["its line seeks"] = p.evaluate("Math.abs(document.querySelector('#jfVideo').currentTime - 6) < 0.6")
    p.screenshot(path=str(OUT / "film.png"))
    controls = p.evaluate("document.querySelector('#jfVideo').controls")
    p.evaluate("parlorAndroid.small(true, false)")
    p.wait_for_timeout(1500)
    box = p.evaluate("(r => [r.x, r.y, r.width, r.height])(document.querySelector('#jfVideo').getBoundingClientRect())")
    p.screenshot(path=str(OUT / "small.png"))
    middle = Image.open(OUT / "small.png").convert("L").crop((0, 330, 390, 510)).resize((1, 1)).getpixel((0, 0))  # the film itself, not a black box where it should be
    checks["in the small window the film is all there is"] = middle > 60 and box == [0, 0, 390, 844] and p.evaluate("document.elementFromPoint(20, 20).id") == "jfVideo"
    p.evaluate("parlorAndroid.small(false, false)")
    back_box = p.evaluate("(v => [v.getBoundingClientRect().height < 400, v.controls, v.paused])(document.querySelector('#jfVideo'))")
    checks["and back in the page as it was, still playing"] = back_box == [True, controls, False]
    p.evaluate("fullToggle(document.querySelector('.player'), document.querySelector('#jfVideo'))")
    p.wait_for_function("document.fullscreenElement")
    did = back(p)
    checks["Back leaves full screen, and the film's page stays"] = did and goes(p, "!document.fullscreenElement") and p.evaluate("location.hash").startswith(FILM)
    p.evaluate("parlorAndroid.small(true, false); parlorAndroid.small(false, true)")
    checks["the small window closed: it stops"] = goes(p, "document.querySelector('#jfVideo').paused")
    p.evaluate("acts.play({}); miniOff(); go('#/'); 0")
    p.wait_for_timeout(500)
    p.evaluate("miniOff()")
    checks["with the film gone the lock screen is empty"] = goes(p, "last('MediaSession.setPlaybackState').playbackState === 'none' && last('Shell.film').playing === false")

    # music has its own buttons back, and saving says how far it is
    p.evaluate(f"api('/api/jf/item/{jfs.ALBUM}').then((x) => dockPlay(x.tracks.map((s) => dockItem(s, x)), 0, false))")
    checks["music after a film has its own name and buttons"] = goes(p, "last('MediaSession.setPlaybackState').playbackState === 'playing' && !!acts.nexttrack && !dock.audio.paused")
    p.evaluate("parlorAndroid.pause()")
    checks["quiet means the music too"] = p.evaluate("dock.audio.paused")
    p.evaluate("offKeep({ a: { file: 'a', who: offWho(), kind: 'video', title: 'A long film', have: 25, size: 100, done: false } })")
    saving = p.evaluate("last('Shell.saving')")
    p.evaluate("offKeep({ a: { file: 'a', who: offWho(), kind: 'video', title: 'A long film', have: 100, size: 100, done: true } })")
    checks["saving for offline tells the app how far it is, and when it's done"] = saving == {"left": 1, "title": "A long film", "percent": 25} and p.evaluate("last('Shell.saving').left") == 0
    p.evaluate("""(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['secret\\n'], { type: 'text/plain' })); a.download = 'db.key'; a.click(); URL.revokeObjectURL(a.href); })()""")
    checks["a file the page makes goes to the app to be saved"] = goes(p, "last('Shell.keep')?.name === 'db.key' && last('Shell.keep').text === 'secret\\n' && last('Shell.keep').type === 'text/plain'")

    # shared into Parlor, while it's open
    for what, to in [({"text": "Look https://youtu.be/abc123?t=5"}, "#/search/" + "https%3A%2F%2Fyoutu.be%2Fabc123%3Ft%3D5"),
                     ({"text": "https://open.spotify.com/album/xyz"}, "#/music/search/https%3A%2F%2Fopen.spotify.com%2Falbum%2Fxyz"),
                     ({"text": "the gulls harbor"}, "#/search/the%20gulls%20harbor"),
                     ({"text": "a" * 199 + "\U0001F3AC film"}, "#/search/" + "a" * 199 + "%F0%9F%8E%AC"), ({"text": "gulls \ud83c"}, "#/search/gulls"), ({"text": f"{BASE}/#/jf"}, "#/jf"), ({"link": "parlor://open#/you"}, "#/you")]:
        name = json.dumps(what).replace(str(PORT), "PORT")
        checks[f"shared {name} opens {to}"] = p.evaluate("(w) => { parlorAndroid.open(w); return location.hash; }", what) == to  # at once: a search that ends later may move on by itself
    checks["a link that names no page changes nothing"] = p.evaluate("""(() => { const at = location.hash;
      parlorAndroid.open({ link: 'parlor://open?x=1' }); parlorAndroid.open({ link: 'parlor:javascript:alert(1)' }); return location.hash === at; })()""")
    cookies = p.context.storage_state()
    p.context.close()

    # opened again where Android closed it, with nothing before it: Back is Home, not the way out
    ctx_state = cookies["cookies"]
    p = opened(b, {"hash": "#/jf"})
    p.context.add_cookies(ctx_state)
    state["start"] = {"hash": "#/jf"}
    p.goto("about:blank")
    p.goto(BASE + "/")
    p.wait_for_function("ME && ME.name === 'boss'", timeout=30000)
    here = p.evaluate("location.hash")
    did = p.evaluate("parlorAndroid.back()")
    checks["opened again it is where it was, and Back leads Home"] = here == "#/jf" and did is True and goes(p, "['', '#', '#/', '#/jf'].includes(location.hash) && location.protocol === 'http:'", 3)
    p.context.close()

    # on a TV (no touch): Back wakes a sleeping screen, closes a question, goes to the first tile, then the menu, then leaves
    ctx = b.new_context(viewport={"width": 1280, "height": 720}, color_scheme="dark", service_workers="block")
    ctx.add_cookies(ctx_state)
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.add_init_script(APP)
    p.route("**/_parlor/**", native)
    p.route(BASE + "/", page_html)
    p.goto(BASE + "/")
    p.wait_for_function("document.body.classList.contains('tv') && ME && TVH.rows.length > 0 && document.querySelector('#tvhStack').contains(document.activeElement)", timeout=30000)
    p.keyboard.press("ArrowDown")
    p.evaluate("tvIdle()")
    woke = back(p) and p.locator("#tvIdle").count() == 0
    p.evaluate("document.body.insertAdjacentHTML('beforeend', '<div id=tvAsk><button>OK</button></div>')")
    asked = back(p) and p.locator("#tvAsk").count() == 0
    steps = [back(p) for _ in range(6)]
    print("TV: woke", woke, "asked", asked, "then", steps)
    p.screenshot(path=str(OUT / "tv.png"))
    checks["on a TV Back wakes, closes and climbs, and from the menu at Home it leaves"] = woke and asked and False in steps and steps.index(False) in (1, 2) and all(steps[: steps.index(False)])
    b.close()

for k, v in checks.items():
    print(("  ✓ " if v else "  ✗ ") + k)
print("page errors:", errors or "none")
ok = len(checks) >= 30 and all(checks.values()) and not errors
print("RESULT:", "ok" if ok else "FAIL", f"({sum(checks.values())} of {len(checks)}; screens in {OUT})")
server.should_exit = True
sys.exit(0 if ok else 1)
