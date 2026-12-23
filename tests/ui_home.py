"""Home, You, search across everything, signing in and starting with no network, in a real browser on look.py's made-up
household, on a phone and on a TV: what was broken there (each check failed before its fix).
   cd app && ../.venv/bin/python ../tests/ui_home.py [OUT_DIR]"""
import json
import sys
import tempfile
import threading
from pathlib import Path

HERE = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.argv.append(tempfile.mkdtemp(prefix="ui-home-"))  # look.py writes where its first argument says
OUT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(HERE))
import look  # noqa: E402
import look_data as data  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

checks, errors = {}, []
ME = threading.get_ident()
PHONE = {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True}


def check(name, fn):
    """what fn answers; a page that hasn't what it needs is a no, with the reason"""
    try:
        got = fn()
    except Exception as err:
        got = False
        print("    ", name, "->", str(err).splitlines()[0][:150])
    checks[name] = bool(got)
    print("  ✓" if got else "  ✗", name, flush=True)


base, shell, stop = look.start()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(shell) if shell else None)

    # ---------- signing in
    p = look.screen(browser, "phone", errors, **PHONE)
    p.set_default_timeout(6000)
    p.goto(base)
    p.wait_for_selector("#gateForm")

    def reached():
        p.set_viewport_size({"width": 740, "height": 360})
        p.wait_for_timeout(200)
        p.locator("#gateForm .primary").scroll_into_view_if_needed()
        b = p.locator("#gateForm .primary").bounding_box()
        p.screenshot(path=str(OUT / "sign-in-side.png"))
        p.set_viewport_size({"width": 390, "height": 844})
        return b["y"] >= 0 and b["y"] + b["height"] <= 360
    check("on a phone lying down the Sign in button can be reached", reached)

    def stays():
        p.reload()  # the first answer is "sign in first", while the form is still on its way
        p.wait_for_selector("#gateForm")
        p.fill("#gName", "ma")
        p.wait_for_timeout(11000)
        return p.input_value("#gName") == "ma"
    check("the sign-in form stays as it is while a name is typed", stays)

    def not_ready():
        p.context.route("**/api/me", lambda r: r.fulfill(status=503, json={"detail": "Parlor is still starting.", "code": "not_ready", "retry": True}))
        p.reload()
        p.wait_for_selector("#gate .gate-card >> text=still starting")
        p.context.unroute("**/api/me")
        p.click("#gate .primary")
        p.wait_for_selector("#gateForm")
        return True
    check("a Parlor that is still starting says so, and goes on when it is ready", not_ready)

    def wrong():
        p.fill("#gName", "maya")
        p.fill("#gPw", "not the password")
        p.click("#gateForm .primary")
        p.wait_for_function("document.querySelector('#gErr').textContent.length > 3")
        p.screenshot(path=str(OUT / "wrong-password.png"))
        return p.evaluate("""(() => { const probe = document.createElement('i'); probe.style.color = 'var(--bad)'; document.body.append(probe);
          const bad = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(document.querySelector('#gErr')).color === bad; })()""")
    check("a wrong password is said in red", wrong)

    def shown():
        p.click("#gateForm [data-show]")
        return p.evaluate("[document.querySelector('#gPw').type, document.querySelector('#gPw').value]") == ["text", "not the password"]
    check("what was typed can be shown", shown)
    p.fill("#gName", "maya")
    p.fill("#gPw", look.PASSWORD)
    p.click("#gateForm .primary")
    p.wait_for_selector("#gateForm", state="detached", timeout=30000)

    # ---------- Home on a phone
    p.wait_for_selector("#hhRows a.tvt img")
    p.wait_for_timeout(900)
    check("a whole row of cards stands on Home's first screen", lambda: p.evaluate(
        "document.querySelector('#hhRows article, #hhRows a.tvt').getBoundingClientRect().bottom <= document.querySelector('.nav').getBoundingClientRect().top"))
    check("the hero says a long title whole", lambda: p.evaluate("(() => { const h = document.querySelector('#tvhHero h1'); return h.textContent.length > 50 && h.scrollHeight <= h.clientHeight + 6; })()"))
    check("no button lies on a picture", lambda: p.locator("#hhRows .tvt button, #hhRows .jart button").count() == 0)

    def undo():
        card = p.locator("#hhRows article").first
        name = card.locator(".t").inner_text()
        p.evaluate("scrollTo(0, 120)")
        card.locator("[data-card-more]").click()
        p.screenshot(path=str(OUT / "home-more.png"))
        p.click("dialog.sheet >> text=Remove from Continue watching")
        p.wait_for_selector(".toast.show button:not([hidden])")
        p.wait_for_timeout(400)
        gone = p.locator("#hhRows article .t").first.inner_text() != name and p.evaluate("scrollY") > 60
        hero = p.locator("#tvhHero h1").inner_text() != name
        p.click(".toast button")
        p.wait_for_timeout(500)
        return gone and hero and p.locator("#hhRows article .t").first.inner_text() == name
    check("a title leaves Continue watching through its ⋯, the page stays where it was, the hero moves on, and Undo brings it back", undo)

    check("and Undo gave the server its place back", lambda: p.evaluate("(id) => api('/api/jf/resume?limit=16').then((r) => r.find((x) => x.id === id)?.position)", look.F) == 1995)

    def video_undo():
        row = p.locator("#hhRows .tvh-row").first.locator("article:has(a[href^='#/watch/'])").first
        name = row.locator(".t").inner_text()
        row.scroll_into_view_if_needed()
        row.locator("[data-card-more]").click()
        p.click("dialog.sheet >> text=Remove from Continue watching")
        p.locator(f"#hhRows .tvh-row >> nth=0 >> .t:text-is({json.dumps(name)})").wait_for(state="detached")
        p.wait_for_selector(".toast.show button:not([hidden])")
        first = p.locator("#hhRows .tvh-row").first
        gone = first.locator(f".t:text-is({json.dumps(name)})").count() == 0
        with p.expect_request(lambda r: r.url.endswith("/api/me/history") and r.method == "POST") as asked:
            p.click(".toast button")
        first.locator(f".t:text-is({json.dumps(name)})").wait_for(state="attached")
        return gone and asked.value.post_data_json["position"] > 0
    check("so does a video, and Undo puts its place back", video_undo)

    # ---------- search across everything
    def library_first():
        p.evaluate("location.hash = '#/search/night'")
        p.wait_for_function("document.querySelectorAll('#view .shelf-head').length > 3")
        p.wait_for_timeout(800)
        p.screenshot(path=str(OUT / "search.png"))
        return p.evaluate("""(() => { const all = [...document.querySelectorAll('#view .shelf-head h2')].map((h) => h.textContent);
          const card = [...document.querySelectorAll('#view .card-a')].find((a) => a.textContent.includes('Night Train') && a.getAttribute('href').startsWith('#/jf/'));
          return /library/i.test(all[0]) && !!card; })()""")
    check("search on Home finds what is in the library, first", library_first)

    def one_kind():
        p.click(".chips button:has-text('Videos')")
        p.wait_for_timeout(300)
        heads = p.evaluate("[...document.querySelectorAll('#view .shelf-head h2')].filter((h) => h.offsetParent).map((h) => h.textContent)")
        p.click(".chips button:has-text('All')")
        return heads and all(h in ("Videos", "Channels") for h in heads)
    check("a pill keeps one kind", one_kind)

    def failed_said():
        p.context.route("**/api/yt/search**", lambda r: r.fulfill(status=502, json={"detail": "YouTube didn't answer"}))
        p.evaluate("location.hash = '#/search/harbour'")
        p.wait_for_function("document.querySelector('#view').textContent.includes(\"didn't answer\")")
        p.context.unroute("**/api/yt/search**")
        p.click("#view .late button")
        p.wait_for_selector("#view .vcard, #view a[href^='#/watch/']")
        return True
    check("a service that doesn't answer is named, and can be asked again", failed_said)

    def late_link():
        waiting = []
        p.context.route("**/api/yt/search**", lambda r: waiting.append(r))
        p.evaluate("location.hash = '#/search/xlink'")
        p.wait_for_timeout(500)
        p.evaluate("location.hash = '#/you'")
        p.wait_for_selector(".you-tile")
        for r in waiting:
            r.fulfill(json={"link": {"type": "channel", "id": "UC1"}, "items": []})
        p.wait_for_timeout(600)
        p.context.unroute("**/api/yt/search**")
        return bool(waiting) and p.url.endswith("#/you")
    check("a link's late answer doesn't take you off another page", late_link)

    # ---------- You
    def asks():
        p.evaluate("location.hash = '#/you'")
        p.wait_for_selector(".you-tile")
        p.context.route("**/api/auth/logout", lambda r: r.abort())
        out = []
        p.on("request", lambda r: out.append(r.url) if r.url.endswith("/logout") else None)
        p.click(".you-tile:has-text('Sign out')")
        p.wait_for_selector("dialog.sheet .danger")
        p.keyboard.press("Escape")
        p.wait_for_timeout(200)
        p.context.unroute("**/api/auth/logout")
        return not out and p.locator(".you-tile").count() > 0
    check("Sign out asks first", asks)
    check("on a phone You doesn't list the tabs' pages again", lambda: p.locator("#view a[href='#/jf/movies']:visible").count() == 0)

    # ---------- saved for offline, with nothing saved
    def nothing_saved():
        p.evaluate("location.hash = '#/offline'")
        p.wait_for_selector("#view .nothing")
        p.screenshot(path=str(OUT / "offline-nothing.png"))
        return " on this device, of" not in p.inner_text("#view") and p.locator("#view .nothing .primary").count() == 1
    check("Saved for offline with nothing saved says so, with one thing to do", nothing_saved)

    # ---------- everything behind Home fails, and nothing is kept from before
    def home_failed():
        data.MODE[ME] = "error"
        p.evaluate("Object.keys(localStorage).filter((k) => k.startsWith('parlor:last:')).forEach((k) => localStorage.removeItem(k)); location.hash = '#/'")
        p.wait_for_selector("#view [data-failed]")
        p.screenshot(path=str(OUT / "home-failed.png"))
        ok = p.locator("#view [data-failed] button").count() == 1
        data.MODE[ME] = "rich"
        p.click("#view [data-failed] button")
        p.wait_for_selector("#hhRows a.tvt img")
        return ok
    check("Home with nothing answering says it couldn't load, and Try again brings it", home_failed)
    data.MODE[ME] = "rich"

    # ---------- the start: the frame is never drawn empty while the first answer is on its way
    def start():
        waiting = []
        p.context.route("**/api/me", lambda r: waiting.append(r))
        p.goto(base + "/?again#/")
        p.wait_for_timeout(700)
        p.screenshot(path=str(OUT / "start.png"))
        seen = p.evaluate("[document.querySelectorAll('.nav a').length, !!document.querySelector('#gate .gate')]")
        p.context.unroute("**/api/me")
        for r in waiting:
            r.continue_()
        p.wait_for_selector("#hhRows a.tvt img")
        return seen[0] == 6 or seen[1]
    check("the start shows the tabs, or Parlor's own mark, never an empty frame", start)

    # ---------- a TV
    look.jfs.STATE[look.F] = {"PlaybackPositionTicks": 1995 * look.jfs.T}  # partway through the film with the long name, whatever came before
    t = look.screen(browser, "tv", errors, viewport={"width": 1920, "height": 1080})
    t.set_default_timeout(8000)
    look.pair(p, t, base)
    t.wait_for_selector("#tvh .tvt:focus", timeout=30000)
    t.wait_for_timeout(900)

    def press(*keys, wait=140):
        for k in keys:
            t.keyboard.press(k)
            t.wait_for_timeout(wait)

    check("a TV's hero says a long title whole", lambda: t.evaluate("(() => { const h = document.querySelector('#tvhHero h1'); return h.textContent.length > 50 && h.scrollHeight <= h.clientHeight + 8; })()"))
    check("the next row's pictures show under the first", lambda: t.evaluate("document.querySelectorAll('.tvh-row')[1].querySelector('.tvt-art').getBoundingClientRect().top < innerHeight - 30"))

    def fits():
        press("ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight")
        t.wait_for_timeout(500)
        got = t.evaluate("""(() => { const track = document.activeElement.parentElement, all = [...track.children], first = all[0].getBoundingClientRect(), last = all[all.length - 1].getBoundingClientRect();
          return { wide: last.right - first.left, screen: innerWidth, moved: getComputedStyle(track).transform }; })()""")
        print("     ", got)
        return got["wide"] < got["screen"] * .8 and got["moved"] in ("none", "matrix(1, 0, 0, 1, 0, 0)")
    check("a row that fits stays where it is", fits)
    check("the hero's kind is in its row's colour", lambda: t.evaluate("getComputedStyle(document.querySelector('.tvh-kind')).color === getComputedStyle(document.querySelector('.tvh-go b')).backgroundColor"))

    def held():
        press("Escape")
        t.wait_for_function("document.activeElement.matches('#tvh .tvh-row:first-child .tvt')")
        was = t.evaluate("document.activeElement.getAttribute('aria-label')")
        t.keyboard.down("Enter")
        t.wait_for_timeout(750)
        t.keyboard.up("Enter")
        t.wait_for_selector("dialog.sheet[open]", timeout=2500)
        t.screenshot(path=str(OUT / "tv-held.png"))
        inside = t.evaluate("!!document.activeElement.closest('dialog') && location.hash.length < 3")
        t.locator("dialog.sheet button", has_text="Remove from Continue watching").focus()
        press("Enter")
        t.wait_for_function("(was) => document.activeElement.matches('#tvh .tvt') && document.activeElement.getAttribute('aria-label') !== was", arg=was)
        return inside
    check("OK held on Continue watching opens what a phone has behind ⋯, and the focus is on the next title after a removal", held)

    def song():
        look.song(t)
        t.wait_for_selector("#dock:not([hidden])")
        press(*["ArrowDown"] * 14, wait=60)
        there = t.evaluate("!!document.activeElement.closest('#dock')")
        t.screenshot(path=str(OUT / "tv-song.png"))
        press("ArrowUp")
        back = t.evaluate("document.activeElement.matches('#tvh .tvt')")
        t.evaluate("dockStop()")
        print("     ", there, back)
        return there and back
    check("with a song playing, Down past the last row reaches its bar, Up goes back to the row", song)

    def search_focus():
        t.evaluate("location.hash = '#/tvsearch/night'")
        t.wait_for_selector("#tvSearchAll:not([hidden])")
        t.wait_for_timeout(700)
        t.focus("#tvSearchAll")
        press("Enter")
        t.wait_for_selector("#view .card-a")
        t.wait_for_timeout(1500)
        t.screenshot(path=str(OUT / "tv-search-all.png"))
        return t.evaluate("document.activeElement.matches('#view .card-a')")
    check("a TV's search of everything starts on the first thing found", search_focus)

    def tv_nothing():
        data.MODE[ME] = "error"
        t.evaluate("Object.keys(localStorage).filter((k) => k.startsWith('parlor:last:')).forEach((k) => localStorage.removeItem(k)); location.hash = '#/'")
        t.wait_for_function("document.activeElement.matches('#tvh button')")
        t.screenshot(path=str(OUT / "tv-home-failed.png"))
        data.MODE[ME] = "rich"
        press("Enter")
        t.wait_for_selector("#tvh .tvt:focus")
        return True
    check("a TV's Home that couldn't load says so, the focus on Try again", tv_nothing)
    data.MODE[ME] = "rich"

    def tv_offline():
        t.context.route("**/api/me", lambda r: r.abort())
        t.goto(base + "/tv?again")
        t.wait_for_selector("#tvh .tvt:focus", timeout=15000)
        t.wait_for_timeout(700)
        t.screenshot(path=str(OUT / "tv-start-offline.png"))
        ok = "offline" not in t.url and t.evaluate("tvSlidePics().length") > 3
        t.context.unroute("**/api/me")
        return ok
    check("a TV started with no network shows Home as it last was, with pictures for when it idles", tv_offline)
    browser.close()

print("page errors:", errors or "none")
bad = [k for k, ok in checks.items() if not ok] + errors
print("RESULT:", f"FAIL: {len(bad)} of {len(checks)}" if bad else "ok", f" {len(checks)} checks; {OUT}")
stop()
look.finish(1 if bad else 0)
