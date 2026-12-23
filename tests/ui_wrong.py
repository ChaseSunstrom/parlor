"""When it goes wrong, on look.py's made-up household: a file this device can't play says so and offers a way on (a downloaded video, a private one,
a saved one, a Twitch clip; phone and TV), a TV unpaired or a phone signed out stops what plays, an error's words are sentences, a link that adds a TV
warns first, a book keeps a TV awake and a sleeping screen's key only wakes it. And what a video under Up next can do, a playlist's file, a set's years.
   cd app && nice ../.venv/bin/python ../tests/ui_wrong.py [OUT_DIR]   (needs Playwright, its Chromium and ffmpeg)"""
import json
import re
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.argv.append(tempfile.mkdtemp(prefix="ui-wrong-"))  # look.py writes where its first argument says
OUT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(HERE))
import look  # noqa: E402
import look_data as data  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

checks, errors = {}, []
base, shell, stop = look.start()
OVER = ".player .overlay"
NOISE = b"not a film at all" * 400


def check(name, fn):
    try:
        got = fn()
    except Exception as err:  # noqa: BLE001  (a step that never comes is a no, not the end of the run)
        got = re.sub(r"\s+", " ", str(err))[:200]
    checks[name] = got
    print(f"  {'✓' if got is True else '✗'} {name}" + ("" if got in (True, False) else f"  {got}"), flush=True)


def broken(p):
    """files that come and can't be played"""
    noise = lambda r: r.fulfill(content_type="video/mp4", body=NOISE)  # noqa: E731
    info = {**data.VIDEO, "downloaded": {"quality": "1080", "size": 9}}
    p.route(re.compile(r"/api/yt/video/"), lambda r: r.fulfill(json=info))
    p.route(re.compile(r"/api/yt/file/[^/]+$|/api/private/[^/]+/file|/clip\.mp4"), noise)
    p.route(re.compile(r"/api/private$"), lambda r: r.fulfill(json={"items": [{"id": "abcdefghijk", "title": "A private one", "channel": "Somebody", "size": 9000, "mine": True, "shared_with": []}]}))
    p.route(re.compile(r"/api/live/tw/clip/"), lambda r: r.fulfill(json={"src": base + "/clip.mp4"}))


def broken_files(p, where):
    def said(address, button):
        p.evaluate("(h) => { location.hash = h; }", address)
        p.wait_for_selector(".player video", state="attached", timeout=15000)
        p.wait_for_timeout(300)
        p.evaluate("document.querySelector('.player video').play().catch(() => {})")
        p.wait_for_selector(OVER, timeout=8000)
        p.wait_for_timeout(300)
        p.screenshot(path=str(OUT / f"{where}-{address.split('/')[1]}{len(address)}.png"))
        words = p.inner_text(OVER)
        lit = where == "phone" or p.evaluate("!!document.activeElement.closest('.overlay')")
        return button in words and lit and p.locator(OVER).count() == 1 or [words, lit]
    check(f"{where}: a downloaded video that can't be played says so and offers YouTube's", lambda: said("#/watch/lookvid0002", "Play it from YouTube"))

    def onward():
        p.keyboard.press("Enter") if where == "tv" else p.click(f"{OVER} .primary")
        p.wait_for_function("document.querySelector('#quality').value !== 'file' && /yt\\/stream/.test(document.querySelector('#video').src)", timeout=5000)
        return True
    check(f"{where}: and its button plays that", onward)
    check(f"{where}: a private video that can't be played says so", lambda: said("#/private/abcdefghijk", "Try again"))
    check(f"{where}: a Twitch clip that can't be played says so", lambda: said(f"#/live/tw/{data.live[0]['login']}/clip/Some-clip", "Try again"))


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(shell) if shell else None, args=["--autoplay-policy=no-user-gesture-required"])
    phone = look.screen(browser, "phone", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    look.sign_in(phone, base)
    tv = look.screen(browser, "tv", errors, viewport={"width": 1920, "height": 1080})
    look.pair(phone, tv, base)
    for p in (phone, tv):
        broken(p)

    broken_files(phone, "phone")

    def saved():
        phone.evaluate("""() => { offList = () => ({ x: { file: "x", kind: "video", done: true, who: offWho(), title: "A saved one", by: "Somebody" } });
          offBlob = async () => URL.createObjectURL(new Blob(["nothing to play"], { type: "video/mp4" })); location.hash = "#/offline/v/x"; }""")
        phone.wait_for_selector("#offVideo", timeout=8000)
        phone.wait_for_selector(OVER, timeout=8000)
        phone.screenshot(path=str(OUT / "phone-saved.png"))
        return "Try again" in phone.inner_text(OVER) and phone.evaluate("!document.querySelector('#offVideo').controls && !!document.querySelector('.fctl')")
    if phone.evaluate("typeof offWorks !== 'undefined' && offWorks"):
        check("phone: a saved video has Parlor's controls, and says when it can't be played", saved)
    phone.goto(base + "/")
    phone.wait_for_selector("#view h1", state="attached")

    def next_more():
        phone.evaluate("location.hash = '#/watch/lookvid0002'")
        phone.wait_for_selector("#aside .upcard", timeout=15000)
        n = phone.evaluate("[document.querySelectorAll('#aside .upcard').length, document.querySelectorAll('#aside .upcard > .card-more').length]")
        phone.locator("#aside .upcard > .card-more").first.scroll_into_view_if_needed()
        phone.screenshot(path=str(OUT / "phone-upnext.png"))
        r = phone.locator("#aside .upcard > .card-more").first.bounding_box()
        phone.locator("#aside .upcard > .card-more").first.click()
        words = phone.inner_text("#uiSheet")
        phone.evaluate("byId('uiSheet').close()")
        return n[0] == n[1] > 0 and "Watch later" in words and "Download" in words and r["width"] >= 44 and r["x"] + r["width"] <= 390 or [n, words, r]
    check("phone: a video under Up next has its ⋯, with Watch later and Download", next_more)

    def sentences():
        phone.route(re.compile(r"/api/yt/video/"), lambda r: r.fulfill(status=502, json={"detail": "This video is unavailable", "do": "Go back and pick another", "code": "x"}))
        phone.evaluate("location.hash = '#/watch/lookvid0003'")
        phone.wait_for_selector("#view .nothing", timeout=8000)
        words = phone.inner_text("#view .nothing")
        return "This video is unavailable. Go back and pick another." in words or words
    check("an error and what to do about it are two sentences", sentences)

    def care():
        phone.evaluate("location.hash = '#/tvs/pair/ABCD2345'")
        phone.wait_for_selector("#tvAddCode", timeout=8000)
        phone.wait_for_timeout(300)
        phone.screenshot(path=str(OUT / "phone-pair.png"))
        words = phone.inner_text("#tvAddSheet")
        phone.evaluate("byId('tvAddSheet').close()")
        phone.evaluate("location.hash = '#/tvs'")
        phone.wait_for_selector("#tvAddOpen")
        phone.click("#tvAddOpen")
        by_hand = phone.inner_text("#tvAddSheet")
        phone.evaluate("byId('tvAddSheet').close()")
        return all("in front of you" in w and "signs in as you" in w for w in (words, by_hand)) or [words, by_hand]
    check("adding a TV warns: only one in front of you, and it signs in as you", care)

    def playlist():
        phone.route(re.compile(r"/music/api/playlists$"), lambda r: r.fulfill(json={"jellyfin": False, "sync_hours": 6, "playlists": [{"id": "p1", "name": "Long drives", "owner": "maya", "songs": 40, "synced": 1, "file": "/music/Playlists/Long drives.m3u8"}]}))
        phone.evaluate("location.hash = '#/playlists'")
        phone.wait_for_selector(".lines .card-more", timeout=8000)
        phone.click(".lines .card-more")
        phone.wait_for_timeout(300)
        phone.screenshot(path=str(OUT / "phone-playlist.png"))
        words = phone.inner_text("#uiSheet")
        phone.evaluate("byId('uiSheet').close()")
        return "Playlists/Long drives.m3u8" in words or words
    check("a playlist's ⋯ says which file it is kept in", playlist)

    def years():
        asked = []
        phone.on("request", lambda r: asked.append(r.url) if "/api/seerr/sets/" in r.url else None)
        phone.evaluate("location.hash = '#/set/collection/100'")
        phone.wait_for_selector("#setFilter", timeout=10000)
        phone.click("#setFilter")
        phone.select_option("[name=years]", "own")
        phone.fill("[name=from]", "2015")
        phone.fill("[name=to]", "2018")
        phone.locator("[name=to]").blur()
        phone.wait_for_timeout(600)
        phone.screenshot(path=str(OUT / "phone-years.png"))
        phone.evaluate("$('#setBar').closest('dialog').close()")
        return "year_from=2015" in asked[-1] and "year_to=2018" in asked[-1] or asked[-2:]
    check("a set is narrowed to years of one's own", years)

    def up():
        page = look.screen(browser, "link", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page.context.add_cookies(phone.context.cookies())
        page.goto(base + "/#/watch/lookvid0002")
        page.wait_for_selector("#back:not([hidden])", timeout=15000)
        n, at = page.evaluate("history.length"), []
        for _ in range(4):
            if page.locator("#back:visible").count():
                page.click("#back")
            page.wait_for_timeout(700)
            at.append(page.evaluate("location.hash"))
        grew = page.evaluate("history.length") - n
        page.context.close()
        return at[0] == "#/yt/home" and not any("watch/" in a for a in at) and grew == 0 or [at, grew]
    check("phone: Back from a page opened by a link leads up, and never down again", up)

    def search():
        phone.goto(base + "/")
        phone.wait_for_selector("#view h1", state="attached")
        phone.click("#openSearch")
        phone.keyboard.type("harbour")
        phone.wait_for_function("location.hash.includes('/search/')", timeout=8000)
        phone.keyboard.press("Enter")
        phone.wait_for_timeout(400)
        away = phone.evaluate("document.activeElement.tagName !== 'INPUT'")
        phone.evaluate("document.querySelector('#searchForm input').focus()")
        phone.go_back()
        phone.wait_for_timeout(900)
        shut = phone.evaluate("!document.body.classList.contains('searching') && document.activeElement.tagName !== 'INPUT' && !location.hash.includes('search')")
        return away and shut or [away, shut]
    check("phone: Enter puts the keyboard away, and Back closes the box with what was found", search)

    def closed():
        phone.route(re.compile(r"/api/yt/video/"), lambda r: r.fulfill(status=403, json={"detail": "Watch isn't open to your account; ask an admin", "do": "Ask an admin.", "code": "section_closed"}))
        phone.evaluate("location.hash = '#/watch/lookvid0009'")
        phone.wait_for_selector("#view .nothing", timeout=8000)
        phone.screenshot(path=str(OUT / "phone-closed.png"))
        words = phone.inner_text("#view .nothing")
        return "Watch isn't open to you" in words and words.lower().count("admin") == 1 and phone.locator("#view .nothing a.primary").count() == 1 or words
    check("a section that is closed to you says so once, with a way on", closed)

    def fades():
        page = look.screen(browser, "tablet", errors, viewport={"width": 820, "height": 1180})
        page.context.add_cookies(phone.context.cookies())
        out = []
        for w, h in ((820, 1180), (600, 960), (390, 844), (740, 360)):
            page.set_viewport_size({"width": w, "height": h})
            for a in (f"#/jf/item/{data.FILM}", "#/tv/1002"):
                page.goto(base + "/" + a)
                page.wait_for_selector(".detail.pic .d-txt", timeout=15000)
                page.wait_for_timeout(500)
                gap = page.evaluate("(() => { const d = document.querySelector('.detail.pic'), t = d.querySelector('.d-txt').getBoundingClientRect(); return t.bottom + 16 - d.getBoundingClientRect().top - parseFloat(getComputedStyle(d, '::before').height); })()")
                if gap < 0:
                    out.append([w, a, round(gap)])
        page.set_viewport_size({"width": 820, "height": 1180})
        page.screenshot(path=str(OUT / "tablet-title.png"))
        page.context.close()
        return not out or out
    check("under 900 px a title's picture ends behind its words, never below them", fades)

    broken_files(tv, "tv")

    def paused():
        tv.evaluate(f"location.hash = '#/jf/play/{data.FILM}'")
        tv.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000)
        tv.wait_for_timeout(300)
        plays = tv.evaluate("[document.querySelector('.tvosd-pause').getClientRects().length, document.querySelector('.tvosd-hint').textContent.slice(0, 8)]")
        tv.keyboard.press("Enter")
        tv.wait_for_timeout(500)
        tv.screenshot(path=str(OUT / "tv-paused.png"))
        stands = tv.evaluate("[document.querySelector('.tvosd-pause').getClientRects().length, document.querySelector('.tvosd-hint').textContent.slice(0, 7)]")
        tv.keyboard.press("Enter")
        tv.wait_for_timeout(400)
        waits = tv.evaluate("(() => { const v = document.querySelector('#jfVideo'); Object.defineProperty(v, 'readyState', { get: () => 1, configurable: true }); v.pause(); return new Promise((ok) => setTimeout(() => { delete v.readyState; ok(document.querySelector('.tvosd-pause').getClientRects().length); }, 300)); })()")
        return plays == [0, "OK pause"] and stands == [1, "OK play"] and waits == 1 or [plays, stands, waits]
    check("tv: a paused film has a pause mark, and OK plays", paused)

    def no_quality():
        tv.route(re.compile(r"/api/jf/playback/"), lambda r: r.fulfill(status=502, json={"detail": "Jellyfin offers no way to play this in a browser", "do": "", "retry": False}) if "max_bitrate" in (r.request.post_data or "") else r.continue_())
        tv.evaluate("const q = document.querySelector('#jfQuality'); q.selectedIndex = q.options.length - 1; q.dispatchEvent(new Event('change', { bubbles: true }))")
        tv.wait_for_timeout(500)
        tv.wait_for_function("document.querySelector('#jfVideo')?.readyState > 2 && !document.querySelector('#jfOverlay')", timeout=15000)
        return tv.evaluate("document.querySelector('#jfQuality').selectedIndex") == 0 or tv.evaluate("document.querySelector('#jfQuality').value")
    check("tv: a quality that can't be had leaves the film playing in the one it had", no_quality)

    def bar_gone():
        tv.evaluate(f"location.hash = '#/jf/item/{data.ALBUM}'")
        tv.wait_for_selector("#view .actbar .primary", timeout=15000)
        tv.evaluate("(a) => api(`/api/jf/item/${a}`).then((x) => dockPlay(x.tracks.map((s) => dockItem(s, x)), 1, false))", data.ALBUM)
        tv.wait_for_function("!document.querySelector('#dock').hidden", timeout=8000)
        for _ in range(30):
            tv.keyboard.press("ArrowDown")
            tv.wait_for_timeout(60)
        for _ in range(12):
            if tv.evaluate("document.activeElement.id") == "dockClose":
                break
            tv.keyboard.press("ArrowRight")
            tv.wait_for_timeout(80)
        on = tv.evaluate("document.activeElement.id")
        tv.wait_for_timeout(600)
        tv.keyboard.press("Enter")
        tv.wait_for_timeout(900)
        r = tv.evaluate("(() => { const r = document.activeElement.getBoundingClientRect(); return [document.activeElement.tagName, r.top, r.bottom, innerHeight, scrollY]; })()")
        return on == "dockClose" and r[0] != "BODY" and r[1] >= 0 and r[2] <= r[3] or [on, r]
    check("tv: the song's bar closed by its x, the focus is on something in view", bar_gone)

    def choices():
        out = []
        for where, sel in (("#/jf/movies", "#view .picks *"), ("#/channel/UC1", ".chips [aria-current]")):
            tv.evaluate("(h) => { location.hash = h; }", where)
            tv.wait_for_selector("#view .card", timeout=15000)
            tv.wait_for_timeout(700)
            tv.keyboard.press("ArrowDown")
            tv.wait_for_timeout(200)
            got = tv.evaluate("(s) => document.activeElement.matches(s)", sel)
            if where == "#/jf/movies":
                tv.keyboard.press("ArrowDown")
                tv.wait_for_timeout(200)
                got = tv.evaluate("document.activeElement.closest('.card') === document.querySelector('#view .card')")
            if not got:
                out.append([where, tv.evaluate("document.activeElement.outerHTML.slice(0, 160)")])
        return not out or out
    check("tv: Down goes to a page's first thing, and in a row of choices to the one in force", choices)

    def from_link():
        out = []
        for where, downs, to in ((f"#/jf/item/{data.ALBUM}", 6, "#/jf"), ("#/movie/1001", 3, "#/request"), ("#/channel/UC1", 5, "#/yt/home")):
            page = look.screen(browser, "tv link", errors, viewport={"width": 1920, "height": 1080})
            page.context.add_cookies(tv.context.cookies())
            page.add_init_script("sessionStorage.setItem('parlor:who', '1')")
            broken(page)
            page.goto(base + "/tv" + where)
            page.wait_for_selector("#view .actbar :is(a, button), #view .detail :is(a, button)", timeout=20000)
            page.wait_for_timeout(1200)
            for _ in range(downs):
                page.keyboard.press("ArrowDown")
                page.wait_for_timeout(500)  # long enough for where the focus is to be measured
            was = page.evaluate("scrollY")
            page.keyboard.press("Escape")
            for wait in (1500, 2500):  # as it comes, and once its rows are all there
                page.wait_for_timeout(wait)
                r = page.evaluate("(() => { const e = document.activeElement, r = e.getBoundingClientRect(); return [location.hash, e.tagName, Math.round(r.top), Math.round(r.bottom), scrollY, e === document.querySelector('#pages [aria-current]') || e === document.querySelector('#view :is(a[href], button)')]; })()")
                if not (r[0].startswith(to) and r[1] != "BODY" and r[2] >= 0 and r[3] <= 1080 and r[4] < 200 and r[5]):
                    out.append([where, was, wait, r])
            page.screenshot(path=str(OUT / f"tv-up-{to.split('/')[1]}.png"))
            page.context.close()
        return not out or out
    check("tv: Back from a page opened by its address enters the page above at its first thing, in view", from_link)

    def reads():
        tv.evaluate("(h) => { location.hash = h; }", f"#/jf/read/{data.BOOK}")
        tv.wait_for_selector("#rPage iframe", timeout=30000)
        tv.wait_for_function("document.querySelector('#rAt').textContent.endsWith('%')", timeout=30000)
        at = lambda: tv.inner_text("#rAt")  # noqa: E731
        tv.evaluate("tvDimAfter = 1200; tvIdleAfter = 2500; tvAwake()")
        for k in ["ArrowRight", "ArrowRight", "ArrowLeft"] * 2:  # 4 s of reading: longer than both
            tv.keyboard.press(k)
            tv.wait_for_timeout(700)
        awake = tv.evaluate("!document.querySelector('#tvIdle') && !document.body.classList.contains('tvdimmed')")
        tv.wait_for_selector("#tvIdle", timeout=8000)
        a = at()
        tv.keyboard.press("ArrowLeft")
        tv.wait_for_timeout(700)
        woke, b = tv.evaluate("!document.querySelector('#tvIdle')"), at()
        tv.keyboard.press("ArrowLeft")
        tv.wait_for_timeout(700)
        c = at()
        tv.keyboard.press("PageDown")
        tv.wait_for_timeout(700)
        d = at()
        tv.evaluate("tvDimAfter = 120e3; tvIdleAfter = 300e3; tvAwake()")
        return awake and woke and a == b != c != d or [awake, woke, a, b, c, d]
    check("tv: turning pages keeps the screen awake; a sleeping screen's arrow wakes it and turns no page", reads)

    def lost(p, how, code, form):
        p.evaluate(f"location.hash = '#/jf/play/{data.FILM}'")
        p.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000)
        p.evaluate("window.film = document.querySelector('#jfVideo')")
        if p is phone:
            p.evaluate("sheet({ title: 'Something open', items: [] })")
        how()
        p.wait_for_selector(form, timeout=40000)
        p.wait_for_timeout(300)
        p.screenshot(path=str(OUT / f"lost-{code}.png"))
        return p.evaluate("film.paused && !document.querySelector('dialog[open]') && document.querySelector('#dock').hidden") or p.evaluate("[film.paused, document.querySelectorAll('dialog[open]').length]")
    check("tv: unpaired while a film plays, the film stops", lambda: lost(tv, lambda: phone.evaluate("(async () => { const { tvs } = await api('/api/tv'); for (const x of tvs) await del(`/api/tv/${x.id}`); })()"), "tv", "#tvCode"))

    def out():
        phone.context.clear_cookies()
        phone.evaluate("api('/api/me').catch(() => {}); api('/api/me').catch(() => {})")
    check("phone: signed out while a film plays, the film stops and nothing lies over the form", lambda: lost(phone, out, "phone", "#gateForm"))

    def locked():
        look.sign_in(phone, base)
        phone.evaluate("location.hash = '#/jf'")
        phone.wait_for_selector("#view .jcard", timeout=15000)
        phone.evaluate("(a) => api(`/api/jf/item/${a}`).then((x) => dockPlay(x.tracks.map((s) => dockItem(s, x)), 1, false))", data.ALBUM)
        phone.wait_for_function("!dock.audio.paused && dock.audio.currentTime > 0", timeout=10000)
        phone.route(re.compile(r"/api/me$"), lambda r: r.fulfill(status=423, body=json.dumps({"detail": "Parlor is locked"}), content_type="application/json"))
        phone.evaluate("api('/api/me').catch(() => {})")
        phone.wait_for_selector("#unlockForm", timeout=8000)
        phone.wait_for_timeout(200)
        quiet, kept = phone.evaluate("dock.audio.paused"), phone.evaluate("Object.keys(localStorage).some((k) => k.startsWith('parlor:queue:'))")
        return quiet and kept or [quiet, kept]
    check("phone: locked while a song plays, it stops, and the queue is kept", locked)
    browser.close()

print("page errors:", errors or "none")
bad = [k for k, v in checks.items() if v is not True] + errors
print("RESULT:", f"FAIL: {len(bad)}" if bad else "ok", f" {len(checks)} checks; {OUT}")
stop()
look.finish(1 if bad else 0)
