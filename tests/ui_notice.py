"""What an admin sees after something deleted a file of the database under Parlor (wal.py), in a real browser: one sentence that
stays until it is read, on a phone and on a computer; and when Parlor stopped using its database, every page says so.
   python tests/ui_notice.py [folder for pictures, its full path]   (needs Playwright and its Chromium)"""
import json
import socket
import sys
import threading
import time
from pathlib import Path

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import auth
import core
import uvicorn
import vault
import wal
from playwright.sync_api import sync_playwright

PASSWORD = "Ui-notice-pass-42!"  # pragma: allowlist secret (made up)
core.db()
auth.create_user("keeper", PASSWORD, True)
auth.create_user("guest", PASSWORD, False)
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    PORT = s.getsockname()[1]
server = uvicorn.Server(uvicorn.Config(env.yeerr.app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
while not server.started:
    time.sleep(0.1)
BASE = f"http://127.0.0.1:{PORT}"
SHELL = next(iter(sorted(Path.home().glob(".cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))), None)
PICS = Path(sys.argv[1]) if len(sys.argv) > 1 else None
errors, checks = [], {}


def sign_in(b, name, size):
    page = b.new_page(viewport=size)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE + "/")
    page.wait_for_selector("#gateForm")
    page.fill("#gName", name)
    page.fill("#gPw", PASSWORD)
    page.click("#gateForm .primary")
    page.wait_for_selector("#gateForm", state="detached", timeout=30000)
    page.wait_for_function("ME && ME.name")
    page.wait_for_timeout(800)
    return page


def fits(page):
    box, size = page.locator("#noticeBar").bounding_box(), page.viewport_size
    return box["x"] >= 0 and box["x"] + box["width"] <= size["width"] and box["y"] >= 0 and box["y"] + box["height"] <= size["height"]


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(SHELL) if SHELL else None)
    for what in ("saved", "mixed", "replaced", "often"):
        vault.write(core.DATA / wal.NOTICE, json.dumps({"at": time.time(), "what": what, "folders": ["recover-20260301-053300"], "times": []}).encode())
        for kind, size in (("phone", {"width": 390, "height": 844}), ("computer", {"width": 1280, "height": 800})):
            page = sign_in(b, "keeper", size)
            checks[f"{kind}, {what}: the sentence is there and fits"] = page.locator("#noticeBar").is_visible() and fits(page)
            if PICS:
                page.screenshot(path=str(PICS / f"notice-{kind}-{what}.png"))
            page.close()
    page = sign_in(b, "guest", {"width": 1280, "height": 800})
    checks["a member isn't told"] = page.locator("#noticeBar").count() == 0
    page.close()
    page = sign_in(b, "keeper", {"width": 1280, "height": 800})
    page.click("#noticeBar button")
    page.wait_for_selector("#noticeBar", state="detached")
    page.reload()
    page.wait_for_function("ME && ME.name")
    checks["read once, it is gone for good"] = page.locator("#noticeBar").count() == 0
    wal.stopped = wal.STOPPED["mixed"]
    page.reload()
    page.wait_for_selector("#gate .again")
    checks["a stopped Parlor says why"] = "stopped using its database" in page.inner_text("#gate")
    if PICS:
        page.screenshot(path=str(PICS / "stopped.png"))
    b.close()

checks["no script errors"] = not errors
for k, v in checks.items():
    print(("  ✓ " if v else "  ✗ ") + k)
print(errors[:3])
sys.exit(not all(checks.values()))
