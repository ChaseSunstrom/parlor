"""Request and Downloads in a real browser, on look.py's made-up household: a card asks from its ⋯, a member nobody linked is told before
they press, what fails says so once and offers Try again, a phone's Downloads is a sheet a tap beside closes, Downloads is asked for seldom
when nothing runs and never by a TV, and a TV needs no typing to go through a collection.
   cd app && ../.venv/bin/python ../tests/ui_request.py [OUT_DIR]"""
import re
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.argv.append(tempfile.mkdtemp(prefix="ui-request-"))  # look.py writes where its first argument says
OUT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(HERE))
import look  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

checks, errors = {}, []
base, shell, stop = look.start()
PHONE = {"viewport": {"width": 390, "height": 844}, "is_mobile": True, "has_touch": True}
DOWNLOADS = re.compile(r"/api/yt/downloads|/music/api/downloads|/api/arr/queue|/api/seerr/sets/jobs")


def check(name, fn):
    """one thing a person would notice; what goes wrong in it is a ✗, not the end of the run"""
    try:
        checks[name] = bool(fn())
    except Exception as err:
        checks[name] = False
        print("   ", name, "->", str(err).splitlines()[0][:150])


def opened(p, where, sel, tv=False):
    p.goto("about:blank")
    p.goto(base + ("/tv" if tv else "/") + where)
    p.wait_for_selector(sel, timeout=15000)
    p.wait_for_timeout(500)
    return p.inner_text("main")


def answer(p, pattern, body, status=200):
    p.route(re.compile(pattern), lambda r: r.fulfill(status=status, json=body))


def member(p):
    """signed in as someone who isn't an admin"""
    p.goto(base + "/")
    p.wait_for_selector("#gateForm")
    p.fill("#gName", "sam")
    p.fill("#gPw", look.PASSWORD)
    p.click("#gateForm .primary")
    p.wait_for_selector("#gateForm", state="detached", timeout=30000)


def title_of(r, **more):
    """the made-up answer for a title, with something else in it"""
    return {**next(a[1] for a in look.data.ROUTES if re.fullmatch(a[0], "/api/seerr/movie/1001")), **more}


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(shell) if shell else None)
    p = look.screen(browser, "phone", errors, **PHONE)
    look.sign_in(p, base)

    # ---------- asking from a card
    posted = []
    p.route(re.compile(r"/api/(seerr/request|games/requests/game/\d+)$"), lambda r: (posted.append(r.request.post_data_json or r.request.url), r.fulfill(json={"ok": True, "status": "pending", "state": "pending", "mine": True}))
            if r.request.method == "POST" else r.fallback())

    def from_card():
        opened(p, "#/media", ".pstrip .card.has-more")
        c = p.locator(".pstrip .card.has-more", has_text="A Small Weather").first
        name = c.locator(".t").inner_text()
        c.locator(".card-more").tap()
        p.locator("dialog.sheet button", has_text="Request").first.tap()
        p.wait_for_function("document.querySelector('#toast').classList.contains('show')")
        same = p.locator(".pstrip .card", has=p.locator(".t", has_text=re.compile(f"^{re.escape(name)}$"))).first
        return len(posted) == 1 and posted[0]["type"] == "movie" and "Waiting for approval" in same.inner_text() and same.locator(".card-more").count() == 0
    check("a film is asked for from its card's ⋯, and the card says so at once", from_card)

    def card_words():
        opened(p, "#/media", ".pstrip .card")
        cut = p.evaluate("[...document.querySelectorAll('#view .tag')].filter((e) => { const b = e.closest('.jart, .poster'); return b && e.getBoundingClientRect().right > b.getBoundingClientRect().right; }).length")
        return cut == 0 and p.locator("#view .tag").count() > 3 and p.locator("#view .poster .req").count() == 0
    check("one word on a picture, never cut by its edge, and no button on it", card_words)

    def first_screen():
        opened(p, "#/media", ".pstrip .card")
        return p.evaluate("document.querySelector('.pstrip .card').getBoundingClientRect().top") <= 180
    check("Films & shows starts with films: the first card by 180 px", first_screen)

    # ---------- a member no admin has linked
    m = look.screen(browser, "phone", errors, **PHONE)
    member(m)

    def unlinked():
        answer(m, r"/api/seerr/requests\?", {"items": [], "linked": False})
        text = opened(m, "#/media", ".pstrip .card")
        return "admin" in text and "People" in text and m.locator(".pstrip .card-more").count() == 0
    check("a member who isn't linked reads who to ask before pressing, and no card offers Request", unlinked)

    def unlinked_title():
        m.route(re.compile(r"/api/seerr/movie/1001$"), lambda r: r.fulfill(json=title_of(r, can_request=False)))
        text = opened(m, "#/movie/1001", ".hero.detail")
        return "admin" in text and m.locator(".hero [data-request]").count() == 0
    check("and on a film's own page the same words stand where Request would", unlinked_title)
    m.context.close()

    # ---------- what fails says so once
    e = look.screen(browser, "phone", errors, **PHONE)
    look.sign_in(e, base)

    def all_fail():
        e.route(re.compile(r"/api/(seerr|games/requests|books/requests|arr)/"), lambda r: r.fulfill(status=502, json={"detail": "It didn't answer.", "code": "app_down", "do": "Try again in a moment.", "retry": True}))
        opened(e, "#/request", "main .nothing")
        return e.locator("main .nothing").count() == 1 and "just now" not in e.inner_text("main") and e.locator("main .nothing button", has_text="Try again").count() == 1
    check("nothing answers: one message with Try again, not four sentences", all_fail)

    def seerr_down():
        opened(e, "#/media", "main .nothing")
        text = e.inner_text("main")
        return "isn't connected yet" not in text and e.locator("main button", has_text="Try again").count() == 1
    check("Seerr is down: that, and Try again; never 'not set up'", seerr_down)
    e.unroute_all()

    def one_fails():
        e.route(re.compile(r"/api/games/requests/discover"), lambda r: r.fulfill(status=502, json={"detail": "Steam didn't answer.", "code": "app_down", "do": "", "retry": True}))
        e.route(re.compile(r"https:|/api/(seerr|books|arr)/"), lambda r: look.data.answer(r))
        opened(e, "#/request", "#ask-books .card")
        return e.locator("#ask-games button", has_text="Try again").count() == 1 and e.locator("#ask-films .card").count() > 3
    check("one row fails: the others stay, and that row has its own Try again", one_fails)
    e.context.close()

    # ---------- Downloads
    def sheet_closes():
        opened(p, "#/request", "#ask-films .card")
        p.tap("#openQueue")
        p.wait_for_selector("#queue.open")
        p.wait_for_timeout(500)
        box = p.locator("#queue").bounding_box()
        p.screenshot(path=str(OUT / "downloads.png"))
        p.touchscreen.tap(195, max(4, box["y"] / 2))
        p.wait_for_timeout(500)
        return box["y"] > 8 and p.locator("#queue.open").count() == 0 and p.evaluate("location.hash") == "#/request"
    check("a phone's Downloads is a sheet: a tap beside it closes it, and the page stays", sheet_closes)

    def drawer_escape():
        p.tap("#openQueue")
        p.wait_for_selector("#queue.open")
        p.keyboard.press("Escape")
        p.wait_for_timeout(400)
        return p.locator("#queue.open").count() == 0
    check("and so does Escape", drawer_escape)

    def one_line_each():
        p.tap("#openQueue")
        p.wait_for_selector("#queue.open .job")
        p.wait_for_timeout(500)
        got = p.evaluate("""() => { const q = document.querySelector('#queue'), seen = (e) => e.getClientRects().length > 0;
          return { wrapped: [...q.querySelectorAll('.job strong')].filter((e) => e.getBoundingClientRect().height > 28).length,
            ends: Math.max(...[...q.querySelectorAll('.job')].map((j) => [...j.querySelectorAll('button')].filter(seen).length)),
            small: [...q.querySelectorAll('button, a')].filter(seen).filter((e) => e.getBoundingClientRect().height < 43.5 && getComputedStyle(e).display !== 'inline').length,
            head: document.querySelector('#queue .queue-head').getBoundingClientRect().height }; }""")
        print("    drawer:", got)
        p.keyboard.press("Escape")
        return got["wrapped"] == 0 and got["ends"] == 1 and got["small"] == 0 and got["head"] <= 72
    check("each download is a name on one line with one thing at its end, under one line of head", one_line_each)

    def seldom():
        q = look.screen(browser, "phone", errors, **PHONE)
        look.sign_in(q, base)
        q.route(DOWNLOADS, lambda r: r.fulfill(json=[] if "/api/yt/" in r.request.url or "/music/" in r.request.url else {"items": [], "errors": [], "jobs": []}))
        asked = []
        q.on("request", lambda r: asked.append(r.url) if DOWNLOADS.search(r.url) else None)
        opened(q, "#/you", ".you-tile")
        q.wait_for_timeout(3000)
        asked.clear()
        q.wait_for_timeout(20000)
        n = len(asked)
        print("    asked in 20 idle seconds:", n)
        q.context.close()
        return n <= 2
    check("with nothing running, Downloads is asked for every half minute, not every 6 s", seldom)

    # ---------- a show's seasons
    def seasons():
        opened(p, "#/tv/1002", "#seasons li")
        free = p.locator("#seasons input:not([disabled])")
        free.first.evaluate("(e) => e.click()")
        p.wait_for_timeout(400)
        p.evaluate("scrollTo(0, 0)")
        p.wait_for_timeout(300)
        bar = p.locator("#askSeasons").bounding_box()
        tabs = p.locator(".nav").bounding_box()
        return "1 season" in p.inner_text("#askSeasons") and bar["y"] + bar["height"] <= tabs["y"] + 1 and bar["y"] > 0
    check("a season chosen: Request 1 season stands over the tab bar wherever the page is", seasons)

    # ---------- the page's own button on a small phone
    s = look.screen(browser, "phone", errors, viewport={"width": 360, "height": 740}, is_mobile=True, has_touch=True)
    look.sign_in(s, base)
    for name, where in (("film", "#/movie/1001"), ("show", "#/tv/1002"), ("game", "#/gamereq/game/703"), ("book", "#/bookreq/book/OL4W"), ("collection", "#/set/collection/100")):
        def main_button():
            opened(s, where, ".hero.detail .primary")
            r = s.locator(".hero.detail .primary").first.bounding_box()
            return r["y"] + r["height"] < 740 - 56 and r["width"] > 300 and not s.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
        check(f"360 x 740: a {name}'s main button is on the first screen, the full width", main_button)
    s.context.close()

    # ---------- no question of the browser's own
    asked_by_browser = []
    p.on("dialog", lambda d: (asked_by_browser.append(d.message), d.dismiss()))

    def own_question():
        opened(p, "#/requests", ".reqs li")
        p.locator("#gameReqs li button[aria-haspopup=dialog]").last.tap()
        p.locator("dialog.sheet button", has_text="Remove the request").first.tap()
        p.wait_for_selector("dialog.sheet[open] h2")
        return not asked_by_browser and "?" in p.inner_text("dialog.sheet[open] h2")
    check("a request is taken back from its ⋯, with a question of Parlor's own", own_question)

    def one_status():
        opened(p, "#/requests", ".reqs li")
        return p.evaluate("Math.max(...[...document.querySelectorAll('.reqs li')].map((l) => l.querySelectorAll('.pill').length))") == 1
    check("a request has one status", one_status)

    # ---------- on a TV
    tv = look.screen(browser, "tv", errors, viewport={"width": 1920, "height": 1080})
    look.pair(p, tv, base)

    def tv_focus():
        opened(tv, "#/set/collection/100", "#setGrid .card", tv=True)
        tv.wait_for_timeout(600)
        return tv.evaluate("document.activeElement.matches('.primary')") and tv.locator("#view input[type=number], #view input[type=search]").count() == 0
    check("TV: a collection starts on Request all, and has no box to type in", tv_focus)

    def tv_above():
        text = opened(tv, "#/request", "#ask-books .card", tv=True)
        tv.wait_for_timeout(500)
        return "search above" not in text and tv.locator("#ask-music button, #ask-music a.ghost").count() == 1
    check("TV: nothing says 'search above'; music has a button to the TV's search", tv_above)

    def tv_links():
        opened(tv, "#/media", ".pstrip .card", tv=True)
        tv.wait_for_timeout(400)
        return tv.locator("#view .hero").count() == 0 and tv.evaluate("(document.querySelector('.pstrip .card') || document.body).getBoundingClientRect().top * 1") < 400
    check("TV: Films & shows has no picture over the links at its top", tv_links)

    def tv_quiet():
        asked = []
        tv.on("request", lambda r: asked.append(r.url) if DOWNLOADS.search(r.url) else None)
        tv.wait_for_timeout(9000)
        print("    a TV asked:", len(asked))
        return not asked
    check("TV: Downloads is never asked for", tv_quiet)
    browser.close()

for k, v in checks.items():
    print(f"  {'✓' if v else '✗'} {k}")
print("page errors:", errors or "none")
ok = all(checks.values()) and not errors
print("RESULT:", "ok" if ok else "FAIL")
stop()
look.finish(0 if ok else 1)
