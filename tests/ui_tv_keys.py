"""A TV's keys where they used to go wrong, in a real browser on look.py's made-up household: what lies over the page keeps the
keys and gives them back, Back closes one thing at a time and leaves a film for where it was opened from, the keys an LG sends only a number for,
a keyboard for every box, a list's choices as a sheet, the film's options, the search's word after Back, the song's bar, the PIN's pad.
   cd app && nice ../.venv/bin/python ../tests/ui_tv_keys.py [OUT_DIR] [--only word]"""
import re
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ONLY = sys.argv.pop(sys.argv.index("--only") + 1) if "--only" in sys.argv else ""
sys.argv = [a for a in sys.argv if a != "--only"]
if len(sys.argv) < 2:
    sys.argv.append(tempfile.mkdtemp(prefix="ui-tv-keys-"))  # look.py writes where its first argument says
OUT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(HERE))
import look  # noqa: E402
import look_data as data  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

core = look.core
checks, errors = {}, []
base, shell, stop = look.start()
core.db().execute("UPDATE users SET pin = ? WHERE id = 2", (core.hash_password("4821"),))
R, L, D, U, OK, BACK = "ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Enter", "Escape"
STEPS = []


def step(fn):
    STEPS.append(fn)
    return fn


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(shell) if shell else None, args=["--autoplay-policy=no-user-gesture-required"])
    phone = look.screen(browser, "phone", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    look.sign_in(phone, base)
    t = look.screen(browser, "tv", errors, viewport={"width": 1920, "height": 1080})
    look.pair(phone, t, base)

    def press(*keys, wait=120):
        for k in keys:
            t.keyboard.press(k)
            t.wait_for_timeout(wait)

    def number(code, wait=250):  # a key an LG names only by its number
        t.evaluate("(c) => { for (const k of ['keydown', 'keyup']) (document.activeElement || document.body).dispatchEvent(new KeyboardEvent(k, { key: 'Unidentified', keyCode: c, bubbles: true, cancelable: true })); }", code)
        t.wait_for_timeout(wait)

    js = t.evaluate
    focus = lambda: js("(() => { const a = document.activeElement; return a && a !== document.body ? `${a.id || a.className || a.tagName}: ${((a.getAttribute('aria-label') || a.textContent) + (a.selectedOptions ? ': ' + a.selectedOptions[0]?.text : '')).trim().slice(0, 50)}` : 'NOTHING'; })()")  # noqa: E731
    inside = lambda sel: js("(s) => !!document.activeElement?.closest(s)", sel)  # noqa: E731

    def open_(hash_, sel, wait=500):
        js("(h) => { location.hash = h; }", hash_)
        t.wait_for_selector(sel, timeout=15000)
        t.wait_for_timeout(wait)

    def play(iid=data.FILM):
        open_(f"#/jf/play/{iid}", "#jfVideo")
        t.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000)
        t.wait_for_timeout(300)

    def song():
        js("(a) => api(`/api/jf/item/${a}`).then((x) => dockPlay(x.tracks.map((s) => dockItem(s, x)), 1, false))", data.ALBUM)
        t.wait_for_function("!document.querySelector('#dock').hidden", timeout=8000)
        t.wait_for_timeout(400)

    @step
    def search():
        open_("#/tvsearch", "#tvSearch [data-k]:focus")
        for k in "har":
            js("(k) => document.querySelector(`[data-k='${k}']`).focus()", k)
            press(OK)
        t.wait_for_selector("#tvFound .card", timeout=9000)
        t.wait_for_timeout(300)
        checks["search: a row for each kind, films and shows named"] = {"Films", "Shows"} <= set(js("[...document.querySelectorAll('#tvFound h2')].map((h) => h.textContent)"))
        press(*[R] * 7)
        press(D)
        t.wait_for_timeout(300)
        top = js("(() => { const k = document.querySelector('#tvq').getBoundingClientRect(); return k.top >= 0 && k.bottom < innerHeight; })()")
        was = js("document.activeElement.getAttribute('href')")
        checks["search: its keyboard and word stay on the screen, the found thing too"] = top and inside("#tvFound") and js("(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()")
        press(OK)
        t.wait_for_selector(".hero.detail", timeout=9000)
        t.wait_for_timeout(500)
        press(BACK)
        t.wait_for_selector("#tvSearch", timeout=9000)
        t.wait_for_timeout(1500)
        print("  search after Back:", js("document.querySelector('#tvq').textContent"), focus())
        checks["search: Back from a title finds the word and the title again"] = js("document.querySelector('#tvq').textContent") == "har" and js("document.activeElement.getAttribute('href')") == was
        t.route("**/api/jf/items?search=*", lambda r: r.fulfill(status=502, json={"detail": "Jellyfin didn't answer", "code": "jellyfin_down", "do": "Try again in a moment.", "retry": True}))
        open_("#/tvsearch/salt", "#tvSearch")
        t.wait_for_timeout(1200)
        said = t.inner_text("#tvFound")
        t.unroute("**/api/jf/items?search=*")
        checks["search: a library that didn't answer isn't “nothing found”"] = "Nothing" not in said and "Try again" in said

    @step
    def pad():
        open_("#/who", "#tvWho [data-who='2']")
        js("document.querySelector('#tvWho [data-who=\"2\"]').focus()")
        press(OK)
        t.wait_for_selector("#tvWhoPin:not([hidden])", timeout=8000)
        press(U, U, U, L, L, L)
        checks["the PIN's pad keeps the arrows"] = inside("#tvWhoPin")
        for c in (52, 56):
            number(c)
        checks["the PIN's pad takes a remote's number keys"] = js("document.querySelector('#tvWhoDots').textContent") == "••"
        press(BACK)
        t.wait_for_timeout(400)
        checks["Back on the PIN's pad: the people again, on the one it was for"] = js("location.hash") == "#/who" and js("document.activeElement.dataset.who") == "2" and js("document.querySelector('#tvWhoPin').hidden")
        press(BACK)
        t.wait_for_timeout(600)
        checks["Back again leaves Who's watching"] = js("location.hash") != "#/who"

    @step
    def direct():  # opened as the first page, before the TV knows itself
        for page_, sel in (("#/who", "#tvWho"), ("#/tvremote", "#tvLink")):
            t.goto("about:blank")
            t.goto(base + "/tv" + page_)
            try:
                t.wait_for_selector(sel, timeout=9000)
                ok = True
            except Exception:
                ok = False
            checks[f"{page_} opens as the first page"] = ok
        js("location.hash = '#/tvs'")
        t.wait_for_timeout(1500)
        checks["a TV's own TVs page is Add a remote, with no Unpair"] = js("!!document.querySelector('#tvLink') && !document.querySelector('[data-tv-drop]')")

    @step
    def film():
        open_("#/jf/movies", ".jgrid .card")
        press(D, D, D)
        play(data.hid(0x5203))
        press(D)
        t.wait_for_timeout(200)
        names, seen = [], set()
        for _ in range(12):
            f = focus()
            if f in seen:
                break
            seen.add(f)
            names.append(f)
            press(R)
        print("  options:", names)
        said = " ".join(names)
        checks["the film's options: every one a step to the right, each says what it is set to, none for a mouse"] = "Quality" in said and "Original" in said and "Next" in said and "mall" not in said and "ull screen" not in said and len(names) >= 2
        t.screenshot(path=str(OUT / "options.png"))
        for _ in range(8):
            press(L)
        for _ in range(8):
            if "Quality" in focus():
                break
            press(R)
        press(OK)
        t.wait_for_timeout(400)
        t.screenshot(path=str(OUT / "options-list.png"))
        checks["OK on one opens its list, the one in force lit"] = js("!!document.querySelector('dialog[open]')") and "Original" in focus()
        press(BACK)
        t.wait_for_timeout(200)
        checks["Back closes the list only"] = js("!document.querySelector('dialog[open]') && document.body.classList.contains('tvopts')") and "Quality" in focus()
        press(BACK)
        t.wait_for_timeout(200)
        checks["Back again: the film"] = js("!document.body.classList.contains('tvopts') && document.activeElement === document.querySelector('#jfBox') && location.hash.includes('/play/')")
        js("document.querySelector('#jfVideo').pause()")
        number(415)
        on = js("!document.querySelector('#jfVideo').paused")
        number(19)
        off = js("document.querySelector('#jfVideo').paused")
        checks["LG's Play (415) and Pause (19), known by number only"] = on and off
        at = lambda: js("document.querySelector('#jfVideo').currentTime")  # noqa: E731
        js("document.querySelector('#jfVideo').currentTime = 0")
        t.wait_for_timeout(300)
        a = at()
        number(417)
        b = at()
        number(412)
        c = at()
        long_ = js("document.querySelector('#jfVideo').duration")
        checks["Fast forward (417) and Rewind (412) jump"] = b > min(a + 25, long_ - 2) and c < b - 3 or print("  jumps", a, b, c, long_)
        number(53)
        checks["a number key: 5 is the film's middle"] = abs(at() - long_ / 2) < 1.5
        play(data.PLAIN)  # a phone sends another film
        number(461, 1500)
        checks["Back (461) leaves for where the first film was opened from, not for that film"] = js("location.hash").startswith("#/jf/movies") or print("  at", js("location.hash"))
        play(data.FILM)
        number(413, 1200)
        checks["Stop (413) leaves the film"] = js("location.hash").startswith("#/jf/movies")

    @step
    def queue():
        open_(f"#/jf/item/{data.ALBUM}", ".jtracks")
        song()
        low = []
        for _ in range(14):
            press(D, wait=90)
            low.append(js("(() => { const a = document.activeElement, r = a.closest('.row') || a, d = document.querySelector('#dock'); return d.contains(a) || r.getBoundingClientRect().bottom <= d.getBoundingClientRect().top - 2; })()"))
        checks["with a song playing nothing with the focus is under its bar"] = all(low) or print("  ", low)
        for _ in range(12):
            if inside("#dock"):
                break
            press(D, wait=90)
        checks["Down after the last line enters the song's bar"] = inside("#dock")
        for _ in range(8):
            if js("document.activeElement.id") == "dockList":
                break
            press(R)
        checks["its Queue button is in reach"] = js("document.activeElement.id") == "dockList"
        js("document.querySelector('#dockList').focus()")
        press(OK)
        t.wait_for_timeout(500)
        t.screenshot(path=str(OUT / "queue.png"))
        a = inside("#queuePanel")
        press(U, U, U, U, U, U, U, U, U)
        checks["the queue takes the focus and keeps it"] = a and inside("#queuePanel") or print("  ", focus())
        press(BACK)
        t.wait_for_timeout(300)
        checks["Back closes the queue; the focus is on its button again"] = js("document.querySelector('#queuePanel').hidden && document.activeElement.id === 'dockList'") or print("  ", focus())
        js("location.hash = '#/'")
        t.wait_for_selector("#tvh .tvt:focus", timeout=12000)
        press(*[D] * 12, wait=90)
        t.wait_for_timeout(400)
        checks["Home: Down after the last row enters the song's bar, Up returns to the poster"] = inside("#dock")
        press(R, R)
        kept = inside("#dock")
        press(U)
        checks["Home: Down after the last row enters the song's bar, Up returns to the poster"] &= kept and inside("#tvhStack")
        js("dockStop()")

    @step
    def lists():
        open_("#/jf/movies", ".jgrid .card")
        press(*[U] * 4)
        press(D)
        at = focus()
        sort = ":is(select[aria-label=Sort], [data-pick][aria-label^=Sort])"  # a list, or a button that says what is in force
        said = lambda: js("(s) => { const a = document.querySelector(s); return a.selectedOptions?.[0].text || a.textContent.trim(); }", sort)  # noqa: E731
        n = said()
        checks["Down from the page links: Sort and Show, not past them"] = ("Sort" in at or "Show" in at) or print("  ", at)
        js("(s) => document.querySelector(s).focus()", sort)
        press(OK)
        t.wait_for_timeout(400)
        t.screenshot(path=str(OUT / "sort.png"))
        opened = js("document.querySelectorAll('dialog[open] button').length") >= 3
        press(BACK)
        same = said() == n and "Sort" in focus() and js("location.hash").startswith("#/jf/movies")
        js("(s) => document.querySelector(s).focus()", sort)
        press(OK)
        press(D, OK)
        t.wait_for_timeout(1200)
        checks["OK on Sort shows every order; Back leaves it as it was; OK takes one, the focus stays on Sort"] = opened and same and said() != n and "Sort" in focus() or print("  ", opened, same, focus())

    @step
    def boxes():
        open_("#/settings", "#view h1")
        js("""document.querySelector('#view').insertAdjacentHTML('afterbegin', '<div class="wrap" id="probe"><button id="p0">Before</button><form id="pf"><label class="field"><span>A name</span><input id="p1"></label></form><button id="p2">After</button><input type="range" id="p3" min="0" max="100" value="50"></div>');
          document.querySelector('#probe').style.cssText = 'display:flex;gap:40px'; window.said = []; document.querySelector('#p1').addEventListener('change', (e) => said.push(e.target.value)); document.querySelector('#p1').focus()""")
        press(OK)
        t.wait_for_timeout(300)
        opened = js("!!document.querySelector('dialog[open] [data-k]')")
        if opened:
            for k in "bo":
                js("(k) => document.querySelector(`dialog [data-k='${k}']`).focus()", k)
                press(OK)
            t.screenshot(path=str(OUT / "keyboard.png"))
            press(BACK)
        t.wait_for_timeout(200)
        checks["OK on a box opens the keyboard; what was typed is there and counts as changed"] = opened and js("document.querySelector('#p1').value") == "bo" and js("said.at(-1)") == "bo" and js("document.activeElement.id") == "p1"
        js("document.querySelector('#p1').value = ''")
        press(L)
        left = js("document.activeElement.id")
        js("document.querySelector('#p1').focus()")
        press(R)
        checks["an empty box is left sideways"] = left == "p0" and js("document.activeElement.id") == "p2" or print("  ", left, focus())
        press(R, R)
        past = js("document.querySelector('#p3').value") == "50"
        js("document.querySelector('#p3').focus()")
        press(OK)
        print("  slider", js("tvSlider?.id"), focus())
        press(R)
        checks["a slider is walked onto without moving it; OK takes hold of it"] = past and js("document.querySelector('#p3').value") == "55" or print("  ", past, js("document.querySelector('#p3').value"))
        press(OK)
        phone.evaluate("(async () => { const { tvs } = await api('/api/tv'); return tvs[0].id; })()")
        js("document.querySelector('#p1').focus(); said.length = 0; tvDo({ cmd: 'type', text: 'english' })")
        t.wait_for_timeout(1700)
        checks["typed from a phone, a setting is saved too"] = js("said.at(-1)") == "english"
        js("(() => { const b = document.createElement('button'); b.id = 'gone'; b.textContent = 'x'; b.onclick = () => setTimeout(() => b.remove(), 200); document.querySelector('#probe').append(b); b.focus(); })()")
        press(OK)
        t.wait_for_timeout(1000)
        checks["what was pressed goes a moment later: the focus is on what was beside it"] = inside("#probe") or print("  ", focus())

    @step
    def late():  # the page's head is there at once, its films fail a moment later
        t.route("**/api/jf/items?*", lambda r: (time.sleep(.7), r.fulfill(status=502, json={"detail": "Jellyfin didn't answer", "code": "jellyfin_down", "do": "Try again in a moment.", "retry": True}))[1])
        open_("#/jf/shows", "[data-failed]", 700)
        t.unroute("**/api/jf/items?*")
        checks["a page that fails after its head was drawn: the focus moves to Try again"] = "Try again" in focus() or print("  ", focus())

    @step
    def row_end():
        open_("#/jf", ".jstrip .card")
        js("[...document.querySelectorAll('.shelf-head')].find((h) => h.querySelector('a, button') && h.nextElementSibling.matches('.jstrip')).nextElementSibling.querySelector('a').focus()")
        for _ in range(40):
            press(R, wait=30)
            if inside(".shelf-head"):
                break
        checks["at the end of a row of cards: its See all"] = inside(".shelf-head") or print("  ", focus())
        press(L)
        checks["and Left from it: the row's end"] = inside(".jstrip") or print("  ", focus())

    @step
    def unpaired():  # last: this TV's session ends
        js("window.codes = 0; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes('/api/tv/code')) window.codes++; return f(u, o); }")
        phone.evaluate("(async () => { const { tvs } = await api('/api/tv'); for (const x of tvs) await del(`/api/tv/${x.id}`); })()")
        t.wait_for_selector("#tvCode", timeout=40000)
        n0 = js("codes")
        t.wait_for_timeout(23000)
        print("  codes asked for:", n0, "->", js("codes"))
        checks["unpaired: the code is drawn once and stays"] = js("codes") - n0 == 0
        js("document.querySelector('#tvSignIn').focus()")
        press(OK)
        t.wait_for_selector("#gateForm", timeout=8000)
        press(OK if inside("input") else D)
        js("document.querySelector('#gName').focus()")
        if not js("!!document.querySelector('dialog[open]')"):
            press(OK)
        t.wait_for_timeout(400)
        t.screenshot(path=str(OUT / "gate-keyboard.png"))
        checks["sign in on the TV: its boxes open the keyboard"] = js("!!document.querySelector('dialog[open] [data-k]')")
        press(BACK)
        t.wait_for_timeout(300)
        press(BACK)
        t.wait_for_timeout(1200)
        print("  gate:", js("[!!ME, document.activeElement.id, document.querySelector('#gate').innerText.slice(0, 80), String(tvLayer()?.id)]"))
        checks["and Back from the form: the code again"] = js("!!document.querySelector('#tvCode')")

    for fn in STEPS:
        if ONLY and ONLY not in fn.__name__:
            continue
        t0 = time.time()
        try:
            fn()
        except Exception as err:
            checks[f"{fn.__name__} went through"] = False
            print(f"  {fn.__name__}: {re.sub(r'\s+', ' ', str(err))[:300]} | {focus()}")
        print(f"{fn.__name__} {time.time() - t0:.0f} s", flush=True)
    browser.close()

for k, ok in checks.items():
    print("  ✓" if ok else "  ✗", k)
print("page errors:", errors or "none")
bad = [k for k, ok in checks.items() if not ok] + errors
print("RESULT:", f"FAIL: {bad}" if bad else "ok", f" {len(checks)} checks; {OUT}")
stop()
look.finish(1 if bad else 0)
