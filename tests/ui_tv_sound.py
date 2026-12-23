"""Sound on a TV whose browser holds sound back until a key is pressed on the TV itself (a TV's own browser, or a kiosk
started without --autoplay-policy=no-user-gesture-required), in a real browser with that policy: an album sent from
the phone is held back, the TV and the remote say why, and the first key pressed on the TV's own remote, any but Back,
starts it with sound (unmuted, at the TV's volume) instead of doing what that key does; from then on the phone's
presses play with sound at once. Screenshots:
   python tests/ui_tv_sound.py [OUT_DIR]   (needs Playwright, its Chromium and ffmpeg)"""
import base64
import socket
import subprocess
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

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="ui-tv-sound-"))
OUT.mkdir(parents=True, exist_ok=True)
PASSWORD = "Ui-tv-sound-42!"  # pragma: allowlist secret (made up)
core.db()
auth.create_user("family", PASSWORD, True)
folder = Path.cwd() / "The Gulls" / "Harbor"
folder.mkdir(parents=True, exist_ok=True)
for n, (title, hz) in enumerate([("Dawn", 330), ("Gale", 440)], 1):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency={hz}:duration=30", "-metadata", f"title={title}",
                    "-metadata", "artist=The Gulls", "-metadata", "album_artist=The Gulls", "-metadata", "album=Harbor", "-metadata", f"track={n}",
                    "-c:a", "libmp3lame", "-b:a", "96k", str(folder / f"{n:02d} - {title}.mp3")], check=True)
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
SOUND = "!dock.audio.paused && dock.audio.currentTime > 0.3 && !dock.audio.muted && dock.audio.volume > 0"


def signed_in_phone(b):
    ctx = b.new_context(viewport={"width": 390, "height": 844}, color_scheme="dark", is_mobile=True, has_touch=True)
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(f"phone: {e}"))
    p.goto(BASE + "/")
    p.wait_for_selector("#gateForm")
    p.fill("#gName", "family")
    p.fill("#gPw", PASSWORD)
    p.click("#gateForm .primary")
    p.wait_for_selector("#gateForm", state="detached", timeout=30000)
    return p


def album_on_tv(phone):
    phone.goto(BASE + "/#/library/The%20Gulls/Harbor")
    phone.wait_for_selector(".hero [data-local-more]", timeout=30000)
    phone.wait_for_function("tvKnown.length > 0", timeout=30000)  # On TV is offered once the phone knows its TVs
    phone.click(".hero [data-local-more]")
    phone.click("#queueMenu [data-qm=tv]")


try:
    with sync_playwright() as pw:
        # a TV's own browser: sound only after a key is pressed on the TV
        b = pw.chromium.launch(executable_path=str(SHELL) if SHELL else None, args=["--autoplay-policy=document-user-activation-required"])
        screen = b.new_context(viewport={"width": 1920, "height": 1080}, color_scheme="dark").new_page()
        screen.on("pageerror", lambda e: errors.append(f"tv: {e}"))
        screen.goto(BASE + "/tv")
        screen.wait_for_selector("#tvCode", timeout=30000)
        code = screen.inner_text("#tvCode").replace("\n", "").replace(" ", "")
        phone = signed_in_phone(b)
        phone.goto(BASE + "/#/tvs")
        phone.click("#tvAddOpen")
        phone.fill("#tvAddCode", code.lower())
        phone.click("#tvAdd .primary")
        phone.fill("#tvAddName", "Living room")  # a code no TV that is on shows: a new one, so its name is asked
        phone.click("#tvAdd .primary")
        screen.wait_for_selector("#tvCode", state="detached", timeout=30000)
        screen.wait_for_function("typeof tvMe !== 'undefined' && tvMe && document.body.classList.contains('tv')", timeout=30000)
        screen.reload()  # a page nobody has pressed a key on (the test's own calls on the TV count as presses)
        tid = phone.evaluate("fetch('/api/tv').then(r => r.json()).then(r => r.tvs[0].id)")
        phone.goto(BASE + f"/#/tvs/{tid}")
        phone.wait_for_function("document.querySelector('#rStatus')?.textContent.startsWith('On')", timeout=30000)
        album_on_tv(phone)
        phone.goto(BASE + f"/#/tvs/{tid}")
        phone.wait_for_function("remote.tv?.state?.blocked === true", timeout=20000)
        said = phone.evaluate("!byId('rWarn').hidden && byId('rWarn').textContent")
        screen.wait_for_selector("#tvAsk", timeout=25000)
        screen.screenshot(path=str(OUT / "tv-held-back.png"))
        checks["held back, the TV says Press OK to play and the remote says why"] = bool(said) and "key is pressed on the TV" in said
        screen.keyboard.press("ArrowRight")  # not OK: any key on the TV's own remote
        screen.wait_for_function(SOUND, timeout=25000)
        checks["the first key pressed on the TV, whichever, starts it with sound"] = screen.evaluate("!document.querySelector('#tvAsk') && dock.queue[dock.at].title === 'Dawn'")
        phone.wait_for_function("remote.tv.state.playing && !remote.tv.state.blocked", timeout=25000)
        checks["the remote stops warning once it plays"] = phone.evaluate("byId('rWarn').hidden")
        phone.click("#rToggle")  # pause from the phone, then play again from it: no key on the TV this time
        screen.wait_for_function("dock.audio.paused", timeout=25000)
        phone.wait_for_function("!remote.tv.state.playing", timeout=25000)
        phone.click("#rToggle")
        screen.wait_for_function(SOUND, timeout=25000)
        checks["after that one key, the phone's presses play with sound at once"] = not screen.evaluate("!!document.querySelector('#tvAsk')")
        # a film with sound, after that one key: heard (unmuted, at the TV's volume, its sound decoded)
        film = OUT / "film.mp4"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=20:size=320x180:rate=24", "-f", "lavfi", "-i", "sine=frequency=330:duration=20",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", "-shortest", str(film)], check=True)
        screen.evaluate("""async (data) => { dock.audio.pause(); const b = await (await fetch('data:video/mp4;base64,' + data)).blob();
          document.querySelector('#view').insertAdjacentHTML('beforeend', '<video id="film" style="position:fixed;left:0;top:0;z-index:99;width:320px;height:180px"></video>');
          const v = document.querySelector('#film'); v.src = URL.createObjectURL(b); v.play().catch(() => {}); }""", base64.b64encode(film.read_bytes()).decode())
        screen.wait_for_function("(() => { const v = document.querySelector('#film'); return v && !v.paused && v.currentTime > 1 && !v.muted && v.volume > 0 && v.webkitAudioDecodedByteCount > 0; })()", timeout=25000)
        checks["a film with sound plays heard on the TV: unmuted, at its volume, its sound decoded"] = not screen.evaluate("!!document.querySelector('#tvAsk')")
        screen.evaluate("document.querySelector('#film').remove()")
        # nothing heard while the picture plays (here a film with no sound track; on a real TV, one its browser can't decode): the remote says so
        silent = OUT / "mute.mp4"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=20:size=320x180:rate=24", 
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", str(silent)], check=True)
        data = base64.b64encode(silent.read_bytes()).decode()  # from the page itself: no request for a service worker to answer
        screen.evaluate("""async (data) => { dock.audio.pause(); const b = await (await fetch('data:video/mp4;base64,' + data)).blob();
          document.querySelector('#view').insertAdjacentHTML('beforeend', '<video id="mute" style="position:fixed;left:0;top:0;z-index:99;width:320px;height:180px"></video>');
          const v = document.querySelector('#mute'); v.src = URL.createObjectURL(b); v.play().catch(() => {}); }""", data)
        phone.wait_for_function("remote.tv.state.silent === true", timeout=20000)
        checks["a film playing with no sound decoded: the remote says it plays without sound, and why"] = "plays this without sound" in phone.inner_text("#rWarn")
        b.close()
finally:
    server.should_exit = True
for k, v in checks.items():
    print(f"  {'✓' if v is True else '✗'} {k}")
print("page errors:", errors or "none")
print("screenshots:", ", ".join(sorted(x.name for x in OUT.glob("*.png"))), "in", OUT)
ok = len(checks) == 6 and all(v is True for v in checks.values()) and not errors
print("RESULT:", "ok" if ok else f"FAIL: {[k for k, v in checks.items() if v is not True]} {errors or ''} {len(checks)} checks")
sys.exit(0 if ok else 1)
