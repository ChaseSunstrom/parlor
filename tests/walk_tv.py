"""Walks Parlor's TV page with five keys and says what they can't do. A TV is paired the usual way against the made-up
library (long names, missing pictures, 300 films), then for every page: where the focus lands, which controls the arrows
can reach from there (the page's whole focus graph is walked: every control, every arrow), which are dead ends, where an
arrow skips a row or changes line, what is covered, off the screen or has its focus ring cut, text that is cut, too small
or lies on other text, things only a pointer can press, page length no arrow can show, and whether Back returns to the
same item. Pictures and walk.json go to OUT; the summary is printed, worst pages first.
   cd app && nice -n 10 ../.venv/bin/python ../tests/walk_tv.py [--only NAME,NAME] [--size 1920x1080] [--no-net] [OUT]
--no-net refuses every address but Parlor's own, as on a TV kept off the internet. Exit 1 when a page has a control the
arrows can't reach, a focus that is lost, or a Back that forgets where it was. Import Stage to script a TV by hand:
   with Stage(OUT) as s: s.open('#/jf'); s.press('ArrowDown', 3); print(s.focus()); s.shot('x')"""
import asyncio
import fnmatch
import io
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse

_TMP = Path(__file__).resolve().parent.parent / ".tmp"  # git-ignored: hundreds of MB of made-up films, not for a /tmp in memory
_TMP.mkdir(exist_ok=True)
(_TMP / ".gitignore").write_text("*\n")
tempfile.tempdir = str(_TMP)
os.environ["TMPDIR"] = str(_TMP)  # Chromium and Playwright too
_ARGS, sys.argv[1:] = sys.argv[1:], [tempfile.mkdtemp(prefix="walk-tv-rs-")]  # readme_shots writes where its first argument says
import readme_shots as rs  # noqa: E402  (the stand-ins; its made-up data is replaced below)
from PIL import Image, ImageDraw, ImageFilter  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

import yt  # noqa: E402

sys.argv[1:] = _ARGS
jfs, core, auth, env = rs.jfs, rs.core, rs.auth, rs.env
T, hid = jfs.T, jfs.hid
SHELL = next(iter(sorted(Path.home().glob(".cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))), None)
PASSWORD = "Walk-tv-pass-42!"  # pragma: allowlist secret (made up)

# ---------------------------------------------------------------- made-up titles with real lengths, varied pictures

_ONE = ["Ashfall", "Meridian", "Undertow", "Vesper", "Kestrel", "Palisade", "Ochre", "Lodestar", "Halcyon", "Driftwood", "Ember", "Quill"]
_TWO = ["The Lantern Keeper's Daughter", "A Quiet Place to Fall", "North of Nowhere", "The Glass Orchard", "Seventeen Winters", "Salt and Iron", "The Last Ferry to Harrow",
        "Paper Tigers of Lisbon Street", "Something Borrowed, Something Burned", "Night Shift at the Observatory", "When the River Forgot Its Name", "O"]
_LONG = ["The Extraordinary and Mostly True Voyage of Captain Ines Marlow: Part One, the Long Way Home", "Dr. Ambrose, or: How I Learned to Stop Counting and Trust the Tide (Director's Extended Cut)",
         "Untitled Harbour Project: The Unauthorised Documentary About the Making of the Bridge", "Donaudampfschifffahrtsgesellschaftskapitaen"]


def film_name(i):
    return _LONG[i // 9 % len(_LONG)] + ("" if i < 36 else f" {i // 36 + 1}") if i % 9 == 4 else (_TWO if i % 2 else _ONE)[i // 2 % 12] + ("" if i < 24 else f" {i // 24 + 1}")


def paint(n, w, h, title=""):
    """one of a pool of pictures that differ as real posters do: dark, white, busy, flat, faces of light"""
    r = random.Random(n * 7919)
    base = [(18, 18, 26), (240, 238, 230), (120, 30, 34), (30, 74, 92), (208, 160, 60), (46, 60, 40), (90, 60, 120), (200, 205, 215)][n % 8]
    im = Image.new("RGB", (w, h), base)
    d = ImageDraw.Draw(im)
    for _ in range(26):
        x, y, s = r.randrange(w), r.randrange(h), r.randrange(w // 12, w // 2)
        c = tuple(max(0, min(255, b + r.randrange(-90, 90))) for b in base)
        d.polygon([(x, y), (x + s, y + r.randrange(-s, s)), (x + r.randrange(-s, s), y + s)], fill=c) if n % 3 else d.ellipse([x - s, y - s, x + s, y + s], fill=c)
    im = im.filter(ImageFilter.GaussianBlur(w / (90 if n % 2 else 30)))
    if title:
        ImageDraw.Draw(im).text((w * .07, h * .82), title[:22], fill="#fff" if sum(base) < 380 else "#111", font=rs.font(int(w * .08)))
    return im


POOL = 24
ART: dict = {}  # item id -> number in the pool, or None: no picture


def stock_library(films=300):
    for n in range(POOL):
        for kind, size in (("p", (300, 450)), ("w", (960, 540)), ("s", (360, 360))):
            paint(n, *size).save(jfs.MEDIA / f"walk{n}{kind}.jpg", quality=82)
    jfs.ff("-f", "lavfi", "-i", "testsrc2=duration=150:size=640x360:rate=24", "-f", "lavfi", "-i", "sine=frequency=330:duration=150", "-c:v", "libx264", "-preset", "ultrafast",
           "-g", "48", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(jfs.MEDIA / "long.mp4"))
    jfs.ff("-i", str(jfs.MEDIA / "long.mp4"), "-an", "-c", "copy", str(jfs.MEDIA / "yt-v.mp4"))
    jfs.ff("-i", str(jfs.MEDIA / "long.mp4"), "-vn", "-c", "copy", str(jfs.MEDIA / "yt-a.m4a"))
    keep = {k: jfs.ITEMS[k] for k in (jfs.SEASON, jfs.EP1, jfs.EP2, jfs.ALBUM, jfs.S1, jfs.S2, jfs.ARTIST, jfs.BOOK, jfs.FILM, jfs.SERIES)}
    items = jfs.ITEMS
    items.clear()
    items.update(keep)
    n = 0

    def add(iid, name, kind, view, **more):
        nonlocal n
        n += 1
        items[iid] = {"Id": iid, "Name": name, "Type": kind, "_view": view, **more}
        ART[iid] = None if n % 11 == 6 else n % POOL
        if ART[iid] is not None:
            items[iid]["ImageTags"] = {"Primary": f"p{n % POOL}"}
            if kind in ("Movie", "Series", "Episode"):
                items[iid]["BackdropImageTags"] = ["b"]
        return items[iid]

    over = "A harbour town keeps a promise it made a long time ago. One summer a stranger comes to collect, and nobody can agree what was owed, or to whom, or why the bell rings at low tide. "
    for i in range(films):
        f = add(jfs.FILM if i == 0 else hid(0x3000 + i), film_name(i), "Movie", jfs.V_FILMS, ProductionYear=1962 + i % 64, RunTimeTicks=(75 + i % 90) * 60 * T, Overview=over * (1 + i % 4),
                Genres=[["Drama", "Mystery", "Comedy", "Science Fiction"][i % 4], "Adventure"], CommunityRating=round(4 + (i * .37) % 5.5, 1), OfficialRating=["G", "PG", "PG-13", "R"][i % 4], _file="long.mp4")
        f["People"] = [{"Name": f"{a} {b}", "Role": f"{c}"} for a, b, c in zip(["Ada", "Tomas", "Ines", "Kenji", "Odile", "Milo"], ["Brook", "Reyes-Castellanos", "Marlow", "Arroyo", "Brandt", "Ashby"],
                                                                                ["Conductor", "The passenger in car nine", "Captain", "Himself", "Radio (voice)", ""])]
        if i in (0, 4, 7, 13, 22, 31):
            jfs.STATE[f["Id"]] = {"PlaybackPositionTicks": 40 * T if i == 0 else int(f["RunTimeTicks"] * (.1 + i / 40))}
        if i in (3, 8, 12, 13, 40, 41):
            jfs.STATE.setdefault(f["Id"], {})["IsFavorite"] = True
        if i % 7 == 3:
            jfs.STATE.setdefault(f["Id"], {})["Played"] = True
    items[jfs.FILM]["RunTimeTicks"] = 150 * T
    shows = ["Harbour Lights", "The Unreasonable Adventures of the Midnight Quarry Club and Other Stories", "Tin", "Field Notes", "Slow Orbit"] + [f"{_TWO[i % 12]} ({2000 + i})" for i in range(25)]
    for i, name in enumerate(shows):
        add(jfs.SERIES if i == 0 else hid(0x4000 + i), name, "Series", jfs.V_SHOWS, ProductionYear=2001 + i % 24, Overview=over)
    seasons = [items[jfs.SEASON]]
    for s in range(2, 8):
        seasons.append(add(hid(0x4500 + s), f"Season {s}", "Season", "", SeriesId=jfs.SERIES, SeriesName="Harbour Lights", IndexNumber=s))
    eps = [items[jfs.EP1], items[jfs.EP2]]
    for e in range(3, 25):
        eps.append(add(hid(0x4600 + e), ["The Bell", "Low Water", "An Unusually Long Episode Name About the Night the Ferry Did Not Come In"][e % 3], "Episode", "", SeriesId=jfs.SERIES, SeriesName="Harbour Lights",
                       SeasonId=jfs.SEASON, ParentIndexNumber=1, IndexNumber=e, RunTimeTicks=(20 + e) * 60 * T, Overview=over, _file="ep2.mp4"))
    for i in range(40):
        add(jfs.ALBUM if i == 0 else hid(0x5000 + i), ["Quiet Hours", "Low Tide Radio (Deluxe Anniversary Edition, Remastered)", "Paper Sun", "IV"][i % 4] + (f" {i}" if i > 3 else ""), "MusicAlbum", jfs.V_MUSIC,
            AlbumArtist="The Lamps", Artists=["The Lamps"], ProductionYear=1980 + i)
    songs = [items[jfs.S1], items[jfs.S2]]
    for i in range(3, 19):
        songs.append(add(hid(0x5500 + i), ["Second Wind", "A Song Whose Title Goes On Rather Longer Than the Song Itself Does (Live at the Harbour)", "Go"][i % 3], "Audio", "", Artists=["The Lamps"], Album="Quiet Hours",
                         AlbumId=jfs.ALBUM, IndexNumber=i, RunTimeTicks=20 * T, _file="song2.mp3", MediaType="Audio"))
    for i in range(14):
        add(jfs.BOOK if i == 0 else hid(0x6000 + i), ["The Keeper", "Salt & Ledger: A Commercial History of the Northern Ports, 1780 to 1914", "An Orchard Year"][i % 3] + (f" {i}" if i > 2 else ""), "Book", jfs.V_BOOKS,
            ProductionYear=1990 + i, Overview=over, _file="book.epub")
    add(hid(0x6100), "The Long Lamp, read by the author", "AudioBook", jfs.V_BOOKS, RunTimeTicks=20 * T, _file="song1.mp3", MediaType="Audio", Artists=["Edith Carrow"])
    for v in jfs.VIEWS:
        ART[v["Id"]] = 5
    base = jfs.StandIn.do_GET

    def do_get(self):
        u = urlparse(self.path)
        q = {k.lower(): v[0] for k, v in parse_qs(u.query).items()}
        if f'Token="{jfs.KEY}"' in (self.headers.get("Authorization") or ""):
            m = re.fullmatch(r"/Items/(\w+)/Images/(\w+)(?:/\d+)?", u.path)
            if m and m[1] in ART:
                it = items.get(m[1], {})
                if ART[m[1]] is None:
                    return self.send(404, {})
                kind = "w" if "Backdrop" in m[2] or it.get("Type") in ("Episode", None) else "s" if it["Type"] in ("MusicAlbum", "Audio", "MusicArtist") else "p"
                return self.file(jfs.MEDIA / f"walk{ART[m[1]]}{kind}.jpg", "image/jpeg")
            if u.path == f"/Shows/{jfs.SERIES}/Seasons":
                return self.listing(seasons)
            if re.fullmatch(r"/Shows/\w+/Episodes", u.path):
                return self.listing(eps)
            if u.path == "/Shows/NextUp":
                return self.listing([e for e in eps if not jfs.STATE.get(e["Id"], {}).get("Played")][:6])
            if re.fullmatch(r"/Items/\w+/Similar", u.path):
                return self.listing([items[hid(0x3000 + i)] for i in range(1, 13)])
            if u.path == "/Items/Latest":
                return self.send(200, [jfs.public(i) for i in items.values() if i.get("_view") == q.get("parentid")][:int(q.get("limit", 16))])
            if u.path == "/Items":
                all_ = songs if q.get("parentid") == jfs.ALBUM else [i for i in items.values() if (not q.get("parentid") or i.get("_view") == q["parentid"])]
                if q.get("includeitemtypes"):
                    all_ = [i for i in all_ if i["Type"] in q["includeitemtypes"].split(",")]
                if q.get("searchterm"):
                    all_ = [i for i in all_ if q["searchterm"].lower() in i["Name"].lower()]
                if "IsFavorite" in q.get("filters", ""):
                    all_ = [i for i in all_ if jfs.STATE.get(i["Id"], {}).get("IsFavorite")]
                at, n_ = int(q.get("startindex", 0)), int(q.get("limit", 1000))
                return self.send(200, {"Items": [jfs.public(i) for i in all_[at:at + n_]], "TotalRecordCount": len(all_)})
        return base(self)

    jfs.StandIn.do_GET = jfs.StandIn.do_HEAD = do_get


_YT = ["Restoring a harbour clock", "I spent 100 days alone on the night ferry and this is everything that went wrong, in order", "Bread", "How lighthouses talk (and why they stopped)", "LIVE: the quarry at dawn",
       "Fixing a film camera older than my grandfather, with parts from a washing machine | Ep. 14"]
VIDEOS = [{"id": f"walkvid{i:04d}", "title": _YT[i % 6] + (f" #{i}" if i > 5 else ""), "channel": ["Tin Workshop", "Slow Orbit Expeditions & Adventures Official Channel", "Kettle"][i % 3], "channel_id": f"UC{i % 5:022d}",
           "duration": [61, 754, 12045][i % 3], "views": 137 * 11 ** (i % 6), "published": time.time() - 86400 * (i + 1), "thumb": None if i % 11 == 6 else f"https://i.ytimg.com/vi/walkvid{i:04d}/mqdefault.jpg"} for i in range(40)]
VIDEO = [{**v, "type": "video"} for v in VIDEOS]
TILE = [{"id": f"walkalbum{i}", "name": n, "artists": [{"name": a}], "image": f"https://i.scdn.co/image/{i}"} for i, (n, a) in enumerate(
    [("Quiet Hours", "The Lamps"), ("Low Tide Radio (Deluxe Anniversary Edition)", "Marlow & Wren"), ("IV", "Ines Okoro")] * 5)]
INFO = {"title": "I spent 100 days alone on the night ferry and this is everything that went wrong, in order", "channel": "Slow Orbit", "channel_id": "UC" + "0" * 22, "duration": 150, "view_count": 5321, "like_count": 200,
        "comment_count": 12, "description": "Chapters below.\n0:00 Start\n0:40 The storm\n" + "More words about the ferry. " * 40, "thumbnail": "https://i.ytimg.com/vi/walkvid0001/hq720.jpg",
        "chapters": [{"start_time": 0, "end_time": 40, "title": "Start"}, {"start_time": 40, "end_time": 150, "title": "The storm"}],
        "formats": [{"format_id": "134", "protocol": "https", "url": "https://yt.test/134", "vcodec": "avc1.4d401e", "acodec": "none", "height": 360, "fps": 24, "ext": "mp4"},
                    {"format_id": "140", "protocol": "https", "url": "https://yt.test/140", "vcodec": "none", "acodec": "mp4a.40.2", "abr": 128, "ext": "m4a"},
                    {"format_id": "18", "protocol": "https", "url": "https://yt.test/18", "vcodec": "avc1.42001E", "acodec": "mp4a.40.2", "height": 360, "ext": "mp4"}]}
CHANNEL = {"id": "UC" + "0" * 22, "name": "Slow Orbit Expeditions", "handle": "@sloworbit", "followers": 120000, "avatar": "https://yt3.ggpht.com/a", "banner": None, "description": "Trips, slowly. " * 20, "subscribed": False,
           "items": VIDEO + [{"type": "playlist", "id": f"PL{i}", "title": f"Playlist {i}", "count": 9, "thumb": None} for i in range(6)]}
CANNED = {"/api/yt/feed": {"items": VIDEOS, "channels": 5, "failed": []}, "/api/yt/recommended": {"items": VIDEOS[::-1], "source": "local"}, "/api/yt/related/*": {"items": VIDEOS[2:20]},
          "/api/yt/topic": {"items": VIDEOS[:14]}, "/api/yt/channel/*": CHANNEL, "/api/yt/playlist/*": {"title": "Every ferry, in order", "channel": "Slow Orbit", "channel_id": CHANNEL["id"], "items": VIDEOS[:9], "description": ""},
          "/api/yt/comments/*": {"items": [{"author": f"Person {i}", "text": "Lovely. " * (i + 1), "published": time.time() - 9e4, "likes": i, "replies": [], "avatar": None} for i in range(12)]},
          "/api/yt/search": {"items": VIDEO + [{"type": "channel", "id": CHANNEL["id"], "name": "Slow Orbit", "avatar": None, "handle": "@o", "followers": 12}] + CHANNEL["items"][-6:]}, "/api/yt/segments/*": [],
          "/api/yt/library": {"items": [{**v, "size": 5e8, "quality": "1080", "mine": True} for v in VIDEOS[:7]], "used": 3e9, "disk": {"free": 9e10}},
          "/music/api/home": {"new": TILE, "chart": [], "playlists": [{**x, "id": f"walkpl{i}"} for i, x in enumerate(TILE[:6])]}, "/music/api/search": {"tracks": [], "artists": [], "albums": TILE, "playlists": []},
          "/music/api/album/*": {"id": "walkalbum0", "name": "Quiet Hours", "artists": [{"name": "The Lamps", "id": "ar1"}], "image": TILE[0]["image"], "year": "2022",
                                 "tracks": [{"id": f"tr{i}", "name": ["First Light", "Second Wind, or the Night the Lamps Went Out Across the Whole Bay"][i % 2], "artists": [{"name": "The Lamps", "id": "ar1"}], "ms": 200000, "n": i + 1} for i in range(14)]}}
FAULTS: dict = {}  # path pattern -> ("slow", seconds) | ("fail", status) | ("answer", json) | ("drop",): how the server misbehaves for it


def _wrap(app):
    """the app, with the outside world answered here and the faults a test asks for"""
    async def outer(scope, receive, send):
        if scope["type"] != "http":
            return await app(scope, receive, send)
        path, q = scope["path"], parse_qs(scope.get("query_string", b"").decode())

        async def give(status, body, kind=b"application/json"):
            await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", kind), (b"content-length", str(len(body)).encode())]})
            await send({"type": "http.response.body", "body": body})

        for pat, fault in list(FAULTS.items()):
            if fnmatch.fnmatch(path, pat):
                if fault[0] == "slow":
                    await asyncio.sleep(fault[1])
                elif fault[0] == "fail":
                    return await give(fault[1], json.dumps({"detail": "Made to fail by the walk"}).encode())
                elif fault[0] == "answer":
                    return await give(200, json.dumps(fault[1]).encode())
        if path == "/api/art":
            u = q.get("u", [""])[0]
            wide = "ytimg" in u or "/wide" in u or "backdrop" in u
            buf = io.BytesIO()
            paint(sum(map(ord, u)) % POOL, *((480, 270) if wide else (300, 450))).save(buf, "JPEG", quality=80)
            return await give(200, buf.getvalue(), b"image/jpeg")
        m = re.fullmatch(r"/api/yt/stream/[\w-]+/(\d+)", path)
        if m:
            data, h = (jfs.MEDIA / {"134": "yt-v.mp4", "140": "yt-a.m4a"}.get(m[1], "long.mp4")).read_bytes(), dict(scope["headers"])
            r = re.match(r"bytes=(\d+)-(\d*)", h.get(b"range", b"").decode())
            a = int(r[1]) if r else 0
            b = min(int(r[2]) if r and r[2] else len(data) - 1, len(data) - 1)
            await send({"type": "http.response.start", "status": 206 if r else 200, "headers": [(b"content-type", b"audio/mp4" if m[1] == "140" else b"video/mp4"), (b"accept-ranges", b"bytes"),
                        (b"content-length", str(b - a + 1).encode()), (b"content-range", f"bytes {a}-{b}/{len(data)}".encode())]})
            return await send({"type": "http.response.body", "body": data[a:b + 1]})
        if scope["method"] == "GET":
            for pat, body in CANNED.items():
                if fnmatch.fnmatch(path, pat):
                    return await give(200, json.dumps(body).encode())
        return await app(scope, receive, send)
    return outer


def outside(route):
    """an address that isn't Parlor's: a picture painted here"""
    url = route.request.url
    if "covers.openlibrary.org" in url or "steamstatic" in url or "scdn.co" in url or "tmdb.org" in url:
        buf = io.BytesIO()
        paint(sum(map(ord, url)) % POOL, 300, 450 if "scdn" not in url else 300).save(buf, "JPEG")
        return route.fulfill(content_type="image/jpeg", body=buf.getvalue())
    return route.abort()


# ---------------------------------------------------------------- what is read off a page

LOOK = r"""(() => { if (window.__w) return;
const fix = (x) => +x.toFixed(1), view = () => ({ w: innerWidth, h: innerHeight });
const shown = (el) => tvShown(el);
const name = (el) => { if (!el || el === document.body) return "(nothing)";
  const t = (el.getAttribute("aria-label") || el.innerText || el.value || el.placeholder || (el.closest("article, li, .pcard, .tile, .gcard") ? "picture of " + (el.closest("article, li, .pcard, .tile, .gcard").innerText || "?") : "")).trim().replace(/\s+/g, " ").slice(0, 44);
  const hint = el.id ? "#" + el.id : [...el.attributes].filter((a) => a.name.startsWith("data-") && a.name !== "data-video").map((a) => `[${a.name}${a.value ? "=" + a.value.slice(0, 18) : ""}]`)[0] || (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : "");
  return `${el.closest("#side") ? "menu:" : el.closest("#pages") ? "pages:" : ""}${el.tagName.toLowerCase()}${hint} “${t}”${el.getAttribute("href") ? " → " + el.getAttribute("href").slice(0, 44) : ""}`; };
const rect = (el) => { const b = el.getBoundingClientRect(); return { l: fix(b.left), t: fix(b.top), r: fix(b.right), b: fix(b.bottom) }; };
/** the focus as a person sees it: on the screen, uncovered, its ring whole */
const see = (el = document.activeElement) => { const v = view(), b = rect(el), out = { name: name(el), rect: b };
  if (!el || el === document.body) return { ...out, lost: "on nothing" };
  if (!shown(el)) return { ...out, lost: "hidden" };
  const cs = getComputedStyle(el);
  if (b.r - b.l < 4 || b.b - b.t < 4 || cs.clipPath !== "none" && b.r - b.l < 8) return { ...out, lost: "no size" };
  if (b.r <= 2 || b.b <= 2 || b.l >= v.w - 2 || b.t >= v.h - 2) return { ...out, lost: "off the screen" };
  if (b.l < -1 || b.t < -1 || b.r > v.w + 1 || b.b > v.h + 1) out.partly = true;
  const cx = (Math.max(0, b.l) + Math.min(v.w, b.r)) / 2, cy = (Math.max(0, b.t) + Math.min(v.h, b.b)) / 2, at = document.elementFromPoint(cx, cy);
  if (at && at !== el && !el.contains(at) && !at.contains(el)) { const lab = el.closest("label"); if (!lab || !lab.contains(at)) out.covered = name(at); }
  const z = b.r - b.l ? (b.r - b.l) / el.offsetWidth || 1 : 1, ring = cs.outlineStyle !== "none" ? (parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset)) * z : 0;
  if (ring > 0) { const cut = [];
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX === "visible" && s.overflowY === "visible" || p === document.body) continue;
      const c = rect(p); if (b.l - ring < c.l - 2) cut.push("left"); if (b.r + ring > c.r + 2) cut.push("right"); if (b.t - ring < c.t - 2) cut.push("top"); if (b.b + ring > c.b + 2) cut.push("bottom"); }
    if (b.l - ring < -1) cut.push("left"); if (b.t - ring < -1) cut.push("top"); if (b.r + ring > v.w + 1) cut.push("right"); if (b.b + ring > v.h + 1) cut.push("bottom");
    if (cut.length) out.ring = [...new Set(cut)].join(" "); }
  return out; };
/** every control and where each arrow goes from it */
const graph = (max = 500) => { const all = [...document.querySelectorAll(TV_FOCUSABLE)].filter((e) => shown(e) && tvOne(e)).slice(0, max), at = new Map(all.map((e, i) => [e, i])), keep = document.activeElement, sy = scrollY;
  const nodes = all.map((e) => ({ name: name(e), menu: !!e.closest("#side"), pages: !!e.closest("#pages") })), edges = [];
  all.forEach((e, i) => { for (const dir of ["left", "right", "up", "down"]) { e.focus({ preventScroll: true }); if (document.activeElement !== e) { nodes[i].refuses = true; continue; } e.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (dir === "left") { const s = see(e); Object.assign(nodes[i], { rect: { ...s.rect, t: s.rect.t + scrollY, b: s.rect.b + scrollY }, lost: s.lost, covered: s.covered, ring: s.ring, partly: s.partly }); }
      try { tvScreenKey(dir) || tvMove(dir); } catch (err) { nodes[i].error = String(err); }
      const to = document.activeElement; if (to !== e) edges.push([i, dir, at.has(to) ? at.get(to) : -1]); } });
  keep?.focus?.({ preventScroll: true }); scrollTo(0, sy);
  return { nodes, edges, more: document.querySelectorAll(TV_FOCUSABLE).length }; };
/** cut, tiny or overlapping text, and what only a pointer can press */
const text = () => { const cut = [], small = {}, over = [], leaves = [], v = view();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = walk.nextNode())) { if (!n.nodeValue.trim()) continue; const e = n.parentElement; if (!e || e.closest("script, style, option, svg, noscript, .vh") || !shown(e)) continue;
    const cs = getComputedStyle(e); if (+cs.opacity < .05) continue; const g = document.createRange(); g.selectNodeContents(n); const b = g.getBoundingClientRect(); if (b.width < 2 || b.height < 2) continue;
    let o = 1; for (let p = e; p; p = p.parentElement) o *= +getComputedStyle(p).opacity; if (o < .05) continue;
    const s = n.nodeValue.trim().replace(/\s+/g, " ").slice(0, 60), px = parseFloat(cs.fontSize);
    if (px < 16.5) (small[px] ||= []).push(s);
    const vb = { l: b.left, t: b.top, r: b.right, b: b.bottom };
    for (let p = e; p && p !== document.body; p = p.parentElement) { const q = getComputedStyle(p); if (q.overflowX === "visible" && q.overflowY === "visible") continue; const c = p.getBoundingClientRect();
      vb.l = Math.max(vb.l, c.left); vb.t = Math.max(vb.t, c.top); vb.r = Math.min(vb.r, c.right); vb.b = Math.min(vb.b, c.bottom); }
    if (vb.r - vb.l > 2 && vb.b - vb.t > 2 && !e.closest("#side a:not(.who)")) leaves.push({ e, s, b: vb });
    let c = e; for (let k = 0; k < 3 && c; k++, c = c.parentElement) { const q = getComputedStyle(c); if (q.overflowX !== "visible" && q.overflowX !== "auto" && q.overflowX !== "scroll" && c.scrollWidth > c.clientWidth + 2) { cut.push({ s, how: q.textOverflow === "ellipsis" ? "…" : "chopped", shown: Math.round(100 * c.clientWidth / c.scrollWidth), where: name(c) }); break; }
      if (q.overflowY === "hidden" && c.scrollHeight > c.clientHeight + 4) { cut.push({ s, how: q.webkitLineClamp !== "none" ? "clamped" : "chopped below", shown: Math.round(100 * c.clientHeight / c.scrollHeight), where: name(c) }); break; } }
    if (b.right > v.w + 2 && !e.closest(".vstrip, .jstrip, .pstrip, .strip, .tvh-track, [class*=strip]")) cut.push({ s, how: "past the right edge", shown: 0, where: name(e) }); }
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) { const a = leaves[i], b = leaves[j]; if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const w = Math.min(a.b.r, b.b.r) - Math.max(a.b.l, b.b.l), h = Math.min(a.b.b, b.b.b) - Math.max(a.b.t, b.b.t); if (w > 4 && h > 5) over.push(`“${a.s.slice(0, 30)}” on “${b.s.slice(0, 30)}”`); }
  const pointer = [...document.querySelectorAll("#view *, #pages *, dialog *")].filter((e) => shown(e) && getComputedStyle(e).cursor === "pointer" && !e.closest(TV_FOCUSABLE) && !e.querySelector(TV_FOCUSABLE) && !e.closest('[tabindex="-1"]') && !(e.closest("label"))).map(name);
  return { cut, small: Object.fromEntries(Object.entries(small).map(([k, x]) => [k, [x.length, ...new Set(x)].slice(0, 5)])), over: over.slice(0, 40), pointer: [...new Set(pointer)].slice(0, 20) }; };
window.__w = { name, see, graph, text }; })()"""

F = jfs.FILM
PAGES = [("home", "#/"), ("search-tv", "#/tvsearch/the"), ("search-all", "#/search/night"), ("library", "#/jf"), ("films", "#/jf/movies"), ("shows", "#/jf/shows"), ("albums", "#/jf/music"), ("books", "#/jf/books"),
         ("films-view", f"#/jf/view/{jfs.V_FILMS}"), ("lib-search", "#/jf/search/the"), ("film", f"#/jf/item/{F}"), ("film-bare", f"#/jf/item/{hid(0x3000 + 5)}"), ("show", f"#/jf/item/{jfs.SERIES}"), ("season", f"#/jf/item/{jfs.SEASON}"),
         ("episode", f"#/jf/item/{jfs.EP1}"), ("album", f"#/jf/item/{jfs.ALBUM}"), ("book", f"#/jf/item/{jfs.BOOK}"), ("audiobook", f"#/jf/item/{hid(0x6100)}"), ("reader", f"#/jf/read/{jfs.BOOK}"), ("games", "#/games"),
         ("watch", "#/yt/home"), ("subs", "#/yt/subs"), ("live", "#/live"), ("rec", "#/yt/rec"), ("yt-search", "#/yt/search/ferry"), ("channel", f"#/channel/{CHANNEL['id']}"), ("yt-list", "#/ytlist/PL1"), ("twitch", "#/live/tw/speedy"),
         ("music", "#/music"), ("music-album", "#/album/walkalbum0"), ("your-music", "#/library"), ("playlists", "#/playlists"), ("request", "#/request"), ("ask-search", "#/request/search/lantern"), ("ask-films", "#/media"),
         ("ask-title", "#/movie/1003"), ("ask-music", "#/lidarr"), ("ask-games", "#/gamereq"), ("ask-books", "#/bookreq"), ("asked", "#/requests"), ("collections", "#/sets"), ("collection", "#/set/collection/100"), ("torrents", "#/torrents"),
         ("you", "#/you"), ("later", "#/yt/later"), ("history", "#/yt/history"), ("continue", "#/yt/continue"), ("downloaded", "#/yt/downloads"), ("offline", "#/offline"), ("tvs", "#/tvs"), ("channels", "#/yt/channels"), ("settings", "#/settings"),
         ("who", "#/who"), ("add-remote", "#/tvremote")]


class Stage:
    """Parlor with the made-up library, a TV paired to maya, who shares a household with two more people"""

    def __init__(self, out, size="1920x1080", net=True, films=300, browser=None, args=(), household=True, paired=True):
        self.out, self.net, self.exe = Path(out), net, browser or (str(SHELL) if SHELL else None)
        self.w, self.h = map(int, size.split("x"))
        self.args, self.films, self.house, self.paired = list(args), films, household, paired
        self.errors, self.console = [], []
        self.out.mkdir(parents=True, exist_ok=True)

    def __enter__(self):
        core.db()
        auth.create_user("maya", PASSWORD, True)
        auth.create_user("Bartholomew-Alexander", PASSWORD, False)
        auth.create_user("kid", PASSWORD, False)
        if self.house:
            core.db().execute("UPDATE users SET household = 1")
            core.db().execute("UPDATE users SET pin = ? WHERE name = 'kid'", (core.hash_password("4821"),))
        jfs.point(core)
        stock_library(self.films)
        self.steam = rs.stock_games()
        rs.stock_live()
        rs.stock_game_requests()
        rs.stock_book_requests()
        rs.stock_sets()
        yt.video_info = lambda vid, user_id=None, fresh=False: {**INFO, "id": vid}
        for i, v in enumerate(VIDEOS[:30]):
            card = json.dumps({k: v[k] for k in ("id", "title", "channel", "channel_id", "duration", "views")})
            core.db().execute("INSERT INTO history(user_id, video_id, item, position, watched) VALUES (1, ?, ?, ?, ?)", (v["id"], card, 30 if i % 2 else v["duration"], time.time() - i * 5000))
            if i % 2:
                core.db().execute("INSERT INTO later(user_id, video_id, item, added) VALUES (1, ?, ?, ?)", (v["id"], card, time.time() - i))
        for i in range(9):
            core.db().execute("INSERT INTO subs(user_id, channel_id, name, avatar, added) VALUES (1, ?, ?, NULL, ?)", (f"UC{i:022d}", f"Channel number {i} with a name", time.time()))
        folder = env.TMP / "music" / "The Gulls" / "Harbor"
        folder.mkdir(parents=True, exist_ok=True)
        for n, title in enumerate(["Dawn", "Gale", "A Song Whose Title Goes On Rather Longer Than the Song Itself"], 1):
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency={300 + 90 * n}:duration=20", "-metadata", f"title={title}", "-metadata", "artist=The Gulls", "-metadata", "album_artist=The Gulls",
                            "-metadata", "album=Harbor", "-metadata", f"track={n}", "-c:a", "libmp3lame", "-b:a", "96k", str(folder / f"{n:02d} - {title}.mp3")], check=True)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.up()
        self.base = f"http://127.0.0.1:{self.port}"
        self.pw = sync_playwright().start()
        self.b = self.pw.chromium.launch(executable_path=self.exe, args=["--autoplay-policy=no-user-gesture-required", *self.args])
        self.ctx = self.context()
        self.tv = self.ctx.new_page()
        self.tv.on("pageerror", lambda e: self.errors.append(f"{self.where()}: {e}"))
        self.tv.on("dialog", self.dialog)
        self.dialogs = []
        self.answer = True
        self.tv.goto(self.base + "/tv")
        self.tv.wait_for_selector("#tvCode", timeout=30000)
        if self.paired:
            self.pair()
        return self

    def up(self):
        self.server = rs.uvicorn.Server(rs.uvicorn.Config(_wrap(env.yeerr.app), host="127.0.0.1", port=self.port, log_level="error"))
        threading.Thread(target=self.server.run, daemon=True).start()
        while not self.server.started:
            time.sleep(.05)

    def gone(self, on=True):
        """the TV loses its network, or gets it back (Parlor is never restarted in here: its event hub belongs to the first server's loop)"""
        self.ctx.set_offline(on)

    def context(self, **kw):
        ctx = self.b.new_context(**{"viewport": {"width": self.w, "height": self.h}, "color_scheme": "dark", **kw})
        ctx.route(re.compile(r"^https://"), outside if self.net else lambda r: r.abort())
        return ctx

    def dialog(self, d):
        self.dialogs.append((d.type, d.message))
        d.accept() if self.answer else d.dismiss()

    def person(self, name="maya", phone=True):
        """a signed-in phone (or computer)"""
        ctx = self.context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True) if phone else self.context(viewport={"width": 1280, "height": 800})
        p = ctx.new_page()
        p.on("dialog", lambda d: d.accept())
        p.goto(self.base + "/")
        p.wait_for_selector("#gateForm")
        p.fill("#gName", name)
        p.fill("#gPw", PASSWORD)
        p.click("#gateForm .primary")
        p.wait_for_selector("#gateForm", state="detached", timeout=30000)
        return p

    def pair(self):
        code = self.tv.inner_text("#tvCode").replace("\n", "").replace(" ", "")
        self.phone = self.person()
        self.phone.evaluate("(code) => post('/api/tv/pair', { code, name: 'Living room' })", code)
        for x in [n for n, *_ in rs.LIVE] + ["napper"]:
            self.phone.evaluate("(login) => post('/api/live/tw/follows', { login }).catch(() => {})", x)
        self.phone.evaluate("(k) => put('/api/settings', { steam_key: k }).catch(() => {})", rs.KEY)
        self.tv.wait_for_function("typeof tvMe !== 'undefined' && ME && tvMe && tvMe.name === 'Living room'", timeout=30000)
        self.tv.wait_for_timeout(800)

    def __exit__(self, *a):
        for f in (self.b.close, self.pw.stop):
            try:
                f()
            except Exception:
                pass
        self.server.should_exit = self.server.force_exit = True
        self.steam.shutdown()
        jfs.JF.shutdown()

    # -- the TV
    def js(self, code, arg=None):
        return self.tv.evaluate(code, arg)

    def where(self):
        try:
            return self.tv.url.split("#")[-1]
        except Exception:
            return "?"

    def press(self, key, times=1, gap=60):
        for _ in range(times):
            self.tv.keyboard.press(key)
            self.tv.wait_for_timeout(gap)

    def focus(self):
        self.js(LOOK)
        return self.js("__w.see()")

    def settle(self, ms=500):
        try:
            self.tv.wait_for_function("!document.querySelector('#view > .note .spin') && !document.querySelector('#view .skel')", timeout=15000)
        except Exception:
            pass
        self.tv.wait_for_timeout(ms)

    def open(self, hash_, ms=700):
        self.js("(h) => { location.hash = h; }", hash_)
        self.settle(ms)

    def shot(self, name):
        self.tv.screenshot(path=str(self.out / f"{name}.png"))


def reach(g, start):
    """what the arrows get to from there"""
    to = {}
    for a, d, b in g["edges"]:
        to.setdefault(a, []).append(b)
    seen, todo = {start}, [start]
    while todo:
        for b in to.get(todo.pop(), []):
            if b not in seen and b >= 0:
                seen.add(b)
                todo.append(b)
    return seen


def odd(g):
    """arrows that leave the line they were on, or step over a row of controls"""
    out, n = [], g["nodes"]
    for a, d, b in g["edges"]:
        p, q = n[a].get("rect"), n[b].get("rect") if b >= 0 else None
        if not p or not q or n[a]["menu"] or n[b]["menu"]:
            continue
        if d in ("left", "right"):
            if min(p["b"], q["b"]) - max(p["t"], q["t"]) <= 0:
                out.append({"why": "leaves its line", "key": d, "from": n[a]["name"], "to": n[b]["name"], "by": round(q["t"] - p["t"])})
        else:
            lo, hi = (p["b"], q["t"]) if d == "down" else (q["b"], p["t"])
            over = [m for i, m in enumerate(n) if m.get("rect") and not m["menu"] and i not in (a, b) and m["rect"]["t"] >= lo - 2 and m["rect"]["b"] <= hi + 2 and not m.get("lost")]
            if over:
                out.append({"why": "steps over", "key": d, "from": n[a]["name"], "to": n[b]["name"], "over": [m["name"] for m in over[:3]], "count": len(over)})
    return out


def look_at(s, name, hash_):
    r = {"page": name, "hash": hash_}
    s.open("#/you", 300)
    before = len(s.errors)
    s.open(hash_)
    s.js(LOOK)
    r["at"] = s.js("location.hash")
    r["start"] = s.focus()
    s.shot(name)
    r["title"] = s.js("document.querySelector('#view h1')?.innerText || ''")
    r["text"] = s.js("__w.text()")
    g = s.js("__w.graph()")
    r["controls"], r["listed"] = len(g["nodes"]), g["more"]
    start = next((i for i, n in enumerate(g["nodes"]) if n["name"] == r["start"]["name"]), None)
    got = reach(g, start) if start is not None else set()
    r["unreachable"] = [n["name"] for i, n in enumerate(g["nodes"]) if i not in got and not n["menu"]] if start is not None else ["(the focus started on nothing)"]
    menu = {i for i, n in enumerate(g["nodes"]) if n["menu"]}
    lefts = {a: b for a, d, b in g["edges"] if d == "left"}

    def out_left(i):
        seen = set()
        while i in lefts and i not in seen:
            seen.add(i)
            i = lefts[i]
        return i in menu
    r["no_way_to_menu"] = [g["nodes"][i]["name"] for i in got - menu if not out_left(i)]
    deg = {}
    for a, d, b in g["edges"]:
        deg.setdefault(a, set()).add(d)
    r["dead_ends"] = [n["name"] for i, n in enumerate(g["nodes"]) if not deg.get(i) and not n.get("refuses")]
    r["bad"] = [{k: n[k] for k in ("name", "lost", "covered", "ring", "partly", "refuses", "error") if n.get(k)} for n in g["nodes"] if not n["menu"] and any(n.get(k) for k in ("lost", "covered", "partly", "refuses", "error"))]
    r["ring_cut"] = [[n["name"], n["ring"]] for n in g["nodes"] if n.get("ring")]
    r["odd"] = odd(g)
    # how much of the page the arrows can show: down with real keys until it stops
    s.js("tvLand([...document.querySelectorAll('#view ' + 'a[href], #view button, #view input, #view select')].filter(tvShown)); scrollTo(0, 0)")
    seen, last, same = 0, None, 0
    for _ in range(80):
        y = s.js("[scrollY, innerHeight, document.documentElement.scrollHeight, __w.name(document.activeElement)]")
        if last and y[0] - last > y[1]:
            seen = max(seen, y[0] - last - y[1])
        if last == y[0]:
            same += 1
        else:
            same = 0
        if same > 6:
            break
        last = y[0]
        s.press("ArrowDown", 1, 25)
    r["scroll"] = {"end": round(y[0] + y[1]), "page": round(y[2]), "gap": round(seen), "last": y[3]}
    s.shot(name + "-end")
    # Back: open something two thirds down the page, come back
    s.open(hash_)
    s.js(LOOK)
    pick = s.js("""() => { const l = [...document.querySelectorAll('#view a[href^="#/"]')].filter((a) => tvShown(a) && a.tabIndex >= -0 && a.matches(TV_FOCUSABLE) && !a.matches('[data-swap]') && !/jf\\/play|\\/watch\\//.test(a.getAttribute('href')));
        const e = l[Math.floor(l.length * .66)]; if (!e) return null; e.focus(); e.scrollIntoView({ block: 'nearest' }); return [__w.name(e), scrollY, l.length]; }""")
    if pick:
        s.press("Enter")
        s.settle(400)
        there = s.js("location.hash")
        s.press("Escape")
        s.settle(700)
        r["back"] = {"from": pick[0], "of": pick[2], "opened": there, "returned": s.js("location.hash"), "focus": s.focus()["name"], "scroll": [round(pick[1]), round(s.js("scrollY"))]}
        r["back"]["same"] = r["back"]["focus"] == pick[0]
    r["errors"] = s.errors[before:]
    return r


def main():
    args = sys.argv[1:]
    opt = lambda k, d: args[args.index(k) + 1] if k in args else d  # noqa: E731
    only = opt("--only", "").split(",") if "--only" in args else None
    rest = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] not in ("--only", "--size"))]
    out = Path(rest[0] if rest else tempfile.mkdtemp(prefix="walk-tv-")).resolve()
    found = []
    with Stage(out, opt("--size", "1920x1080"), net="--no-net" not in args) as s:
        for name, hash_ in PAGES:
            if only and name not in only:
                continue
            t0 = time.time()
            try:
                r = look_at(s, name, hash_)
            except Exception as err:
                r = {"page": name, "hash": hash_, "crash": str(err)[:300]}
            found.append(r)
            print(f"{name:13} {time.time() - t0:5.1f} s  " + (r.get("crash") or f"starts {r['start']['name'][:50]} | {r['controls']} controls, {len(r['unreachable'])} unreachable, {len(r['bad'])} hidden or covered, "
                  f"{len(r['ring_cut'])} rings cut, {len(r['odd'])} odd, back {'-' if 'back' not in r else 'same' if r['back']['same'] else 'LOST'}"), flush=True)
            (out / "walk.json").write_text(json.dumps(found, indent=1, ensure_ascii=False))
        print("page errors:", s.errors or "none")
    broken = [r["page"] for r in found if r.get("crash") or r.get("unreachable") or r["start"].get("lost") or not r.get("back", {}).get("same", True)]
    print(f"{len(found)} pages; with something the keys can't do: {len(broken)}: {', '.join(broken)}")
    return 1 if broken else 0


if __name__ == "__main__":
    code = main()
    sys.stdout.flush()
    os.chdir(_TMP)
    for made in (env.TMP, jfs.MEDIA, rs.live_standin.SEG, rs.OUT):  # this run's own made-up files, some 200 MB
        shutil.rmtree(made, ignore_errors=True)
    os._exit(code)  # the stand-ins' threads hold a normal exit
