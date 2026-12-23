"""Back finds a page as it was left, in a real browser on look.py's made-up household: how far down a long list, how far along a row, on a TV
the card the focus was on; a list's order is no page in the history; emptying the search box goes back; Undo puts a title back on Continue
watching; Left on a TV goes to the section you're in and Right back to where you were.
   cd app && ../.venv/bin/python ../tests/ui_back.py [OUT_DIR]"""
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.argv.append(tempfile.mkdtemp(prefix="ui-back-"))  # look.py writes where its first argument says
OUT = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(HERE))
import look  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

checks, errors = {}, []
base, shell, stop = look.start()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(shell) if shell else None)
    p = look.screen(browser, "phone", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    look.sign_in(p, base)
    p.goto(base + "/#/jf/movies")
    p.wait_for_selector(".jgrid .card")
    while p.locator(".jgrid .card").count() < 180:
        p.evaluate("scrollTo(0, document.body.scrollHeight)")
        p.wait_for_timeout(250)
    p.locator(".jgrid .card").nth(130).scroll_into_view_if_needed()
    p.wait_for_timeout(300)
    was, name = p.evaluate("scrollY"), p.locator(".jgrid .card .t").nth(130).inner_text()
    p.locator(".jgrid .card-a").nth(130).tap()
    p.wait_for_selector(".hero.detail")
    p.click("#back")
    p.wait_for_selector(".jgrid .card")
    p.wait_for_timeout(1500)
    print("list:", was, "->", p.evaluate("scrollY"), name)
    checks["Back in a long list: the same film where it was"] = abs(p.evaluate("scrollY") - was) < 3 and p.locator(".jgrid .card").nth(130).is_visible()
    depth = p.evaluate("history.length")
    for order in ("Recently added", "Year"):  # under a finger the list's order is a sheet
        p.locator("[data-pick][aria-label^=Sort]").tap()
        p.locator(f"dialog.sheet[open] button:has-text('{order}')").tap()
        p.wait_for_timeout(700)
    checks["an order tried is no page in the history"] = p.evaluate("history.length") == depth and "/jf/movies/" in p.url

    p.goto(base + "/#/jf")
    p.wait_for_selector(".jstrip .card")
    p.wait_for_timeout(600)
    p.evaluate("document.querySelectorAll('.jstrip')[2].scrollLeft = 600")
    p.evaluate("scrollTo(0, 500)")
    p.wait_for_timeout(200)
    p.evaluate("document.querySelectorAll('.jstrip')[2].querySelectorAll('.card-a')[5].click()")
    p.wait_for_selector(".hero.detail")
    p.click("#back")
    p.wait_for_selector(".jstrip .card")
    p.wait_for_timeout(1200)
    at = p.evaluate("[scrollY, document.querySelectorAll('.jstrip')[2].scrollLeft]")
    print("row:", at)
    checks["and a row stands where it was"] = abs(at[0] - 500) < 3 and abs(at[1] - 600) < 60  # it snaps to a card

    p.evaluate("scrollTo(0, 0)")
    p.click("#openSearch")
    p.keyboard.type("night", delay=30)
    p.wait_for_url("**/search/**")
    p.wait_for_timeout(500)
    p.fill("#searchForm input", "")
    p.wait_for_function("location.hash === '#/jf'", timeout=5000)
    p.wait_for_selector(".jstrip .card")
    checks["emptying the box goes back, still in the box"] = p.evaluate("document.activeElement.closest('#searchForm') !== null")
    p.click("#closeSearch")

    p.wait_for_timeout(600)
    first = p.locator(".jstrip .card .t").first.inner_text()
    p.locator("[data-card-more]").first.click()
    p.screenshot(path=str(OUT / "more.png"))
    p.click("dialog.sheet >> text=Remove from Continue watching")
    p.wait_for_selector(".toast.show button:not([hidden])")
    gone = p.locator(".jstrip .card .t").first.inner_text() != first
    p.screenshot(path=str(OUT / "undo.png"))
    p.click(".toast button")
    p.wait_for_timeout(500)
    item = p.evaluate("(id) => api(`/api/jf/item/${id}`)", p.locator(".jstrip .card .card-a").first.get_attribute("href").split("/")[3])
    print("its place at the server:", item.get("position"))
    checks["a title taken off Continue watching comes back with Undo, its place too"] = bool(item.get("position")) and gone and p.locator(".jstrip .card .t").first.inner_text() == first

    t = look.screen(browser, "tv", errors, viewport={"width": 1920, "height": 1080})
    look.pair(p, t, base)
    p.context.close()
    t.goto(base + "/tv#/jf")
    t.wait_for_selector(".jstrip .card")
    t.wait_for_timeout(1200)

    def press(*keys):
        for k in keys:
            t.keyboard.press(k)
            t.wait_for_timeout(120)

    spot = "[document.activeElement.getAttribute('href'), Math.round(document.activeElement.getBoundingClientRect().top)]"
    press("ArrowDown", "ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight")
    left = t.evaluate(spot)
    press("Enter")
    t.wait_for_selector(".hero.detail, .player")
    t.wait_for_timeout(500)
    t.evaluate("tvBack()")
    t.wait_for_selector(".jstrip .card")
    t.wait_for_timeout(1500)
    print("tv:", left, "->", t.evaluate(spot))
    checks["a TV's Back: the focus on the same card, at the same height"] = t.evaluate(spot)[0] == left[0] and abs(t.evaluate(spot)[1] - left[1]) < 6
    press(*["ArrowLeft"] * 8)
    menu = t.evaluate("!!document.activeElement.closest('#side .side-group.on')")
    press("ArrowRight")
    print("left:", menu, t.evaluate(spot), t.evaluate("!!tvLeft"))
    checks["Left goes to the menu's own section, Right back to the row"] = bool(menu) and t.evaluate("!!document.activeElement.closest('.jstrip')")
    t.screenshot(path=str(OUT / "tv-back.png"))
    browser.close()

for k, ok in checks.items():
    print("  ✓" if ok else "  ✗", k)
print("page errors:", errors or "none")
bad = [k for k, ok in checks.items() if not ok] + errors
print("RESULT:", f"FAIL: {bad}" if bad else "ok", f" {len(checks)} checks; {OUT}")
stop()
look.finish(1 if bad else 0)
