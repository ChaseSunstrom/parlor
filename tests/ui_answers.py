"""What the page's api() makes of Parlor's answers, in a real browser: an ok answer cut short (its JSON broken off, or
the connection dropped mid-body) is an error that says so, never an empty {} that looks like data, so a caller's own
catch takes it (the TV Home's shelves once got {} for a list and broke); a whole answer, an empty 204 and a non-JSON
answer still read as before.
   python tests/ui_answers.py   (needs Playwright and its Chromium)"""
import socket
import sys
import threading
import time
from pathlib import Path

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import auth
import core
import uvicorn
from playwright.sync_api import sync_playwright

PASSWORD = "Ui-answers-pass-42!"  # pragma: allowlist secret (made up)
core.db()
auth.create_user("answers", PASSWORD, False)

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
JSON = {"content-type": "application/json"}


def answers(route):
    name = route.request.url.rsplit("/", 1)[1]
    if name == "cut":  # a list broken off part way
        return route.fulfill(status=200, headers=JSON, body='[{"id": "a1", "name": "Harbour')
    if name == "whole":
        return route.fulfill(status=200, headers=JSON, body='[{"id": "a1"}]')
    if name == "empty":
        return route.fulfill(status=204, body="")
    if name == "text":
        return route.fulfill(status=200, headers={"content-type": "text/plain"}, body="ok")
    if name == "dropped":
        return route.abort("connectionreset")
    return route.continue_()


# each answer as the page sees it: [what it gave, or the error's message]
ASK = """async (name) => { try { return ['gave', await api('/api/test/' + name)]; } catch (e) { return ['threw', e.message, !!e.offline]; } }"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(SHELL) if SHELL else None)
    page = b.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE + "/")
    page.wait_for_selector("#gateForm")
    page.fill("#gName", "answers")
    page.fill("#gPw", PASSWORD)
    page.click("#gateForm .primary")
    page.wait_for_selector("#gateForm", state="detached", timeout=30000)
    page.route("**/api/test/*", answers)
    got = {n: page.evaluate(ASK, n) for n in ("cut", "whole", "empty", "text", "dropped")}
    print(got)
    checks["an ok answer cut short is an error that says so, not {}"] = got["cut"][0] == "threw" and "cut short" in got["cut"][1]
    checks["a whole answer reads as before"] = got["whole"] == ["gave", [{"id": "a1"}]]
    checks["an empty 204 and a non-JSON answer still give {}"] = got["empty"] == ["gave", {}] and got["text"] == ["gave", {}]
    checks["a dropped connection is still 'can't reach Parlor' (offline)"] = got["dropped"][0] == "threw" and got["dropped"][2]
    page.unroute("**/api/test/*")
    b.close()

for k, v in checks.items():
    print(("  ✓ " if v else "  ✗ ") + k)
print("page errors:", errors or "none")
ok = len(checks) == 4 and all(checks.values()) and not errors
print("RESULT:", "ok" if ok else "FAIL")
server.should_exit = True
sys.exit(0 if ok else 1)
