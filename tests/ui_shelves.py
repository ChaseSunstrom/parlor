"""The Library's and Music's pages the way a thumb and a TV's five keys use them, in the made-up household of tests/look.py:
a song pressed in Discover does something, a list's menu shows its choices, a row that didn't come says so, seasons lead to
each other, one Back leaves them all, nothing asks with the browser's own box, everything is 44 px to press and content
starts by 180 px; on a TV a failed page has the focus on Try again, Sort opens a list, Back leaves a retro game.
   cd app && nice ../.venv/bin/python ../tests/ui_shelves.py [OUT_DIR]   (needs Playwright and its Chromium; prints RESULT: ok)"""
import json
import sys
import tempfile
from pathlib import Path

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="ui-shelves-")).resolve()
sys.argv = ["look.py", str(OUT)]
import look  # noqa: E402
from look import data  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

CHECKS = {}  # name -> (page, what it does); each opens its own page and says yes or no


def check(name, tv=False):
    def keep(fn):
        CHECKS[name] = (fn, tv)
        return fn
    return keep


def fail(p, path, times=None):
    """this address answers with an error (the first so many times, or until un-routed)"""
    p.route(path, lambda r: r.fulfill(status=502, json={"detail": "It didn't answer", "code": "jellyfin_down", "do": "", "retry": True}), **({"times": times} if times else {}))


def said(p, words, ms=6000):
    p.wait_for_function("(w) => document.querySelector('main').innerText.toLowerCase().includes(w)", arg=words.lower(), timeout=ms)
    return True


focus = "document.activeElement?.textContent.trim()"


@check("a song in Discover that isn't yours opens what can be done with it")
def _(p, go):
    go("#/music", "#view .row")
    p.locator("#view .row", has_text="First Light").first.click()
    p.wait_for_selector("dialog.sheet[open] :text('Download')", timeout=4000)
    return p.locator("dialog.sheet[open] a:has-text('Go to the album')").count() == 1


@check("one that is yours plays, and the rest of yours come after it")
def _(p, go):
    p.route("**/music/api/library", lambda r: r.fulfill(json={"songs": [{"id": t["id"], "name": t["name"], "album": "Low Tide", "album_artist": "The Lamps", "artists": ["The Lamps"], "track": i, "disc": 1, "ms": 1000, "year": 2020, "art": False, "path": f"L/{i}.mp3"}
                                                                       for i, t in enumerate(CHART[:3])], "unorganized": 0}))
    # twenty seconds of silence: a song that isn't there is skipped within a frame or two, and the next one would be at its place
    p.route("**/L/*.mp3*", lambda r: r.fulfill(content_type="audio/wav", body=b"RIFF" + (160036).to_bytes(4, "little") + b"WAVEfmt " + (16).to_bytes(4, "little") + (1).to_bytes(2, "little") * 2
                                               + (8000).to_bytes(4, "little") * 2 + (1).to_bytes(2, "little") + (8).to_bytes(2, "little") + b"data" + (160000).to_bytes(4, "little") + b"\x80" * 160000))
    go("#/music", "#view .row")
    p.locator("#view .row", has_text=CHART[1]["name"]).first.click()
    p.wait_for_function("dock.queue.length === 3 && dock.at === 1", timeout=4000)
    p.wait_for_selector("#view .row.now", timeout=4000)  # lit as the song starts, a moment after it is in the queue
    return p.locator("#view .row.now").count() == 1


@check("songs found in the library are rows, and the one pressed plays")
def _(p, go):
    go("#/jf/search/wind", "#view .row")
    p.locator("#view .row").first.click()
    p.wait_for_function("dock.queue.length > 0", timeout=4000)
    return True


@check("a list's order is a sheet with every choice, and Back after it leaves the list")
def _(p, go):
    go("#/jf", "#view .card")
    p.evaluate("location.hash = '#/jf/movies'")
    p.click("[data-pick][aria-label^='Sort']", timeout=6000)
    p.click("dialog.sheet[open] button:has-text('Year')")
    p.wait_for_function("location.hash === '#/jf/movies/ProductionYear/all'", timeout=6000)
    p.wait_for_selector("[data-pick]:has-text('Year')")
    p.go_back()
    p.wait_for_function("location.hash === '#/jf'", timeout=4000)
    return True


@check("a row of the library that didn't come says so, and Try again brings it")
def _(p, go):
    fail(p, "**/api/jf/resume*", 1)
    go("#/jf", "#view .shelf-head")
    said(p, "Couldn't load this just now")
    p.click("[data-again]")
    p.wait_for_selector(".shelf-head:has-text('Continue watching') + .jstrip", timeout=6000)
    return not p.locator(".row-failed").count()


@check("so does a row of a film's page that Jellyfin left out")
def _(p, go):
    p.route(f"**/api/jf/item/{look.F}", lambda r: r.fulfill(json={**r.fetch().json(), "similar": [], "failed": ["similar"]}))
    go(f"#/jf/item/{look.F}", ".detail")
    return said(p, "More like this") and said(p, "Couldn't load this just now")


@check("a long list that stops halfway says so, and goes on when asked")
def _(p, go):
    fail(p, "**/api/jf/items?*start=60*", 1)
    go("#/jf/movies", "#view .card")
    p.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
    p.click("#jfSentinel button", timeout=6000)
    p.wait_for_function("document.querySelectorAll('#view .card').length > 100", timeout=8000)
    return True


@check("two people, one Continue watching: the page keeps who shares it with whom to itself")
def _(p, go):
    p.route("**/api/jf/status", lambda r: r.fulfill(json={"configured": True, "connected": True, "user": {"id": "1", "name": "home"}, "via": "default"}))
    go("#/jf", ".shelf-head")
    p.wait_for_timeout(600)
    return "Jellyfin" not in p.inner_text("#view")


@check("a playlist of Jellyfin's shows its songs, by its own name")
def _(p, go):
    pl = data.hid(0x9001)
    songs = [{"id": data.hid(0x9100 + i), "type": "Audio", "name": f"Song {i}", "artists": ["The Lamps"], "album": "Low Tide", "runtime": 100} for i in range(3)]
    p.route(f"**/api/jf/item/{pl}", lambda r: r.fulfill(json={"id": pl, "type": "Playlist", "name": "Late Trains", "artists": []}))
    p.route(f"**/api/jf/items?parent={pl}*", lambda r: r.fulfill(json={"items": songs, "total": 3}))
    go(f"#/jf/item/{pl}", ".detail")
    return p.locator("#view .row").count() == 3 and p.inner_text(".detail .kind") == "Playlist"


@check("a season leads to its show and to the others, and one Back leaves them all")
def _(p, go):
    go("#/jf/shows", "#view .card")
    p.evaluate(f"location.hash = '#/jf/item/{data.SEASON}'")
    p.wait_for_selector(".seasonrow a", timeout=6000)
    p.click(".seasonrow a:nth-child(2)")
    p.wait_for_function("document.querySelector('.detail h1').textContent === 'Season 2'", timeout=6000)
    up = p.get_attribute("a.kind", "href")
    p.go_back()
    p.wait_for_function("location.hash === '#/jf/shows'", timeout=4000)
    return up == f"#/jf/item/{look.S}"


@check("an album leads to who made it")
def _(p, go):
    go(f"#/jf/item/{look.A}", ".detail")
    p.click("a.kind")
    p.wait_for_function("/Artist/.test(document.querySelector('.detail .kind')?.textContent) || location.hash.startsWith('#/jf/search/')", timeout=6000)
    return "The Lamps" in p.inner_text("main")


@check("an episode is marked from its row")
def _(p, go):
    go(f"#/jf/item/{data.SEASON}", ".eps li")
    row = p.locator(".eps li").nth(6)
    before = row.locator(".seen").count()
    row.locator(".card-more").click()
    p.click("dialog.sheet[open] button:has-text('Mark')")
    p.wait_for_function("([n, b]) => document.querySelectorAll('.eps li')[n].querySelectorAll('.seen').length !== b", arg=[6, before], timeout=6000)
    return True


@check("your music: a filter, and the big jobs asked first in Parlor's own sheet")
def _(p, go):
    go("#/library", "#view .card")
    p.click("#filterOpen")
    p.fill("#filter", "kite")
    p.wait_for_function("document.querySelectorAll('#shelf .card').length < 10", timeout=4000)
    p.click("#filterOpen")
    p.click("#libMore")
    p.click("dialog.sheet[open] button:has-text('Get missing songs')")
    p.wait_for_selector("dialog.sheet[open]:has-text('skipped') button:has-text('Download')", timeout=4000)
    return p.locator("#shelf .card").count() == 10


@check("a synced playlist: sync and stop are behind its ⋯, import and export in one sheet")
def _(p, go):
    go("#/playlists", ".lists li")
    p.locator(".lists li .card-more").first.click()
    p.wait_for_selector("dialog.sheet[open] .danger:has-text('Stop syncing')", timeout=4000)
    p.keyboard.press("Escape")
    p.click("[data-import-open]")
    return p.locator("dialog.sheet[open] #importText").is_visible() and p.locator("dialog.sheet[open] a[download]").count() == 1


@check("Unlink Steam asks in a sheet")
def _(p, go):
    go("#/games/steam", "#view .card")
    p.click("#steamMore")
    p.click("dialog.sheet[open] .danger:has-text('Unlink')")
    return p.locator("dialog.sheet[open]:has-text('Unlink Steam?') [data-no]").is_visible()


@check("a game's file name with $, quotes and tags in it stays a name")
def _(p, go):
    file = """a$'b"<x>.nes"""
    p.route("**/api/games/retro", lambda r: r.fulfill(json={"folder": "roms", "systems": [{"id": "nes", "name": "NES", "games": [{"file": file, "name": "$& $` " + file, "play": "/api/games/play/nes/$&$'.nes", "art": None}]}]}))
    go("#/games/retro", "#g-retro .card")
    got = p.evaluate("""() => { const a = document.querySelector('#g-retro a'); return { file: a.dataset.file, system: a.dataset.system, href: a.getAttribute('href'), t: a.querySelector('.t').textContent, cards: document.querySelectorAll('#g-retro .card').length,
      attrs: a.getAttributeNames().sort().join(), odd: document.querySelectorAll('#g-retro x').length, words: document.querySelector('#g-retro').innerText }; }""")
    clean = got.pop("words").count("data-") == 0
    return clean and got == {"file": file, "system": "nes", "href": "/api/games/play/nes/$&$'.nes", "t": "$& $` " + file, "cards": 1, "attrs": "class,data-file,data-system,href", "odd": 0}


@check("content by 180 px, everything 44 px to press, nothing off the side")
def _(p, go):
    bad = []
    for width, height in ((360, 740), (390, 844)):
        p.set_viewport_size({"width": width, "height": height})
        for page, first in (("#/jf", 180), ("#/jf/music", 180), ("#/jf/artists", 180), ("#/jf/books", 180), ("#/jf/search/har", 180), ("#/games", 180), ("#/games/steam", 180), ("#/games/retro", 180), ("#/music", 180), ("#/music/search/lamps", 180),
                            ("#/library", 180), ("#/playlists", 180), ("#/album/alb3", 340), ("#/artist/art0", 340), (f"#/jf/item/{data.SEASON}", 340), (f"#/jf/item/{look.A}", 340)):
            go(page, "#view :is(.card, .tile, .row, .gcard, .lists li)")
            p.evaluate("dock.queue.length && dockStop()")  # a song of an earlier check: its bar isn't this page's
            p.wait_for_timeout(300)
            m = p.evaluate(look.MEASURE)
            if m["small"] or m["sideways"] or m["first"] is None or m["first"] > first:
                bad.append((width, page, m["first"], m["names"], m["sideways"]))
    print("   ", *bad, sep="\n    ") if bad else None
    p.set_viewport_size({"width": 390, "height": 844})
    return not bad


@check("TV: a page that failed has the focus on Try again", tv=True)
def _(p, go):
    for page, path in (("#/jf/movies", "**/api/jf/items*"), ("#/music", "**/music/api/home"), ("#/library", "**/music/api/library"), ("#/games", "**/api/games/retro")):
        fail(p, path)
        go(page, ".nothing")
        p.wait_for_timeout(500)
        if p.evaluate(focus) != "Try again":
            print("    ", page, p.evaluate(focus))
            return False
        p.unroute(path)
    return True


@check("TV: OK on Sort shows every order with the one in force lit; choosing keeps the focus there", tv=True)
def _(p, go):
    go("#/jf/movies", "#view .card")
    p.evaluate("document.querySelector('.pick button, .pick select').focus()")
    p.keyboard.press("Enter")
    p.wait_for_selector("dialog.sheet[open]", timeout=4000)
    first = p.evaluate(focus)
    p.keyboard.press("ArrowDown")
    p.keyboard.press("Enter")
    p.wait_for_function("location.hash.startsWith('#/jf/movies/DateCreated')", timeout=6000)
    p.wait_for_function("document.activeElement?.textContent.includes('Recently added')", timeout=6000)
    return first == "A–Z"


@check("TV: a row of songs is one stop, and OK plays it", tv=True)
def _(p, go):
    go(f"#/jf/item/{look.A}", ".row")
    p.wait_for_timeout(500)
    p.keyboard.press("ArrowDown")
    p.keyboard.press("ArrowDown")
    at = p.evaluate("[...document.querySelectorAll('#view .row')].findIndex((r) => r.contains(document.activeElement))")
    p.keyboard.press("Enter")
    p.wait_for_function("(i) => dock.queue.length > 1 && dock.at === i", arg=at, timeout=6000)
    return at == 1


@check("TV: a Discover song opens its sheet with OK, Back closes it and nothing else", tv=True)
def _(p, go):
    go("#/music", "#view .row")
    p.evaluate("document.querySelector('#view .row button').focus()")
    p.keyboard.press("Enter")
    p.wait_for_selector("dialog.sheet[open]", timeout=4000)
    p.keyboard.press("Escape")
    p.wait_for_selector("dialog.sheet[open]", state="detached", timeout=4000)
    return p.evaluate("location.hash") == "#/music" and p.evaluate("!!document.activeElement.closest('#view .row')")


@check("TV: Back leaves a retro game, to the page it was opened from", tv=True)
def _(p, go):
    go("#/games", "#g-retro a")
    p.route("**/api/games/emulator/**", lambda r: r.fulfill(content_type="text/javascript", body=""))
    p.evaluate("document.querySelector('#g-retro a').click()")
    p.wait_for_url("**/api/games/play/**", timeout=8000)
    p.wait_for_selector("#game", state="attached")
    p.wait_for_timeout(300)
    p.evaluate("dispatchEvent(Object.assign(new KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 461, bubbles: true, cancelable: true })))")
    p.wait_for_function("location.hash === '#/games' && location.pathname.startsWith('/tv')", timeout=6000)
    return True


@check("TV: Steam's games don't lead out of Parlor", tv=True)
def _(p, go):
    go("#/games", "#g-steam a")
    return not p.locator("#view a[href^='http'], #view a[href^='steam:']").count()


def chart():
    return next(x[1] for x in data.ROUTES if x[0] == r"/music/api/home")["chart"]


base, shell, stop = look.start()
CHART = chart()
errors, asked, done = [], [], {}
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(shell) if shell else None, args=["--autoplay-policy=no-user-gesture-required"])
    phone = look.screen(b, "phone", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    look.sign_in(phone, base)
    screen = look.screen(b, "tv", errors, viewport={"width": 1920, "height": 1080})
    look.pair(phone, screen, base)
    for name, (fn, tv) in CHECKS.items():
        p = (screen if tv else phone).context.new_page()  # its faults go with it
        p.on("pageerror", lambda e, name=name: errors.append(f"{name}: {e}"))
        p.on("dialog", lambda d, name=name: (asked.append(name), d.dismiss()))

        def go(address, wait, p=p, tv=tv):
            p.goto("about:blank")
            p.goto(f"{base}{'/tv' if tv else '/'}{address}")
            p.wait_for_selector(wait, timeout=12000)
        try:
            p.add_init_script("try { for (const k of Object.keys(localStorage)) if (k.startsWith('parlor:last:')) localStorage.removeItem(k); sessionStorage.setItem('parlor:who', '1'); } catch { /* about:blank */ }")
            done[name] = bool(fn(p, go))
        except Exception as exc:  # noqa: BLE001  (a check that can't get there is a no)
            done[name] = False
            print(f"    {name}: {str(exc).splitlines()[0][:150]}")
        if not done[name]:
            p.screenshot(path=str(OUT / f"no-{len(done)}.png"))
        p.close()
    b.close()
stop()
done["nothing asks with the browser's own box"] = not asked
for name, good in done.items():
    print(f"  {'✓' if good else '✗'} {name}")
print("page errors:", json.dumps(sorted(set(errors))) if errors else "none")
ok = all(done.values()) and not errors
print("RESULT:", "ok" if ok else "FAIL", f" {sum(done.values())} of {len(done)}")
look.finish(0 if ok else 1)
