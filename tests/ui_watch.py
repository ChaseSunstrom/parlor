"""Watch and Live, in a real browser on look.py's made-up household: a video taken out of Watch later goes from the page and Undo brings it
back; the history can be cleared, after a question; Download all opens and stays; a file is deleted only after a question; a row that failed
says so and asks again; channels that were still being read are asked for once more; a search's link opens nothing once its page is left; a
channel's tabs are one page in the history; a Twitch channel is found, followed and let go. On a TV: an offline channel shows what it has,
and a stream's options have Back to live.
   cd app && ../.venv/bin/python ../tests/ui_watch.py [OUT_DIR]"""
import re
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.argv.append(tempfile.mkdtemp(prefix="ui-watch-"))  # look.py writes where its first argument says
OUT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(HERE))
import look  # noqa: E402
from look_data import VIDEOS  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

checks, errors, asked = {}, [], []
base, shell, stop = look.start()


def check(name, does):
    """one thing a person does: what goes wrong in it is its own, the rest still runs"""
    try:
        checks[name] = bool(does())
    except Exception as err:
        checks[name] = False
        print("   ", name, "→", str(err).splitlines()[0][:160])


def takes(page, pattern):
    """changes are noted and answered here"""
    def answer(r):
        if r.request.method == "GET":
            return r.fallback()
        asked.append((r.request.method, r.request.url.split("/api/")[1], r.request.post_data or ""))
        return r.fulfill(json={"ok": True, "keep": True})
    page.route(re.compile(pattern), answer)


def did(method, path):
    return any(a[0] == method and re.search(path, a[1]) for a in asked)


def until(page, of, n):
    """there are n of them, at the latest in five seconds (a busy machine)"""
    page.wait_for_function("([of, n]) => document.querySelectorAll(of).length === n", arg=[of, n], timeout=5000)


def go(page, address, wait):
    page.goto(base + address)
    page.wait_for_selector(wait, timeout=15000)
    page.wait_for_timeout(250)


def more(page, card, line):
    """a card's ⋯, then a line of its sheet"""
    page.locator(card).first.locator("[data-card-more]").click()
    page.click(f"dialog[open] .sheet-list :is(button, a):has-text('{line}')", timeout=3000)
    page.wait_for_timeout(450)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(shell) if shell else None)
    p = look.screen(browser, "phone", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    look.sign_in(p, base)
    takes(p, r"/api/(me/(later|history|subs|topics)|yt/(library|downloads)|live/tw/follows)")

    def later():
        go(p, "/#/yt/later", "main article")
        n, name = p.locator("main article").count(), p.locator("main article .t").first.inner_text()
        more(p, "main article", "Watch later")
        until(p, "main article", n - 1)
        gone = did("DELETE", "me/later/") and f"{n - 1} video" in p.inner_text("main")
        p.click("#toast button")
        until(p, "main article", n)
        return gone and p.locator("main article .t").first.inner_text() == name and did("POST", "me/later$") and f"{n} videos" in p.inner_text("main")
    check("Watch later: a video taken out leaves the page, and Undo puts it back where it was", later)

    def clear():
        go(p, "/#/yt/history", "main article")
        p.click("[data-clear-history]", timeout=3000)
        p.wait_for_selector("dialog[open]", timeout=3000)
        p.click("dialog[open] [data-no]")
        kept = not did("DELETE", "me/history$")
        p.click("[data-clear-history]")
        p.click("dialog[open] [data-yes]")
        p.wait_for_timeout(300)
        return kept and did("DELETE", "me/history$")
    check("History: it can be cleared, and Cancel leaves it", clear)

    def delete():
        go(p, "/#/yt/downloads", "main article")
        n = p.locator("[data-queue] article").count()
        more(p, "[data-queue] article", "Delete the file")
        first = not did("DELETE", "yt/library/") and VIDEOS[0][0] in p.inner_text("dialog[open]")
        p.click("dialog[open] [data-yes]")
        until(p, "[data-queue] article", n - 1)
        return first and did("DELETE", "yt/library/")
    check("Downloaded: a file goes only after a question that names it", delete)

    def download():
        go(p, "/#/yt/subs", "main article")
        more(p, "main article", "Download")
        p.click("dialog[open] button:has-text('720p')", timeout=3000)
        p.wait_for_timeout(300)
        return any(a[0] == "POST" and a[1] == "yt/downloads" and '"720"' in a[2] for a in asked)
    check("A card's ⋯, Download, 720p", download)

    def row():
        p.route("**/api/yt/recommended", lambda r: r.fulfill(status=502, json={"detail": "YouTube didn't answer"}), times=1)
        go(p, "/#/yt/home", ".again")
        said = "Recommended" in p.inner_text("#wRec") and p.locator("#wContinue .card").count() > 0
        p.click("#wRec .again")
        p.wait_for_selector("#wRec .card", timeout=5000)
        return said
    check("For you: a row that failed says so, the others stay, and Try again fills it", row)

    def late():
        calls = []

        def feed(r):
            calls.append(1)
            items = [{"id": f"latevid{i:04d}", "title": f"Fresh {i}", "channel": "Slow Orbit"} for i in range(2 if len(calls) == 1 else 5)]
            r.fulfill(json={"items": items, "channels": 3, "failed": [], "late": ["Slow Orbit"] if len(calls) == 1 else []})
        p.route("**/api/yt/feed", feed)
        p.evaluate("feedAgain = 300")
        p.evaluate("location.hash = '#/yt/subs'")
        p.wait_for_function("document.querySelectorAll('main article').length === 5", timeout=6000)
        p.unroute("**/api/yt/feed")
        return len(calls) == 2
    check("Subscriptions: channels still being read are asked for once more", late)

    def link():
        def slow(r):
            time.sleep(0.7)
            r.fulfill(json={"link": {"type": "channel", "id": "UC1"}, "items": []})
        go(p, "/#/jf", "main article")
        p.route("**/api/yt/search?**", slow)
        p.evaluate("location.hash = '#/yt/search/abc'; setTimeout(() => { location.hash = '#/yt/history'; }, 150)")
        p.wait_for_timeout(2200)
        p.unroute("**/api/yt/search?**")
        return p.evaluate("location.hash") == "#/yt/history"
    check("A link found by a search opens nothing once its page is left", link)

    def tabs():
        go(p, "/#/channel/UC1", "main article")
        depth = p.evaluate("history.length")
        p.click("main nav a:has-text('Shorts')")
        p.wait_for_timeout(500)
        return p.evaluate("history.length") == depth and p.evaluate("location.hash").endswith("/shorts") and p.inner_text("main nav [aria-current]") == "Shorts"
    check("A channel's tabs are one page in the history", tabs)

    def twitch():
        p.route("**/api/live/tw/search?**", lambda r: r.fulfill(json={"channels": [{"login": "newone", "name": "New One", "avatar": None, "live": None}]}))
        go(p, "/#/live", "#twAdd")
        p.click("#twAdd")
        p.fill("#twName", "new")
        p.click("[data-follow=newone]", timeout=4000)
        p.wait_for_selector("dialog[open]", state="detached", timeout=4000)
        p.wait_for_timeout(400)
        more(p, ".faces article", "Unfollow")
        return any(a[0] == "POST" and "newone" in a[2] for a in asked) and did("DELETE", "live/tw/follows/")
    check("Live: a Twitch channel is found, followed, and another let go", twitch)

    d = look.screen(browser, "desk", errors, viewport={"width": 1280, "height": 800})
    d.context.add_cookies(p.context.cookies())
    takes(d, r"/api/yt/downloads")

    def all_of_it():
        n = len(asked)
        d.route("**/api/yt/playlist/**", lambda r: r.fulfill(json={"id": "PL1", "title": "Harbour films", "channel": "Slow Orbit", "channel_id": "UC1", "description": "", "items": [{"id": f"listvid{i:04d}", "title": f"Part {i}", "duration": 600} for i in range(3)]}))
        go(d, "/#/ytlist/PL1", "[data-dl-all]")
        d.click("[data-dl-all]")
        d.wait_for_timeout(300)
        d.click(".popover button:has-text('1080p')", timeout=3000)
        d.wait_for_timeout(500)
        return sum(a[0] == "POST" and a[1] == "yt/downloads" for a in asked[n:]) == 3
    check("A playlist's Download all opens on a computer, stays, and downloads each", all_of_it)

    t = look.screen(browser, "tv", errors, viewport={"width": 1920, "height": 1080})
    look.pair(p, t, base)

    def off():
        t.evaluate("location.hash = '#/live/tw/panfry'")
        t.wait_for_selector("main .t, main .vmeta b", timeout=10000)
        t.wait_for_timeout(400)
        seen = t.evaluate("""() => { const a = document.querySelector('main :is(.jart, .vthumb)'), z = document.documentElement.style.zoom || 1, r = a.getBoundingClientRect();
          const at = document.elementFromPoint(r.left + r.width / 3, r.top + r.height / 3); return a.parentElement.contains(at); }""")
        t.keyboard.press("ArrowDown")
        t.wait_for_timeout(300)
        return seen and t.evaluate("!!document.activeElement.closest('main .vgrid, main .grid')")
    check("TV: an offline Twitch channel shows its broadcasts, and the arrows reach them", off)

    def live():
        t.evaluate("location.hash = '#/live/tw/speedy'")
        t.wait_for_selector("#video", timeout=10000)
        t.wait_for_timeout(900)
        t.evaluate("document.querySelector('.player .overlay')?.remove()")  # there is no stream here: its message holds the arrows
        t.evaluate("tvLand([])")
        t.keyboard.press("ArrowDown")
        t.wait_for_timeout(300)
        first = t.evaluate("document.activeElement.textContent.trim()")
        t.keyboard.press("ArrowRight")
        t.wait_for_timeout(200)
        t.keyboard.press("Enter")
        t.wait_for_timeout(300)
        return first == "Back to live" and t.evaluate("document.activeElement.textContent.trim()") == "Low latency: on" and t.evaluate("pref('lowLatency')")
    check("TV: Down on a stream reaches Back to live and Low latency", live)
    t.screenshot(path=str(OUT / "tv-stream.png"))
    browser.close()

for k, ok in checks.items():
    print("  ✓" if ok else "  ✗", k)
print("page errors:", errors or "none")
bad = [k for k, ok in checks.items() if not ok] + errors
print("RESULT:", f"FAIL: {bad}" if bad else "ok", f" {len(checks)} checks; {OUT}")
stop()
look.finish(1 if bad else 0)
