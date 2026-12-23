"""Getting Parlor's Android app in a real browser: on an Android phone, Settings → This device leads with the APK's
download (the file Android installs), and the browser's web-app install is only a second choice after it; a computer's
browser keeps the web install first and offers the APK as a link. The download is the APK, with its type and name.
   python tests/ui_apk.py [OUT_DIR]   (needs Playwright and its Chromium)"""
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
import uvicorn
from playwright.sync_api import sync_playwright

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="ui-apk-"))
OUT.mkdir(parents=True, exist_ok=True)
PASSWORD = "Ui-apk-pass-42!"  # pragma: allowlist secret (made up)
APK = b"PK\x03\x04" + bytes(range(256)) * 40  # not a real APK: the route only serves the bytes
ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
core.db()
auth.create_user("phoneuser", PASSWORD, False)
(core.DATA / "apps").mkdir(exist_ok=True)
(core.DATA / "apps" / "parlor.apk").write_bytes(APK)
(core.DATA / "apps" / "parlor.json").write_text(json.dumps({"version": "2026.12.08-abc1234", "code": 1796700000}))

with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    PORT = s.getsockname()[1]
server = uvicorn.Server(uvicorn.Config(env.yeerr.app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started:
    time.sleep(0.1)
BASE = f"http://127.0.0.1:{PORT}"
SHELL = next(iter(sorted(Path.home().glob(".cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))), None)
errors, checks = [], {}
# the browser offers its web-app install (a headless browser never does by itself)
OFFER = """() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.webInstall = true; };
  e.userChoice = Promise.resolve({ outcome: 'dismissed' }); dispatchEvent(e); }"""
# the This device panel's buttons and links, in order: [text, primary?, download name]
ACTIONS = """() => [...document.querySelectorAll('#devicePanel a, #devicePanel button')].filter((e) => e.offsetParent)
  .map((e) => [e.textContent.trim(), e.classList.contains('primary'), e.getAttribute('download')])"""


def device(ctx, name):
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
    page.goto(BASE + "/")
    page.wait_for_selector("#gateForm")
    page.fill("#gName", "phoneuser")
    page.fill("#gPw", PASSWORD)
    page.click("#gateForm .primary")
    page.wait_for_selector("#gateForm", state="detached", timeout=30000)
    page.goto(BASE + "/#/settings/device")
    page.wait_for_selector("#devicePanel #deviceText", timeout=30000)
    page.evaluate(OFFER)
    page.wait_for_selector("#installApp", timeout=10000)
    page.wait_for_selector("#appDl a[href$='.apk']", timeout=10000)
    page.wait_for_timeout(300)
    page.locator("#devicePanel").scroll_into_view_if_needed()
    page.screenshot(path=str(OUT / f"this-device-{name}.png"))
    return page


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(SHELL) if SHELL else None)
    phone = device(b.new_context(viewport={"width": 390, "height": 844}, user_agent=ANDROID, is_mobile=True, has_touch=True, color_scheme="dark", accept_downloads=True), "phone")
    acts = phone.evaluate(ACTIONS)
    print("phone:", acts)
    first = next((a for a in acts if a[1]), None)
    checks["on an Android phone the first, main button downloads the APK"] = bool(first) and first[2] == "parlor.apk" and acts.index(first) == 0
    web = next((a for a in acts if "web" in a[0].lower()), None)
    checks["the web install is a second choice after it, said to be the web version"] = bool(web) and not web[1] and acts.index(web) > acts.index(first or acts[0])
    with phone.expect_download(timeout=15000) as got:
        phone.click("#devicePanel a[download='parlor.apk']")
    dl = got.value
    body = Path(dl.path()).read_bytes()
    head = phone.request.get(BASE + "/api/app/android.apk").headers
    print("download:", dl.suggested_filename, len(body), head.get("content-type"), head.get("content-disposition"))
    checks["the download is the APK, as an Android package named parlor.apk"] = (dl.suggested_filename == "parlor.apk" and body == APK
                                                                                and head.get("content-type") == "application/vnd.android.package-archive"
                                                                                and head.get("content-disposition", "").startswith("attachment") and 'filename="parlor.apk"' in head.get("content-disposition", ""))
    checks["no sideways scroll at phone width"] = phone.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    desk = device(b.new_context(viewport={"width": 1366, "height": 900}, color_scheme="light"), "desk")
    acts = desk.evaluate(ACTIONS)
    print("desk:", acts)
    checks["a computer's browser keeps the web install first and the APK as a link"] = (bool(acts) and acts[0][0].endswith("Install Parlor") and acts[0][1]
                                                                                        and any(a[2] == "parlor.apk" and not a[1] for a in acts))
    b.close()

for k, v in checks.items():
    print(("  ✓ " if v else "  ✗ ") + k)
print("page errors:", errors or "none")
ok = len(checks) == 5 and all(checks.values()) and not errors
print("RESULT:", "ok" if ok else "FAIL", f"(screens in {OUT})")
server.should_exit = True
sys.exit(0 if ok else 1)
