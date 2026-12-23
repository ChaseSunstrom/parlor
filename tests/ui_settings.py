"""Settings, in a real browser on look.py's made-up household. A phone: a list of sections on one or two screens, each a page with Back, none
wider than the phone; a person opens on a page of their own with fields a thumb can use, and what may be done with an account asks first; a
section whose part of the server fails says so and tries again; addresses are the server's, not the app's; devices have names. A computer: all of
it on one page with the bar. A TV: a line is one stop, OK changes it, and nothing asks for a keyboard.
   cd app && ../.venv/bin/python ../tests/ui_settings.py [OUT_DIR]"""
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.argv.append(tempfile.mkdtemp(prefix="ui-settings-"))  # look.py writes where its first argument says
OUT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(HERE))
import look  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

checks, errors = {}, []
base, shell, stop = look.start()
SECTIONS = {"playing": "#pQuality", "account": "#deviceList li", "apps": "#apiKeyForm", "device": "#devicePanel p", "people": ".prow", "links": "#seerrForm", "media": "#keepForm", "tvs": "#hwPanel", "server": "#security .panel"}
WIDE = "document.documentElement.scrollWidth > innerWidth + 1"
AGENTS = [  # what a browser calls itself, and what a person does
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36", "Chrome on Android, Pixel 8"],
    ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36", "Chrome on Android"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36", "Parlor's app on Android, Pixel 8"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "Safari on iPhone"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0", "Firefox on Windows"], ["curl/8.5.0", "curl"], ["", "Unknown device"]]


def check(name, does):
    """one thing a person does: what goes wrong in it is its own, the rest still runs"""
    try:
        checks[name] = bool(does())
    except Exception as err:
        checks[name] = False
        print("   ", name, "→", str(err).splitlines()[0][:160])


def go(page, address, wait="main h1"):
    page.goto("about:blank")  # an address it is on already would not be opened again
    page.goto(base + address)
    page.wait_for_selector(wait, timeout=15000, state="attached")
    page.wait_for_timeout(400)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(shell) if shell else None)
    p = look.screen(browser, "phone", errors, viewport={"width": 360, "height": 740}, is_mobile=True, has_touch=True)
    look.sign_in(p, base)

    def short():
        go(p, "/#/settings")
        p.wait_for_timeout(1500)
        tall = p.evaluate("document.documentElement.scrollHeight")
        print("   Settings on a 360 × 740 phone:", tall, "px,", round(tall / 740, 1), "screens; wider than the phone:", p.evaluate(WIDE))
        return tall < 2 * 740 and p.locator("main a[href^='#/settings/']").count() == 9
    check("Phone: Settings is one list of nine sections, under two screens", short)

    def sections():
        ok = True
        for key, wait in SECTIONS.items():
            go(p, "/#/settings")
            p.click(f"main a[href='#/settings/{key}']", timeout=3000)
            p.wait_for_selector(wait, timeout=15000)
            p.wait_for_timeout(300)
            wide = p.evaluate(WIDE)
            p.click("#back")
            p.wait_for_function("location.hash === '#/settings'", timeout=3000)
            if wide:
                print("    wider than the phone:", key)
            ok = ok and not wide
        return ok
    check("Phone: each section opens, fits, and Back returns to the list", sections)

    def person():
        go(p, "/#/settings/people", ".prow")
        said = "Can't request" in p.inner_text("[data-user='2']") and "Can't request" not in p.inner_text("[data-user='1']")  # an admin asks as the key's owner
        go(p, "/#/settings/people/2", "[data-seerr]")
        box = "[data-user='2'] [data-seerr]"
        w = p.evaluate("(s) => document.querySelector(s).getBoundingClientRect().width", box)
        print("   a person's Seerr choice is", round(w), "px wide")
        p.select_option(box, "7")
        p.wait_for_selector("#toast.show:has-text('Saved')", timeout=5000)
        p.wait_for_timeout(500)
        return said and w > 200 and not p.evaluate(WIDE) and p.evaluate("api('/api/users').then((u) => u.find((x) => x.id === 2).seerr_id)") == 7
    check("Phone: a person's Seerr user can be read and chosen", person)

    def closed():
        go(p, "/#/settings/people/2", "[name=section]")
        p.evaluate("put('/api/users/2/access', { blocked: ['games'] })")  # closed elsewhere: it is shown, and Save doesn't open it
        go(p, "/#/settings/people/2", "[name=section]")
        shown = not p.is_checked("[name=section][value=games]", timeout=3000)
        p.uncheck("[name=section][value=watch]", timeout=3000)
        p.click("form.access .primary")
        p.wait_for_selector("#toast.show:has-text('can use')", timeout=5000)
        go(p, "/#/settings/people", ".prow")
        return shown and "no games, watch" in p.inner_text("[data-user='2']")
    check("Phone: what is closed for someone is said in the list", closed)

    def delete():
        p.evaluate("post('/api/users', { name: 'guest', password: 'a-long-enough-one', admin: false })")
        p.wait_for_timeout(300)
        go(p, "/#/settings/people", ".prow:has-text('guest')")
        p.click(".prow:has-text('guest')")
        p.click("[data-delete-user]")
        p.click("dialog[open] [data-no]")
        there = p.evaluate("api('/api/users').then((u) => u.some((x) => x.name === 'guest'))")
        p.click("[data-delete-user]")
        p.click("dialog[open] [data-yes]")
        p.wait_for_function("location.hash === '#/settings/people'", timeout=5000)
        p.wait_for_timeout(500)
        return there and p.locator(".prow:has-text('guest')").count() == 0
    check("An account is deleted only after a question", delete)

    def fails():
        p.route("**/api/users", lambda r: r.fulfill(status=503, json={"detail": "The list of accounts didn't answer"}))
        go(p, "/#/settings/people")
        p.wait_for_timeout(1500)
        said = "didn't answer" in p.inner_text("main") and p.locator("main .spin").count() == 0
        p.unroute("**/api/users")
        p.click("main button:has-text('Try again')", timeout=3000)
        p.wait_for_selector(".prow", timeout=5000)
        return said
    check("An admin's section that fails says why, and Try again brings it", fails)

    def address():
        go(p, "/#/settings/apps", "#apiKeyForm")
        p.evaluate("SERVER = 'http://10.1.2.3:8800'; route()")
        p.wait_for_timeout(700)
        return "http://10.1.2.3:8800" in p.inner_text("#appKeys") and p.evaluate("[...document.querySelectorAll('main a')].some((a) => a.getAttribute('href') === 'http://10.1.2.3:8800/api/docs')")
    check("In the app the address for music apps is the server's", address)

    def names():
        go(p, "/#/settings/account", "#deviceList li")
        wrong = p.evaluate("(list) => list.map(([a, want]) => [deviceName(a), want]).filter(([got, want]) => got !== want)", AGENTS)
        for got, want in wrong:
            print(f"    {got!r}, not {want!r}")
        return not wrong
    check("Devices have names a person knows", names)

    def field():
        p.route("**/api/me/password", lambda r: r.fulfill(status=422, json={"detail": "Check the new password", "code": "bad_input", "fields": [{"field": "new", "why": "It is one everybody uses"}]}))
        p.fill("#pwOld", "x")
        p.fill("#pwNew", "password1")
        p.click("#pwForm button")
        p.wait_for_selector(".field:has(#pwNew) .why", timeout=3000)
        return "everybody" in p.inner_text(".field:has(#pwNew)")
    check("What is wrong with a field is said at that field", field)

    d = look.screen(browser, "desk", errors, viewport={"width": 1280, "height": 900})
    d.context.add_cookies(p.context.cookies())

    def desk():
        go(d, "/#/settings/tvs", "#hwPanel")
        d.wait_for_timeout(2200)
        names = d.locator("#setSecs button").count()
        top = d.evaluate("document.querySelector('#setTvs').getBoundingClientRect().top - document.querySelector('#setSecs').getBoundingClientRect().bottom")
        print("   computer: TVs", round(top), "px under the bar; marked:", d.evaluate("document.querySelector('#setSecs [aria-current]').textContent"))
        return names == 9 and -5 < top < 200 and d.evaluate("document.querySelector('#setSecs [aria-current]').textContent") == "TVs"
    check("Computer: one page with all nine, and a section's address goes to it", desk)

    t = look.screen(browser, "tv", errors, viewport={"width": 1920, "height": 1080})
    look.pair(p, t, base)

    def tv():
        t.evaluate("location.hash = '#/settings'")
        t.wait_for_selector(".tvset", timeout=8000)
        t.wait_for_timeout(400)
        was = t.evaluate("[pref('quality'), pref('autoplay')]")
        t.locator(".tvset").first.focus()
        t.keyboard.press("Enter")
        for _ in range(2):
            t.keyboard.press("ArrowDown")
            t.wait_for_timeout(120)
        t.keyboard.press("Enter")
        t.wait_for_timeout(200)
        now = t.evaluate("[pref('quality'), pref('autoplay')]")
        return now[0] != was[0] and now[1] != was[1] and t.locator("main input, main textarea, main select").count() == 0 and "Off" in t.evaluate("document.activeElement.textContent")
    check("TV: OK steps the quality and turns a switch, and nothing wants a keyboard", tv)
    browser.close()

for k, ok in checks.items():
    print("  ✓" if ok else "  ✗", k)
print("page errors:", errors or "none")
bad = [k for k, ok in checks.items() if not ok] + errors
print("RESULT:", f"FAIL: {bad}" if bad else "ok", f" {len(checks)} checks; {OUT}")
stop()
look.finish(1 if bad else 0)
