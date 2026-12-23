"""The TV's pages in older engines (an LG set's: Chromium 87 = webOS 22, 108 = webOS 24), on look.py's made-up household: one sheet an engine.
   cd app && ../.venv/bin/python ../tests/old_tv.py ENGINES OUT [87 108]
ENGINES holds a folder a version: c87/chrome-linux/chrome and so on (Chromium's own snapshot builds; Playwright is too new to drive them, so this
speaks to each over its own debugging port, a free one it takes itself). js/old.js is what this proves: says what each lacks, any script error, and any
picture's box that has no height, the wrong shape or its picture beside it. What the pages ask of the outside is answered by look_data.py here too
(Fetch.requestPaused), so nothing of the real YouTube, Twitch, Steam or Open Library is in the pictures, and nothing leaves this machine."""
import base64
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
if len(sys.argv) < 3:
    sys.exit(__doc__)
ENGINES, OUT, versions = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), sys.argv[3:] or ["87", "108"]
sys.argv[1:] = [str(OUT)]
sys.path.insert(0, str(HERE))
import look  # noqa: E402
import requests  # noqa: E402
from PIL import Image  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from websockets.sync.client import connect  # noqa: E402

PAGES = [("home", "#/"), ("library", "#/jf"), ("films", "#/jf/movies"), ("film", f"#/jf/item/{look.F}"), ("album", f"#/jf/item/{look.data.hid(0x6000)}"), ("episode", f"#/jf/item/{look.S}"), ("albums", "#/jf/music"),
         ("library-foot", "#/jf", "scrollTo(0, 1e6)"), ("home-foot", "#/", "document.querySelector('#view .tvh-row:last-of-type a, #view section:last-of-type a')?.focus(), scrollTo(0, 1e6)"),
         ("watch", "#/yt/home"), ("watch-foot", "#/yt/home", "scrollTo(0, 1e6)"), ("subs", "#/yt/subs"), ("live", "#/live"), ("channel", "#/channel/UC1"), ("twitch", f"#/live/tw/{look.data.live[0]['login']}/about"),
         ("video", "#/watch/lookvid0002"), ("playing", f"#/jf/play/{look.F}"), ("reader", f"#/jf/read/{look.B}"), ("games", "#/games"), ("request", "#/request"), ("sets", "#/sets"),
         ("offline", "#/offline"), ("settings", "#/settings"), ("you", "#/you"), ("search", "#/tvsearch"), ("who", "#/who")]
bad = []
# every picture's box on the page: how high it is for its width, and whether its picture lies in it
BOXES = """(() => { const out = []; for (const b of document.querySelectorAll('.jart, .poster, .vthumb, .cover, .gart, .ethumb, .logotile, .qart, .detail .art')) {
  const r = b.getBoundingClientRect(), name = `${b.parentElement.parentElement.className} > ${b.className}`; if (!r.width || !b.offsetParent || !b.closest('#view')) continue;
  if (r.height < r.width * .25 || r.height > r.width * 1.7) out.push(`${name}: ${Math.round(r.width)} x ${Math.round(r.height)}`);
  for (const i of b.querySelectorAll('img')) { const p = i.getBoundingClientRect(); if (p.height && (Math.abs(p.top - r.top) > 3 || p.bottom > r.bottom + 3 || p.right > r.right + 3)) out.push(`${name}: its picture is ${Math.round(p.top - r.top)} px down`); }
} return [document.querySelectorAll('#view img, #view .noart, #view svg, #view b, #view video').length, [...new Set(out)]]; })()"""


class Asked:
    """a request of the old browser, as look_data.answer() knows it from Playwright"""

    def __init__(self, tv, e):
        self.tv, self.id, self.request = tv, e["requestId"], self
        self.url, self.method, self.resource_type = e["request"]["url"], e["request"]["method"], e["resourceType"].lower()

    def fulfill(self, status=200, body=b"", json=None, content_type="application/json", headers=None):
        body = json_text(json).encode() if json is not None else body.encode() if isinstance(body, str) else body
        self.tv.send("Fetch.fulfillRequest", requestId=self.id, responseCode=status, body=base64.b64encode(body).decode(), responseHeaders=[{"name": k, "value": v} for k, v in {"Content-Type": content_type, **(headers or {})}.items()])

    def continue_(self):
        self.tv.send("Fetch.continueRequest", requestId=self.id)

    def abort(self):
        self.tv.send("Fetch.failRequest", requestId=self.id, errorReason="Failed")


json_text = json.dumps


class Old:
    """one old browser and its page"""

    def __init__(self, version):
        self.version, self.n, self.ws = version, 0, None
        home = Path(tempfile.mkdtemp(prefix=f"old-tv-{version}-"))
        self.p = subprocess.Popen([str(ENGINES / f"c{version}/chrome-linux/chrome"), "--headless", "--no-sandbox", "--disable-gpu", "--no-first-run", f"--user-data-dir={home}", "--remote-debugging-port=0",
                                   "--window-size=1920,1080", "--hide-scrollbars", "--autoplay-policy=no-user-gesture-required", "--remote-allow-origins=*", "about:blank"],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(80):
            try:
                port = int((home / "DevToolsActivePort").read_text().split()[0])  # the free port this browser took: never somebody else's
                tab = next(t for t in requests.get(f"http://127.0.0.1:{port}/json", timeout=2).json() if t["type"] == "page")
                self.ws = connect(tab["webSocketDebuggerUrl"], max_size=None)
                break
            except Exception:
                time.sleep(0.25)
        self.cmd("Runtime.enable")
        self.cmd("Page.enable")
        self.cmd("Fetch.enable", patterns=[{"urlPattern": p} for p in ("https:*", "*/api/*", "*/music/api*")])
        assert f"/{version}." in self.js("navigator.userAgent"), "not the browser this started"

    def send(self, method, **k):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": k}))
        return self.n

    def cmd(self, method, **k):
        n = self.send(method, **k)
        while True:
            r = json.loads(self.ws.recv(timeout=40))
            if r.get("method") == "Runtime.exceptionThrown":
                d = r["params"]["exceptionDetails"]
                bad.append(f"{self.version}: {(d.get('exception', {}).get('description') or d['text'])[:200]}")
            if r.get("method") == "Fetch.requestPaused":
                look.data.answer(Asked(self, r["params"]))
            if r.get("id") == n:
                return r.get("result", {})

    def js(self, c):
        r = self.cmd("Runtime.evaluate", expression=c, awaitPromise=True, returnByValue=True)
        if r.get("exceptionDetails"):
            bad.append(f"{self.version}: this check's own script: {r['exceptionDetails'].get('exception', {}).get('description', '')[:200]}")
        return r.get("result", {}).get("value")

    def wait(self, seconds):
        self.js(f"new Promise((ok) => setTimeout(ok, {int(seconds * 1000)}))")


base, shell, stop = look.start()
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=str(shell) if shell else None)
    phone = look.screen(b, "phone", bad, viewport={"width": 390, "height": 844})
    look.sign_in(phone, base)
    for v in versions:
        tv = Old(v)
        try:
            tv.cmd("Page.navigate", url=base + "/tv")
            code = None
            for _ in range(60):
                time.sleep(0.25)
                code = tv.js("(document.querySelector('#tvCode') || {}).innerText")
                if code:
                    break
            print(v, "lacks:", tv.js("document.documentElement.dataset.old || 'nothing'"), flush=True)
            phone.evaluate("(code) => post('/api/tv/pair', { code, name: 'Old' })", "".join((code or "").split()))
            tv.wait(4)
            tiles = []
            for name, where, *then in PAGES:
                tv.js(f"location.hash = '{where}'")
                tv.wait(2)
                if then:
                    tv.js(then[0])
                    tv.wait(1)
                seen, wrong = tv.js(BOXES)
                bad.extend(f"{v} {name}: {x}" for x in wrong)
                if not seen:
                    bad.append(f"{v} {name}: nothing is on it")
                f = OUT / f"old-{v}-{name}.png"
                f.write_bytes(base64.b64decode(tv.cmd("Page.captureScreenshot", format="png")["data"]))
                tiles.append(Image.open(f).convert("RGB").resize((800, 450)))
            out = Image.new("RGB", (1610, 460 * -(-len(tiles) // 2)), "#7d7f86")
            for i, im in enumerate(tiles):
                out.paste(im, (i % 2 * 810, i // 2 * 460))
            out.save(OUT / f"sheet-old-{v}.jpg", quality=86)
            print("  ", OUT / f"sheet-old-{v}.jpg", flush=True)
        finally:
            tv.p.kill()
    b.close()
for line in dict.fromkeys(bad):
    print("  ✗", line)
print("RESULT:", "FAIL" if bad else "ok")
stop()
look.finish(1 if bad else 0)
