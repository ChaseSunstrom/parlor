"""See all of Parlor at a glance: every page and the states that matter (long names, missing pictures, nothing there, an
error, still loading, a song and a film playing at once), on a phone in five sizes and themes and on a TV, as contact
sheets to look at with your own eyes. The household is made up (look_data.py, look_art.py); nothing leaves this machine.
   cd app && nice ../.venv/bin/python ../tests/look.py [OUT] [--area library,player] [--page film] [--phone | --tv] [--sizes 390-dark,360-dark] [--every]
OUT gets sheet-AREA-SIZE-N.jpg, each page's own PNG under shots/, and numbers.txt: where each phone page's first card
starts, how many things to press are under 44 px, what runs off the side; on a TV what has the focus and how much of the
width is used. --every shoots every size in both themes, and all TV pages at 4K too."""
import json
import os
import re
import shutil
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMP = HERE.parent / ".tmp"
TEMP.mkdir(exist_ok=True)
os.environ.setdefault("TMPDIR", str(TEMP))
os.environ["JF_STANDIN_FILMS"] = "0"
ARGS = sys.argv[1:]
VALUED = ("--area", "--page", "--sizes")
opt = lambda k: [x for x in (ARGS[ARGS.index(k) + 1] if k in ARGS else "").split(",") if x]  # noqa: E731
free = [a for i, a in enumerate(ARGS) if not a.startswith("--") and (i == 0 or ARGS[i - 1] not in VALUED)]
OUT = Path(free[0] if free else TEMP / "look").resolve()
SHOTS = OUT / "shots"
SHOTS.mkdir(parents=True, exist_ok=True)
import yeerr_test_env as env  # noqa: E402  (a throwaway data folder, then the app; it changes the working folder)

import auth  # noqa: E402
import core  # noqa: E402
import games  # noqa: E402
import jf_standin as jfs  # noqa: E402
import look_art as art  # noqa: E402
import look_data as data  # noqa: E402
import uvicorn  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

PASSWORD = "Look-demo-pass-42!"  # pragma: allowlist secret (made up)
SIZES = {"390-dark": (390, 844), "390-light": (390, 844), "360-dark": (360, 740), "412-light": (412, 915), "740-dark": (740, 360)}
if "--every" in ARGS:
    SIZES |= {"360-light": (360, 740), "412-dark": (412, 915), "740-light": (740, 360)}
if opt("--sizes"):
    SIZES = {k: v for k, v in SIZES.items() if k in opt("--sizes")} or sys.exit(f"sizes: {', '.join(SIZES)}")
F, S, A, B = data.FILM, data.SHOW, data.ALBUM, data.BOOK


def has(sel, wait=500):
    """a press on what a page may or may not have yet"""
    return lambda p: (p.locator(sel).first.click(timeout=8000), p.wait_for_timeout(wait)) if p.locator(sel).count() else None


def click(sel, wait=350):
    return lambda p: (p.locator(sel).first.click(timeout=8000), p.wait_for_timeout(wait))


def ev(js, wait=350):
    return lambda p: (p.evaluate(js), p.wait_for_timeout(wait))


def song(p):  # something in the dock, on any page
    p.evaluate("""(a) => api(`/api/jf/item/${a}`).then((x) => dockPlay(x.tracks.map((s) => dockItem(s, x)), 1, false))""", A)
    p.wait_for_timeout(700)


def film_small(p):  # a film left while it plays: small, over the next page, a song's bar under it
    p.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000)
    p.evaluate("location.hash = '#/jf'")
    p.wait_for_selector(".jcard", timeout=15000)
    p.wait_for_timeout(600)


both = lambda *fs: lambda p: [f(p) for f in fs]  # noqa: E731
# area, name, address, what must be there first, then what to do, and the state of the services behind it
PHONE = [
    ("home", "home", "#/", "#hhRows a.tvt", None, "rich"), ("home", "home-nothing", "#/", "main", None, "empty"), ("home", "search", "#/search/night", ":is(.card, .vcard)", None, "rich"),
    ("home", "you", "#/you", ".you-tile", None, "rich"), ("home", "search-box", "#/", "#hhRows a.tvt", click("#openSearch"), "rich"), ("home", "downloads", "#/", "#hhRows a.tvt", ev("setDrawer(true)", 700), "rich"),
    ("library", "library", "#/jf", ".jcard", None, "rich"), ("library", "library-more", "#/jf", ".jcard", click(".card-more", 500), "rich"), ("library", "library-nothing", "#/jf", "main", None, "empty"), ("library", "library-error", "#/jf/movies", "main", None, "error"), ("library", "library-loading", "#/jf/movies", "main", None, "slow"),
    ("library", "films", "#/jf/movies", ".jcard", None, "rich"), ("library", "films-none", "#/jf/movies/SortName/IsFavorite", "main", None, "empty"), ("library", "shows", "#/jf/shows", ".jcard", None, "rich"), ("library", "albums", "#/jf/music", ".jcard", None, "rich"),
    ("library", "books", "#/jf/books", ".jcard", None, "rich"), ("library", "library-search", "#/jf/search/har", ".jcard", None, "rich"), ("library", "games", "#/games", "#g-retro", None, "rich"),
    ("library", "games-steam", "#/games/steam", "main h1", lambda p: p.wait_for_timeout(700), "rich"), ("library", "games-retro", "#/games/retro", "main h1", lambda p: p.wait_for_timeout(700), "rich"), ("library", "games-pc", "#/games/pc", "main h1", lambda p: p.wait_for_timeout(700), "rich"),
    ("detail", "film", f"#/jf/item/{F}", ".primary", None, "rich"), ("detail", "film-plain", f"#/jf/item/{data.PLAIN}", ".primary", None, "rich"), ("detail", "show", f"#/jf/item/{S}", ".primary", None, "rich"), ("detail", "season", f"#/jf/item/{data.SEASON}", ".eps", None, "rich"), ("detail", "episode-more", f"#/jf/item/{data.SEASON}", ".eps", has(".eps .card-more"), "rich"),
    ("detail", "episode", f"#/jf/item/{data.hid(0x5203)}", ".primary", None, "rich"), ("detail", "album", f"#/jf/item/{A}", ".jtracks", song, "rich"), ("detail", "album-menu", f"#/jf/item/{A}", ".jtracks", click("[data-track-more]"), "rich"),
    ("detail", "artist", f"#/jf/item/{data.hid(0x6303)}", ".hero, .detail", None, "rich"), ("detail", "book", f"#/jf/item/{B}", ".primary", None, "rich"),
    ("player", "playing-film", f"#/jf/play/{F}", "#jfVideo", lambda p: p.wait_for_timeout(1500), "rich"), ("player", "playing-episode", f"#/jf/play/{data.hid(0x5203)}", "#jfVideo", lambda p: p.wait_for_timeout(1500), "rich"),
    ("player", "small-film", f"#/jf/play/{F}", "#jfVideo", film_small, "rich"), ("player", "small-film-and-song", f"#/jf/play/{F}", "#jfVideo", both(film_small, song), "rich"), ("player", "song", "#/jf", ".jcard", song, "rich"),
    ("player", "queue", "#/jf", ".jcard", both(song, click("#dockList", 500)), "rich"), ("player", "video", "#/watch/lookvid0002", ".vinfo h1", lambda p: p.wait_for_timeout(700), "rich"), ("player", "reader", f"#/jf/read/{B}", "#rPage iframe", lambda p: p.wait_for_timeout(1500), "rich"),
    ("player", "film-options", f"#/jf/play/{F}", "#jfVideo", both(lambda p: p.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000), has("[data-jf-options]")), "rich"), ("player", "film-ended", f"#/jf/play/{F}", "#jfVideo", both(lambda p: p.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000), ev("jfVideo.dispatchEvent(new Event('ended'))", 900)), "rich"),
    ("player", "video-more", "#/watch/lookvid0002", ".vinfo h1", has("[data-tiles-more]"), "rich"), ("player", "reader-menu", f"#/jf/read/{B}", "#rPage iframe", both(lambda p: p.wait_for_timeout(1200), has("#rMenu")), "rich"),
    ("watch", "watch", "#/yt/home", ":is(.card, .vcard)", None, "rich"), ("watch", "subs", "#/yt/subs", ":is(.card, .vcard)", None, "rich"), ("watch", "subs-none", "#/yt/subs", ".empty-state, .nothing", None, "empty"), ("watch", "live", "#/live", ":is(.card, .vcard)", None, "rich"), ("watch", "twitch", "#/live/tw/panfry", ":is(.vinfo, .detail) h1", None, "rich"),
    ("watch", "channel", "#/channel/UC1", ":is(.card, .vcard)", None, "rich"), ("watch", "video-search", "#/yt/search/bridge", ":is(.card, .vcard)", None, "rich"), ("watch", "history", "#/yt/history", ":is(.card, .vcard)", None, "rich"), ("watch", "saved-videos", "#/yt/downloads", ":is(.card, .vcard)", None, "rich"), ("watch", "channels", "#/yt/channels", ":is(.crows, .lists)", None, "rich"),
    ("watch", "video-download", "#/yt/subs", ":is(.card, .vcard)", click("[data-card-more]"), "rich"), ("watch", "offline", "#/offline", "main h1", None, "rich"),
    ("music", "music", "#/music", ":is(.card, .tile)", None, "rich"), ("music", "music-search", "#/music/search/lamps", ":is(.card, .tile)", None, "rich"), ("music", "spotify-album", "#/album/alb3", ".rows", None, "rich"), ("music", "spotify-artist", "#/artist/art0", ".rows", None, "rich"),
    ("music", "your-music", "#/library", ":is(.card, .tile)", None, "rich"), ("music", "your-music-none", "#/library", "main h1", None, "empty"), ("music", "your-music-more", "#/library", ":is(.card, .tile)", has("#libMore"), "rich"), ("music", "playlists", "#/playlists", ".lists", None, "rich"),
    ("request", "request", "#/request", "#ask-books .pcard", None, "rich"), ("request", "request-search", "#/request/search/lantern", ".pcard", None, "rich"), ("request", "ask-films", "#/media", ".pstrip .pcard", None, "rich"), ("request", "ask-film", "#/movie/1001", ".people", None, "rich"),
    ("request", "ask-show", "#/tv/1002", ".seasons", None, "rich"), ("request", "person", "#/person/50", ".pcard", None, "rich"), ("request", "ask-games", "#/gamereq", ".pcard", None, "rich"), ("request", "ask-game", "#/gamereq/game/703", ".primary", None, "rich"),
    ("request", "ask-books", "#/bookreq", ".pcard", None, "rich"), ("request", "ask-book", "#/bookreq/book/OL4W", ".primary", None, "rich"), ("request", "ask-music", "#/lidarr/lamps", ":is(.card, .tile, #lidarrOut li)", None, "rich"), ("request", "requests", "#/requests", "#musicReqs li", None, "rich"),
    ("request", "requests-none", "#/requests", "main h1", None, "empty"), ("request", "requests-mine", "#/requests/mine", "main h1", lambda p: p.wait_for_timeout(700), "rich"), ("request", "ask-music-start", "#/lidarr", "main h1", lambda p: p.wait_for_timeout(700), "rich"), ("request", "ask-films-more", "#/media/more/movies", ".pcard", None, "rich"), ("request", "collections", "#/sets", ".pcard", None, "rich"), ("request", "collection", "#/set/collection/100", "#setGrid .pcard", None, "rich"),
    ("request", "collection-ask", "#/set/collection/100", "#setGrid .pcard", click("#askAll", 600), "rich"), ("request", "torrents", "#/torrents", ".job", None, "rich"), ("request", "request-error", "#/request", "main h1", lambda p: p.wait_for_timeout(600), "error"),
    ("remote", "tvs", "#/tvs", ":is(.tvrows, .tvlist)", None, "rich"), ("remote", "tvs-add", "#/tvs", ":is(.tvrows, .tvlist)", has("#tvAddOpen"), "rich"), ("remote", "remote", "#/remote", "#rPad", lambda p: p.wait_for_timeout(1200), "rich"), ("remote", "remote-playing", "#/remote", "#rPad", "cast", "rich"), ("remote", "remote-find", "#/remote", "#rPad", lambda p: (has("#rFindOpen")(p), p.fill("#rText", "har"), p.wait_for_timeout(900)), "rich"), ("remote", "remote-more", "#/remote", "#rPad", has("#rMoreOpen"), "rich"),
    ("remote", "tv-bar", "#/jf", ".jcard", lambda p: p.wait_for_timeout(900), "rich"),
    ("settings", "settings", "#/settings", ":is(.setrow, #setServer)", lambda p: p.wait_for_timeout(500), "rich"), ("settings", "settings-people", "#/settings/people", ".prow", None, "rich"), ("settings", "settings-person", "#/settings/people/2", "#personForm", None, "rich"), ("settings", "settings-tvs", "#/settings/tvs", "#setTvs .panel", None, "rich"),
    ("settings", "sign-in", "", "#gateForm", None, "gate"),
]


def keys(*ks, wait=320):
    return lambda p: [(p.keyboard.press(k), p.wait_for_timeout(wait)) for k in ks]


R, L, D, U, OK = "ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Enter"
menu = lambda p: (p.evaluate("document.querySelector('#side .on a').focus()"), p.wait_for_timeout(500))  # noqa: E731
TVS = [
    ("home", "home", "#/", "#tvhStack a.tvt", None, "rich"), ("home", "home-down", "#/", "#tvhStack a.tvt", keys(D, D, R, R), "rich"), ("home", "home-menu", "#/", "#tvhStack a.tvt", menu, "rich"), ("home", "home-nothing", "#/", "#tvhHero h1", None, "empty"),
    ("home", "search-empty", "#/tvsearch", "#tvq", None, "rich"), ("home", "search", "#/tvsearch/har", "#tvFound .jcard", keys(R, R, R, R, R, R), "rich"), ("home", "search-all", "#/search/night", ":is(.card, .vcard)", None, "rich"), ("home", "you", "#/you", ".you-tile", None, "rich"), ("home", "idle", "#/", "#tvhStack a.tvt", ev("tvIdle()", 3200), "rich"),
    ("library", "library", "#/jf", ".jcard", None, "rich"), ("library", "library-menu", "#/jf", ".jcard", menu, "rich"), ("library", "library-down", "#/jf", ".jcard", keys(D, D, R, R, R), "rich"), ("library", "library-error", "#/jf/movies", "main", None, "error"), ("library", "library-loading", "#/jf/movies", "main", None, "slow"), ("library", "library-nothing", "#/jf", "main", None, "empty"),
    ("library", "films", "#/jf/movies", ".jcard", None, "rich"), ("library", "films-down", "#/jf/movies", ".jcard", keys(D, D, D, R, R), "rich"), ("library", "shows", "#/jf/shows", ".jcard", keys(D, D), "rich"), ("library", "albums", "#/jf/music", ".jcard", keys(D, D), "rich"), ("library", "books", "#/jf/books", ".jcard", keys(D, D), "rich"), ("library", "games", "#/games", "#g-retro", None, "rich"),
    ("detail", "film", f"#/jf/item/{F}", ".primary", None, "rich"), ("detail", "film-menu", f"#/jf/item/{F}", ".primary", menu, "rich"), ("detail", "film-down", f"#/jf/item/{F}", ".primary", keys(D, D, D), "rich"), ("detail", "film-plain", f"#/jf/item/{data.PLAIN}", ".primary", None, "rich"), ("detail", "show", f"#/jf/item/{S}", ".primary", None, "rich"), ("detail", "season", f"#/jf/item/{data.SEASON}", ".eps", keys(D, D), "rich"),
    ("detail", "album", f"#/jf/item/{A}", ".jtracks", None, "rich"), ("detail", "album-song", f"#/jf/item/{A}", ".jtracks", both(song, keys(D, D, D)), "rich"), ("detail", "artist", f"#/jf/item/{data.hid(0x6303)}", ".jcard", None, "rich"), ("detail", "book", f"#/jf/item/{B}", ".primary", None, "rich"),
    ("player", "playing", f"#/jf/play/{F}", "#jfVideo", both(lambda p: p.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000), keys(U)), "rich"), ("player", "paused", f"#/jf/play/{F}", "#jfVideo", both(lambda p: p.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000), keys(OK)), "rich"),
    ("player", "options", f"#/jf/play/{F}", "#jfVideo", both(lambda p: p.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000), keys(D)), "rich"), ("player", "song", "#/jf", ".jcard", song, "rich"), ("player", "video", "#/watch/lookvid0002", ".vinfo h1", None, "rich"),
    ("watch", "watch", "#/yt/home", ":is(.card, .vcard)", None, "rich"), ("watch", "watch-down", "#/yt/home", ":is(.card, .vcard)", keys(D, D, R), "rich"), ("watch", "subs", "#/yt/subs", ":is(.card, .vcard)", keys(D), "rich"), ("watch", "subs-none", "#/yt/subs", ".empty-state, .nothing", None, "empty"), ("watch", "live", "#/live", ":is(.card, .vcard)", None, "rich"), ("watch", "channel", "#/channel/UC1", ":is(.card, .vcard)", None, "rich"), ("watch", "history", "#/yt/history", ":is(.card, .vcard)", None, "rich"),
    ("music", "music", "#/music", ":is(.card, .tile)", None, "rich"), ("music", "music-down", "#/music", ":is(.card, .tile)", keys(D, D, D), "rich"), ("music", "spotify-album", "#/album/alb3", ".rows", None, "rich"), ("music", "your-music", "#/library", ":is(.card, .tile)", None, "rich"), ("music", "playlists", "#/playlists", ".lists", None, "rich"),
    ("request", "request", "#/request", "#ask-books .pcard", None, "rich"), ("request", "request-down", "#/request", "#ask-books .pcard", keys(D, D, R, R), "rich"), ("request", "ask-films", "#/media", ".pstrip .pcard", None, "rich"), ("request", "ask-film", "#/movie/1001", ".people", None, "rich"), ("request", "ask-show", "#/tv/1002", ".seasons", None, "rich"), ("request", "ask-game", "#/gamereq/game/703", ".primary", None, "rich"),
    ("request", "requests", "#/requests", "#musicReqs li", None, "rich"), ("request", "collections", "#/sets", ".pcard", None, "rich"), ("request", "collection", "#/set/collection/100", "#setGrid .pcard", None, "rich"),
    ("settings", "settings", "#/settings", "main h2", None, "rich"), ("settings", "settings-down", "#/settings", "main h2", keys(D, D, D, D, D), "rich"), ("settings", "add-remote", "#/you", ".you-tile", both(ev("location.hash = '#/tvremote'", 1500), lambda p: p.wait_for_selector("#tvLinkCode", timeout=8000)), "rich"), ("settings", "who", "#/you", ".you-tile", both(ev("location.hash = '#/who'", 1500), lambda p: p.wait_for_selector("#tvWho", timeout=8000)), "rich"), ("settings", "tvs", "#/tvs", "main h1", None, "rich"),
]
AREAS = sorted({x[0] for x in PHONE + TVS})
picked = lambda xs: [x for x in xs if (not opt("--area") or x[0] in opt("--area")) and (not opt("--page") or x[1] in opt("--page"))]  # noqa: E731
PHONE, TVS = ([] if "--tv" in ARGS else picked(PHONE)), ([] if "--phone" in ARGS else picked(TVS))
if not PHONE + TVS:
    sys.exit(f"nothing to shoot: areas are {', '.join(AREAS)}")

MEASURE = """() => {
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.vh, [inert], [hidden]'); };
  const press = [...document.querySelectorAll('a[href], button, select, input:not([type=hidden]), summary')].filter(seen).filter((e) => e.tabIndex >= 0);
  const small = press.filter((e) => { const r = (e.closest('label') || e).getBoundingClientRect(); const s = getComputedStyle(e, '::after'); const grown = s.position === 'absolute' && s.content !== 'none' ? Math.max(parseFloat(s.height) || 0, r.height) : r.height;
    return grown < 43.5 && !(e.tagName === 'A' && getComputedStyle(e).display === 'inline'); });
  const first = [...document.querySelectorAll('.jcard, .vcard, .pcard, .tile, .tvt, .card, .gcard, .row, .panel, .reqs li, .lists li, .you-tile, .job, .eps li, .primary')].filter((e) => seen(e) && document.querySelector('#view').contains(e))[0];
  const f = document.activeElement, fr = f && f !== document.body ? f.getBoundingClientRect() : null;
  const wide = [...document.querySelectorAll('#view *')].filter((e) => seen(e) && (e.tagName === 'IMG' || e.children.length === 0 && e.textContent.trim())).reduce((m, e) => Math.max(m, Math.min(innerWidth, e.getBoundingClientRect().right)), 0);
  return { first: first ? Math.round(first.getBoundingClientRect().top + scrollY) : null, small: small.length, of: press.length, sideways: document.documentElement.scrollWidth > innerWidth + 1,
    names: [...new Set(small.map((e) => (e.className || e.tagName).toString().split(' ')[0]))].slice(0, 6), focus: fr ? `${f.tagName.toLowerCase()}.${String(f.className).split(' ')[0]} "${(f.getAttribute('aria-label') || f.textContent).trim().slice(0, 24)}"${fr.top < 0 || fr.bottom > innerHeight + 1 || fr.left < 0 || fr.right > innerWidth + 1 ? ' OFF SCREEN' : ''}` : 'NOTHING',
    used: Math.round(100 * wide / innerWidth) };
}"""


def sheet(name, tiles, cols, width):
    """a page of pictures, named: what a person looks at"""
    per = cols * (2 if width < 500 else 4 if width == 740 else 3)
    for n in range(0, len(tiles), per):
        ims = [(label, Image.open(f).convert("RGB")) for label, f in tiles[n:n + per]]
        ims = [(label, im.resize((width, round(im.height * width / im.width)), Image.Resampling.LANCZOS) if im.width != width else im) for label, im in ims]
        h = max(im.height for _, im in ims) + 26
        out = Image.new("RGB", (cols * (width + 10) - 10, h * -(-len(ims) // cols)), "#7d7f86")
        for i, (label, im) in enumerate(ims):
            x, y = i % cols * (width + 10), i // cols * h
            out.paste(im, (x, y + 26))
            ImageDraw.Draw(out).text((x + 4, y + 4), label, fill="#ffffff", font=art.font(16))
        out.save(OUT / f"sheet-{name}-{n // per + 1}.jpg", quality=86)
        print(f"  {OUT.name}/sheet-{name}-{n // per + 1}.jpg", flush=True)


def media():
    """a film two hours long and a song four minutes, so a place in them looks like one"""
    import subprocess
    made = TEMP / "look-media"
    made.mkdir(exist_ok=True)
    if not (made / "film2.mp4").exists():
        (made / "film.jpg").write_bytes(art.picture("Night Train", "hero"))
        ff = lambda *a: subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *map(str, a)], check=True)  # noqa: E731
        ff("-loop", 1, "-framerate", 1, "-i", made / "film.jpg", "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono", "-t", 80, "-vf", "scale=960:540,format=yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-b:a", "16k", made / "bit.mp4")
        ff("-stream_loop", 99, "-i", made / "bit.mp4", "-c", "copy", "-movflags", "+faststart", made / "film2.mp4")
        ff("-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono", "-t", 240, "-b:a", "16k", made / "song.mp3")
    for name, kept in (("film.mp4", "film2.mp4"), ("song1.mp3", "song.mp3")):
        (jfs.MEDIA / name).write_bytes((made / kept).read_bytes())


def start():
    """Parlor with the made-up household in it, on a free port: (address, browser, stop). ui_back.py starts it too"""
    core.db()
    auth.create_user("maya", PASSWORD, True)
    for name in ("theodora", "sam"):
        auth.create_user(name, PASSWORD, False)
    core.db().execute("UPDATE users SET household = 1")
    jfs.point(core)
    jfs.JF.handle_error = lambda *a: None  # a picture the page no longer wants: not news
    art.CACHE = TEMP / "look-art"
    art.CACHE.mkdir(exist_ok=True)
    data.stock()
    media()
    for system, titles in {"nes": ["Pixel Garden", "Block Drop"], "gba": ["Tiny Quest: The Long Way Round the Mountain", "Cave Runner", "Star Kitchen"], "snes": ["Moon Courier", "Rail Baron"]}.items():
        folder = env.TMP / "games" / "roms" / system
        folder.mkdir(parents=True, exist_ok=True)
        for i, x in enumerate(titles):
            (folder / f"{x}.{'sfc' if system == 'snes' else system}").write_bytes(b"\0" * 192)
            if i != 1:
                Image.open(__import__("io").BytesIO(art.picture(x, "square", True))).save(folder / f"{x}.png")
    games.GAMES = env.TMP / "games"
    with ProcessPoolExecutor(max(2, min(6, (os.cpu_count() or 4) // 3))) as pool:
        data.warm(pool)
    server = uvicorn.Server(uvicorn.Config(env.yeerr.app, host="127.0.0.1", port=0, log_level="error"))
    threading.Thread(target=server.run, daemon=True).start()
    while not server.started:
        time.sleep(0.05)
    base = f"http://127.0.0.1:{server.servers[0].sockets[0].getsockname()[1]}"
    shell = next(iter(sorted(Path.home().glob(".cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))), None)


    def stop():
        server.should_exit = True
        jfs.JF.shutdown()
    return base, shell, stop


def sign_in(p, base, address="/"):
    p.goto(base + address)
    p.wait_for_selector("#gateForm")
    p.fill("#gName", "maya")
    p.fill("#gPw", PASSWORD)
    p.click("#gateForm .primary")
    p.wait_for_selector("#gateForm", state="detached", timeout=30000)


def screen(b, where, errors, **kw):
    """a page of its own whose outside answers are made up"""
    ctx = b.new_context(color_scheme="dark", service_workers="block", **kw)
    ctx.add_init_script("if (window.ScreenOrientation) ScreenOrientation.prototype.addEventListener = () => {}")  # a film would fill the screen as the phone is turned, and the size couldn't be changed
    ctx.route("**/*", lambda r: data.answer(r) if re.search(r"^https:|/api/|/music/api", r.request.url) else r.continue_())
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(f"{where} {p.url.split('#')[-1]}: {e}"))
    p.on("dialog", lambda d: d.dismiss())
    return p


def pair(phone, tv, base):
    """the usual way: the TV shows a code, the phone enters it"""
    tv.goto(base + "/tv")
    tv.wait_for_selector("#tvCode", timeout=30000)
    phone.evaluate("(code) => post('/api/tv/pair', { code, name: 'Living room' })", re.sub(r"\s", "", tv.inner_text("#tvCode")))
    tv.wait_for_function("document.body.classList.contains('tv') && tvMe", timeout=30000)
    tv.evaluate("sessionStorage.setItem('parlor:who', '1')")


def finish(code):
    sys.stdout.flush()
    for made in (env.TMP, jfs.MEDIA):
        shutil.rmtree(made, ignore_errors=True)
    os._exit(code)  # the stand-ins' threads and a stream left open don't hold it


def main():
    t0 = time.time()
    base, shell, stop = start()
    errors, bad, numbers, tiles = [], [], [], {}
    print(f"ready in {time.time() - t0:.0f} s", flush=True)

    def visit(p, where, x, tv=False):
        area, name, address, wait, after, mode = x
        data.MODE[threading.get_ident()] = "rich" if mode == "gate" else mode
        if mode != "slow":
            p.evaluate("for (const k of Object.keys(localStorage)) if (k.startsWith('parlor:last:')) localStorage.removeItem(k)") if p.url.startswith("http") else None
        p.goto("about:blank")
        p.goto(base + ("/tv" if tv else "/") + address, wait_until="commit" if mode == "slow" else "load")
        try:
            p.wait_for_selector(wait if wait.startswith(("main", "#gate")) else f":is(main, body) :is({wait})", timeout=12000, state="attached")
            p.wait_for_timeout(350)
            if mode == "slow":
                p.wait_for_timeout(900)
            elif not tv:
                p.wait_for_function("[...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight && i.getBoundingClientRect().bottom > 0 && i.getBoundingClientRect().left < innerWidth && i.getBoundingClientRect().right > 0).every((i) => i.complete)", timeout=9000)
            else:
                p.wait_for_timeout(500)
            if callable(after):
                after(p)
        except Exception as err:  # the picture says what was there instead
            bad.append(f"{where} {name}: {str(err).splitlines()[0][:140]}")

    def shot(p, key, name):
        f = SHOTS / f"{key}-{name}.png"
        try:
            p.screenshot(path=str(f), timeout=15000)
            tiles.setdefault(key, []).append((name, f))
        except Exception as err:
            bad.append(f"{key} {name}: no picture ({str(err).splitlines()[0][:90]})")

    def work(PHONE, TVS):  # one browser and its pages; two of these run side by side
        with sync_playwright() as pw:
            b = pw.chromium.launch(executable_path=str(shell) if shell else None, args=["--autoplay-policy=no-user-gesture-required"])

            phone = screen(b, "phone", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            sign_in(phone, base)
            tv = None
            if TVS or any(x[0] == "remote" for x in PHONE):  # paired the usual way: the TV shows a code
                tv = screen(b, "tv", errors, viewport={"width": 1920, "height": 1080})
                pair(phone, tv, base)
            for x in PHONE:
                area, name, *_, after, mode = x
                if mode == "gate":
                    p = screen(b, "phone", errors, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
                else:
                    p = phone
                if after == "cast" or name == "tv-bar":
                    tv.evaluate(f"location.hash = '#/jf/play/{F}'")
                    tv.wait_for_function("document.querySelector('#jfVideo')?.currentTime > 0", timeout=20000)
                    x = (*x[:4], lambda q: q.wait_for_timeout(1500), mode)
                first = next(iter(SIZES))
                p.set_viewport_size(dict(zip(("width", "height"), SIZES[first])))
                p.emulate_media(color_scheme=first.split("-")[1])
                p.wait_for_timeout(350)  # the ground fades from light to dark: not in the picture
                visit(p, "phone", x)
                for i, (size, (w, h)) in enumerate(SIZES.items()):
                    if i:
                        p.set_viewport_size({"width": w, "height": h})
                        p.emulate_media(color_scheme=size.split("-")[1])
                        p.wait_for_timeout(380)
                    shot(p, f"phone-{area}-{size}", name)
                    if i:
                        continue
                    try:
                        m = p.evaluate(MEASURE)
                        numbers.append(f"phone {name:22} first card at {str(m['first']):>5} px   {m['small']:3} of {m['of']:3} under 44 px {','.join(m['names'])[:70]}{'   SIDEWAYS' if m['sideways'] else ''}")
                        if mode == "rich" and p.evaluate("document.documentElement.scrollHeight > innerHeight * 1.3 && !document.querySelector('dialog[open], .queue.open, .popover, .menu:not([hidden])')"):
                            p.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
                            p.wait_for_timeout(500)
                            shot(p, f"phone-{area}-{size}", f"{name} (its end)")
                            p.evaluate("scrollTo(0, 0)")
                            p.wait_for_timeout(120)
                    except Exception as err:
                        bad.append(f"phone {name}: {str(err).splitlines()[0][:120]}")
                if after == "cast" or name == "tv-bar":
                    tv.evaluate("location.hash = '#/'")
                if mode == "gate":
                    p.context.close()
                elif p.evaluate("dock.queue.length > 0"):
                    p.evaluate("dockStop()")
            for x in TVS:
                area, name, *_ = x
                visit(tv, "tv", x, True)
                shot(tv, f"tv-{area}", name)
                try:
                    m = tv.evaluate(MEASURE)
                    numbers.append(f"tv    {name:22} focus on {m['focus']:60} width used {m['used']} %")
                    if "--every" in ARGS or name in ("home", "library", "film"):
                        tv.set_viewport_size({"width": 3840, "height": 2160})
                        tv.wait_for_timeout(500)
                        shot(tv, f"tv-{area}", f"{name} at 4K")
                        tv.set_viewport_size({"width": 1920, "height": 1080})
                    if tv.evaluate("dock.queue.length > 0"):
                        tv.evaluate("dockStop()")
                except Exception as err:
                    bad.append(f"tv {name}: {str(err).splitlines()[0][:120]}")
            b.close()

    # the same work in both: a phone page is shot in every size and so takes about twice a TV's. The remote's pages need a TV: they go with the TVs
    half, first, rest = (2 * len(PHONE) + len(TVS)) / 2, [], [x for x in PHONE if x[0] == "remote"]
    for x in PHONE:
        if x[0] != "remote":
            (first if 2 * len(first) < half else rest).append(x)
    lanes = [threading.Thread(target=work, args=w) for w in ((first, []), (rest, TVS)) if w[0] or w[1]]
    for lane in lanes:
        lane.start()
    for lane in lanes:
        lane.join()
    stop()
    for key, ts in tiles.items():
        w = 800 if key.startswith("tv") else SIZES[key.split("-", 2)[2]][0]
        sheet(key, ts, 2 if w > 500 else 4, w)
    (OUT / "numbers.txt").write_text("\n".join(numbers) + "\n")
    (OUT / "errors.json").write_text(json.dumps({"page errors": errors, "never came": bad}, indent=1))
    for line in bad + [f"page error: {e}" for e in dict.fromkeys(errors)]:
        print("  ✗", line)
    print(f"{sum(map(len, tiles.values()))} pictures of {len(PHONE)} phone and {len(TVS)} TV pages in {time.time() - t0:.0f} s: {OUT}")
    return 1 if bad or errors else 0


if __name__ == "__main__":
    finish(main())
