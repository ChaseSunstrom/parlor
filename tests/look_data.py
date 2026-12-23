"""The made-up household tests/look.py shoots: a library of 240 films, 60 shows, 90 albums and 40 books in the Jellyfin
stand-in, and answers for everything Parlor would ask YouTube, Seerr, Spotify, Lidarr, Steam, Open Library and Twitch
for. Names have the lengths real ones have (one letter, sixty, accents), some have no picture, some are part-watched.
MODE turns the same pages empty, failing or slow. Nothing here is a real title, person or address."""
import json
import random
import re
import threading
import time
from urllib.parse import parse_qs, unquote, urlparse

import jf_standin as jfs
import look_art as art
from jf_standin import T, hid

NOW = time.time()
DAY = 86400
MODE: dict = {}  # each browser's thread -> rich | empty | error | slow

FILMS = """Night Train|The Extraordinary and Mostly True Life of Cordelia Vane|M|Salt|Seventh Harbour|Överlevarna|Paper Lanterns|Quiet Engines|Winter Orchard|Glass Meridian
A Small Weather|Copper Bay|The Long Lamp|Ostfriesland: A Winter Among the Tidal Flats|2:47|Hollow|The Cartographer's Daughter|Low Tide|The Man Who Repaired Bridges|Kestrel
Everything We Left on the Ferry|Amber Signal|No Vacancy at the Hotel Meridian|Tin Stars|Undertow|Last Light Over Marrow Hill|The Understudy|Nine Keys|Saturday, Late|Moth
Sleepless in the Valley of the Kings: Part Two|Orchard Road|The Beekeeper's War|Static|Dovetail|A Door in the Fog|Red Clay|The Lighthouse Ledger|Halfway House|Iron Season""".replace("\n", "|").split("|")
A = "Silent Broken Northern Second Crimson Borrowed Distant Hidden Velvet Restless".split()
B = "Harbour Orchard Signal Lantern Atlas Meridian Ferry Cathedral Summer Province".split()
SHOWS = """Harbour Lights|Tin Kingdom|Field Notes from the End of the World|Midnight Ferry|The Quarry Club|Slow Orbit|Precinct Nine|Hearts & Ledgers|Low Country|The Understaffed Hospital on Elm Street
Vigil|Northbound|Kitchen Table Politics|Saltmarsh|The Glassblowers|Wolf Hour""".replace("\n", "|").split("|")
EPS = ["Low Tide", "Fog Bell", "The One Where Nobody Answers the Telephone and the Ferry Leaves Without Them", "Ballast", "A Quiet Word", "Undertow", "The Keeper's Second Letter", "Landfall", "Slack Water", "Homecoming"]
ALBUMS = [("Quiet Hours", "The Lamps"), ("Low Tide Radio", "Marlow & Wren"), ("Paper Sun", "Ines Okoro"), ("Songs for a House With No Upstairs Neighbours", "The Gulls"), ("Kite Season", "Hollow Pines"),
          ("Slow Orbit", "Cass Delamere"), ("II", "Tin Lantern"), ("Live at the Old Ropeworks, November 1974 (Remastered)", "The Harbour City Philharmonic & Choir"), ("Ember", "Noor"), ("Northern Lines", "The Gulls")]
SONGS = ["First Light", "Second Wind", "The Lamplighter's Waltz (feat. Marlow & Wren)", "Kettle", "Every Road I Ever Drove at Night", "Hush", "Paper Boats", "Rooms", "Half a World Away From the Nearest Telephone", "Slow Goodbye", "Coda"]
BOOKS = ["The Keeper", "Salt & Ledger", "An Orchard Year", "The Cartographer's Wife", "A Field Guide to Rain, Fog and Other Weather You Can Stand In", "Tin Stars", "Moth Signal", "Small Hours"]
VIDEOS = [("Restoring a harbour clock that hasn't run since 1911", "Tin Workshop"), ("A week on the night ferry", "Slow Orbit"), ("Bread in a cast iron pot, no kneading, no mixer, no excuses (full recipe in the description)", "Kettle & Crow"),
          ("How lighthouses talk", "Field Notes"), ("Sketching rooftops in the rain", "Paper Sun"), ("The quarry at dawn [4K]", "Field Notes"), ("Fixing a film camera from the bottom of a lake", "Tin Workshop"),
          ("Salt flats by bicycle", "Slow Orbit"), ("Twelve chords, one song", "The Lamps"), ("A small boat, a long river: twenty-one days alone from source to sea", "Slow Orbit"), ("Maps", "Paper Sun"),
          ("Winter soup, three ways", "Kettle & Crow"), ("I walked across an island in one day", "Northbound Walks"), ("The strangest staircase in the country", "Buildings, Explained"), ("Why bridges hum", "Buildings, Explained"), ("Night market", "Kettle & Crow")]
PEOPLE = [("Ada Brook", "The Conductor"), ("Tomas Reyes", "The Passenger in Seat 14"), ("Ines Okoro", "Marguerite Delacroix-Whitfield"), ("Per Holm", "Porter"), ("Lena Voss", "Dr. Amsel"), ("Mira Kane", "Young Cordelia"),
          ("Kenji Arroyo", "Stationmaster"), ("Odile Brandt", "Director"), ("Colm Raines", "Writer")]
PLOT = ["A sleeper car, a missing ticket and a conductor who has seen it all before. When the line is closed by snow, eleven strangers find that each of them has been sent the same letter, and that only one of them will be allowed to answer it.",
        "A quiet story about a small place and the people who keep it going.", "Two sisters inherit a ferry, its debts and its one remaining passenger.",
        "In the last winter before the dam, a surveyor is sent to count the houses that will be lost. He finds one more than the map says there should be, and somebody living in it who has no intention of leaving, whatever the water does."]
GENRES = ["Drama", "Mystery", "Comedy", "Science fiction", "Thriller", "Documentary", "Adventure", "Romance"]
r0 = random.Random(7)
FILM, SHOW, ALBUM, BOOK = hid(0x3001), hid(0x5000), hid(0x6000), hid(0x7000)  # the film with the long name is the one to look at
PLAIN = hid(0x3003)
SEASON = hid(0x5100)


def names(first, n):
    more = [f"The {a} {b}" if (i + j) % 3 else f"{a} {b}" for i, a in enumerate(A) for j, b in enumerate(B)]
    more += [f"{a} {b}: {x}" for x in ("The Return", "Part One of a Very Long Goodbye") for a, b in zip(A, B[3:] + B[:3])]
    return (first + more + [f"{m} {k}" for k in ("II", "III") for m in more])[:n]


def stock():
    """the Jellyfin stand-in's shelves, filled"""
    items = jfs.ITEMS
    keep = {k: dict(items[k]) for k in (jfs.S1,)}
    items.clear()

    def add(iid, name, kind, view, art_=True, **more):
        items[iid] = {"Id": iid, "Name": name, "Type": kind, "_view": view, **({"ImageTags": {"Primary": "p"}} if art_ else {}), **more}
        if kind in ("Movie", "Series", "Season", "Episode") and art_:
            items[iid]["BackdropImageTags"] = ["b"]
        return items[iid]

    for i, name in enumerate(names(FILMS, 240)):
        add(hid(0x3000 + i), name, "Movie", jfs.V_FILMS, i % 17 != 8, ProductionYear=2025 - (i * 7) % 60, RunTimeTicks=(82 + (i * 13) % 75) * 60 * T, Genres=[GENRES[i % 8], GENRES[(i * 3 + 1) % 8]],
            CommunityRating=round(5.4 + (i * 0.37) % 3.9, 1), OfficialRating=["PG", "PG-13", "R", "G"][i % 4], Overview=PLOT[i % 4], People=[{"Name": n, "Role": x} for n, x in PEOPLE], _file="film.mp4")
        if i in (1, 4, 9, 14, 21, 33):
            jfs.STATE[hid(0x3000 + i)] = {"PlaybackPositionTicks": int(items[hid(0x3000 + i)]["RunTimeTicks"] * [.35, .72, .08, .91, .5, .2][(1, 4, 9, 14, 21, 33).index(i)])}
        elif i % 5 == 2:
            jfs.STATE[hid(0x3000 + i)] = {"Played": True}
        if i % 11 == 3:
            jfs.STATE.setdefault(hid(0x3000 + i), {})["IsFavorite"] = True
    for i, name in enumerate(names(SHOWS, 60)):
        add(hid(0x5000 + i), name, "Series", jfs.V_SHOWS, i % 13 != 7, ProductionYear=2025 - i % 20, Overview=PLOT[(i + 1) % 4], Genres=[GENRES[(i + 2) % 8]], CommunityRating=round(6 + (i * .31) % 3, 1), OfficialRating="TV-14",
            People=[{"Name": n, "Role": x} for n, x in PEOPLE[:6]])
    for s in range(4):
        add(hid(0x5100 + s), f"Season {s + 1}" if s < 3 else "Specials and Behind the Scenes", "Season", None, s != 2, SeriesId=SHOW, SeriesName=SHOWS[0], IndexNumber=s + 1, Overview=PLOT[2])
        for e, name in enumerate(EPS):
            iid = hid(0x5200 + s * 16 + e)
            add(iid, name, "Episode", None, e != 5, SeriesId=SHOW, SeriesName=SHOWS[0], SeasonId=hid(0x5100 + s), ParentIndexNumber=s + 1, IndexNumber=e + 1, RunTimeTicks=(41 + e) * 60 * T, Overview=PLOT[(e + s) % 4], _file="film.mp4")
            if s == 0 and e < 3:
                jfs.STATE[iid] = {"Played": True}
            if s == 0 and e == 3:
                jfs.STATE[iid] = {"PlaybackPositionTicks": 17 * 60 * T}
    for i in range(90):
        name, by = ALBUMS[i % 10] if i < 10 else (names(["Rooms"], 90)[i], ALBUMS[i % 10][1])
        add(hid(0x6000 + i), name, "MusicAlbum", jfs.V_MUSIC, i % 14 != 6, AlbumArtist=by, Artists=[by], ProductionYear=2024 - i % 50)
    for i, name in enumerate(SONGS):
        items[hid(0x6200 + i)] = {**keep[jfs.S1], "Id": hid(0x6200 + i), "Name": name, "Artists": ["The Lamps"] + (["Marlow & Wren"] if i == 2 else []), "Album": "Quiet Hours", "AlbumId": ALBUM, "IndexNumber": i + 1, "RunTimeTicks": (150 + 23 * i) * T,
                                  "_file": "song1.mp3"}
    for i, (_, by) in enumerate(ALBUMS):
        add(hid(0x6300 + i), by, "MusicArtist", None, i != 3, Overview=PLOT[1])
    for i in range(40):
        add(hid(0x7000 + i), names(BOOKS, 40)[i], "Book", jfs.V_BOOKS, i % 9 != 4, ProductionYear=2020 - i, Overview=PLOT[i % 4], _file="book.epub")
    for v in jfs.VIEWS:
        v["Name"] = {"Books": "Books and Audiobooks"}.get(v["Name"], v["Name"])
    original = jfs.StandIn.do_GET

    def do_get(self):
        u = urlparse(self.path)
        q = {k.lower(): v[0] for k, v in parse_qs(u.query).items()}
        if f'Token="{jfs.KEY}"' not in (self.headers.get("Authorization") or ""):
            return original(self)
        every, state = list(items.values()), lambda i: jfs.STATE.get(i["Id"], {})  # noqa: E731
        some = lambda xs: self.send(200, {"Items": [jfs.public(i) for i in xs], "TotalRecordCount": len(xs)})  # noqa: E731
        if m := re.fullmatch(r"/Items/(\w+)/Images/(\w+)(?:/\d+)?", u.path):
            it = items.get(m[1]) or next((v for v in jfs.VIEWS if v["Id"] == m[1]), None)
            if it:
                kind = it.get("Type")
                shape = "hero" if "Backdrop" in m[2] else "wide" if kind in ("Episode", "CollectionFolder") else "square" if kind in ("MusicAlbum", "Audio", "MusicArtist") else "poster"
                name = f"{it['Name']} {it.get('ParentIndexNumber', '')}" if kind == "Episode" else SHOWS[0] if kind == "Season" and shape == "hero" else it["Name"]
                return self.send(200, body=art.picture(name, shape, shape in ("poster", "square") and kind != "MusicArtist", (it.get("Artists") or [""])[0]), ctype="image/jpeg")
        if m := re.fullmatch(r"/Items/(\w+)/Similar", u.path):
            return some([i for i in every if i["Type"] == items[m[1]]["Type"]][20:32])
        if m := re.fullmatch(r"/Shows/(\w+)/(Seasons|Episodes)", u.path):
            return some([i for i in every if i.get("SeriesId") == m[1] and i["Type"] == m[2][:-1] and i.get("SeasonId", q.get("seasonid")) == q.get("seasonid", i.get("SeasonId"))])
        if u.path == "/Shows/NextUp":
            return some([items[hid(0x5203)]] if q.get("seriesid") == SHOW else [] if q.get("seriesid") else [items[hid(0x5203)], *(items[hid(0x5210 + n)] for n in range(5))])
        if u.path == "/UserItems/Resume":
            return some([i for i in every if state(i).get("PlaybackPositionTicks") and not state(i).get("Played")])
        if u.path == "/Items/Latest":
            return self.send(200, [jfs.public(i) for i in every if i.get("_view") == q.get("parentid")][:int(q.get("limit", 16))])
        if u.path == "/Items":
            xs = every
            if q.get("artistids"):
                xs = [i for i in xs if i["Type"] == "MusicAlbum" and items[q["artistids"]]["Name"] in i.get("Artists", [])]
            elif q.get("parentid"):
                xs = [i for i in xs if i.get("_view") == q["parentid"] or i.get("AlbumId") == q["parentid"]]
            if q.get("includeitemtypes"):
                xs = [i for i in xs if i["Type"] in q["includeitemtypes"].split(",")]
            if q.get("searchterm"):
                xs = [i for i in xs if q["searchterm"].lower() in i["Name"].lower()]
            f = q.get("filters", "")
            xs = [i for i in xs if ("IsFavorite" not in f or state(i).get("IsFavorite")) and ("IsResumable" not in f or state(i).get("PlaybackPositionTicks")) and ("IsUnplayed" not in f or not state(i).get("Played"))]
            key = {"SortName": lambda i: re.sub(r"^(the|a) ", "", i["Name"].lower()), "ProductionYear": lambda i: i.get("ProductionYear", 0), "CommunityRating": lambda i: i.get("CommunityRating", 0)}.get(q.get("sortby"))
            if key:
                xs = sorted(xs, key=key, reverse=q.get("sortorder") == "Descending")
            at, n = int(q.get("startindex", 0)), int(q.get("limit", 200))
            return self.send(200, {"Items": [jfs.public(i) for i in xs[at:at + n]], "TotalRecordCount": len(xs)})
        return original(self)

    jfs.StandIn.do_GET = jfs.StandIn.do_HEAD = do_get


# ---------------------------------------------------------------- what the outside services would answer

pic = lambda name, size="w342": f"https://image.tmdb.org/t/p/{size}/{name.replace('/', ' ')}.jpg"  # noqa: E731
cover = lambda name: f"https://i.scdn.co/image/{name}.jpg"  # noqa: E731
ASKED = ["available", None, None, "processing", None, "pending", None, None, "partial", None, None, "declined"]


def vid(i, **more):
    t, c = VIDEOS[i % 16]
    return {"id": f"lookvid{i:04d}", "title": t, "channel": c, "channel_id": f"UC{i % 16:022d}", "duration": [754, 3725, 61, 1290, 45 * 60 + 9][i % 5], "views": [812, 41_200, 1_930_000, 77][i % 4] * (i + 1),
            "published": NOW - DAY * (i * i * .7 + .2), "thumb": f"https://i.ytimg.com/vi/lookvid{i:04d}/mqdefault.jpg", "downloaded": i % 6 == 4, "later": i % 5 == 1, **more}


def title(i, kind="movie", **more):
    name = (FILMS if kind == "movie" else SHOWS)[(i * 7 + 3) % (40 if kind == "movie" else 16)]
    return {"type": kind, "id": 1000 + i, "title": name, "year": str(2026 - i % 30), "rating": round(5.8 + (i * .43) % 3.6, 1) if i % 7 else None, "overview": PLOT[i % 4],
            "poster": None if i % 9 == 5 else pic(name), "backdrop": pic(name, "w1280"), "status": ASKED[i % 12] or "unknown", "requested": ASKED[i % 12] == "pending", **more}


titles = lambda n, at=0: [title(at + i, "tv" if i % 3 == 2 else "movie") for i in range(n)]  # noqa: E731
people = [{"id": 50 + i, "name": n, "role": x, "photo": None if i == 3 else pic(n, "w185")} for i, (n, x) in enumerate(PEOPLE)]
albums = lambda n, at=0: [{"id": f"alb{at + i}", "name": ALBUMS[(at + i) % 10][0], "artists": [{"id": f"art{i % 10}", "name": ALBUMS[(at + i) % 10][1]}], "image": None if i == 6 else cover(ALBUMS[(at + i) % 10][0]), "year": 2024 - i, "type": "album"} for i in range(n)]  # noqa: E731
tracks = lambda n: [{"id": f"trk{i}", "name": SONGS[i % 11], "artists": [{"id": f"art{i}", "name": ALBUMS[i % 10][1]}], "album": {"id": f"alb{i}", "name": ALBUMS[i % 10][0]}, "ms": 151_000 + i * 17_000, "image": cover(ALBUMS[i % 10][0]), "explicit": i % 4 == 1} for i in range(n)]  # noqa: E731
GAMES = ["Lantern Run", "Orbital Ferry", "Salt Flats Racing", "Kettle & Crow: A Very Small Restaurant Simulator", "Tiny Harbour", "Moss Kingdom", "Paper Pilots", "Deep Library", "Night Courier", "Hollow Pines", "Clockwork Orchard", "Slow Orbit"]
game = lambda i: {"id": 700 + i, "title": GAMES[i % 12], "year": 2026 - i % 9, "rating": 71 + i * 2, "poster": f"https://shared.akamai.steamstatic.com/poster/{GAMES[i % 12]}.jpg", "status": [None, "pending", None, "downloading", "available", None][i % 6]}  # noqa: E731
book = lambda i: {"id": f"OL{i}W", "title": names(BOOKS, 40)[i], "author": PEOPLE[i % 9][0], "year": 2015 - i * 4, "poster": None if i % 8 == 3 else f"https://covers.openlibrary.org/b/{names(BOOKS, 40)[i]}.jpg", "status": [None, None, "available", None, "searching"][i % 5]}  # noqa: E731
asked = [{"id": i, **{k: title(i, "tv" if i % 3 == 2 else "movie")[k] for k in ("title", "year", "poster", "backdrop", "type")}, "tmdb": 1000 + i, "status": s, "media": m, "by": "maya", "mine": True, "created": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(NOW - DAY * (i + .3))),
          "seasons": [1, 2, 3] if i % 3 == 2 else []} for i, (s, m) in enumerate([("pending", "unknown"), ("approved", "processing"), ("approved", "available"), ("declined", "unknown"), ("approved", "partial"), ("approved", "available")])]
live = [{"login": n, "name": n.title(), "avatar": f"https://static-cdn.jtvnw.net/{n}-avatar.jpg", "followed": True, "about": "Practising runs every night until one of them is good.", "live": {"title": t, "viewers": v, "game": g, "preview": f"https://static-cdn.jtvnw.net/{n}-preview.jpg"} if v else None}
        for n, t, g, v in [("speedy", "Speedrun practice: any% until the sun comes up or I do", "Retro", 321), ("nightowl", "Late-night lo-fi to read to", "Music", 18400), ("tinkerer", "Building a tiny synth from scratch", "Science & Technology", 212), ("panfry", "", "", 0)]]
set_ = lambda i, kind="collection": {"kind": kind, "id": 100 + i, "name": ["The Lantern Saga", "Night Train Collection", "The Salt Road Trilogy and Other Stories", "Glass Meridian Collection", "Copper Bay"][i % 5], "poster": pic(FILMS[i % 40]), "have": i % 3, "logo": None}  # noqa: E731

VIDEO = {**vid(2), "verified": True, "followers": 1_240_000, "subscribed": False, "likes": 48_210, "comments": 1312, "category": "Howto & Style", "live_status": None, "live": None, "thumbnail": "https://i.ytimg.com/vi/lookvid0002/hq720.jpg", "position": 0, "music": None,
         "description": "The whole thing takes ten minutes of your time and eighteen hours of the dough's.\n\n0:00 What you need\n2:15 Mixing\n6:40 The long wait\n9:05 Folding\n\nFlour, water, salt, a pinch of yeast and a pot with a lid.\nhttps://example.test/recipe\n\nThanks for watching.",
         "chapters": [{"start": 0, "title": "What you need"}, {"start": 135, "title": "Mixing, and why you should stop sooner than you think"}, {"start": 400, "title": "The long wait"}, {"start": 545, "title": "Folding"}],
         "heatmap": [[i * 12, i * 12 + 12, abs((i * 37) % 20 - 10) / 10] for i in range(60)], "captions": [{"lang": "en", "name": "English"}], "downloaded": None, "duration": 754,
         "video": [{"id": "v1080", "height": 1080, "fps": 30, "codec": "avc1", "hdr": False, "mime": 'video/mp4; codecs="avc1.42c01e"'}], "audio": [{"id": "a1", "codec": "mp4a", "abr": 128, "mime": 'audio/mp4; codecs="mp4a.40.2"'}], "muxed": []}

ROUTES = [  # path, its answer, its empty answer
    (r"/api/seerr/status", {"connected": True, "version": "2.1.0"}, None),
    (r"/api/yt/feed", {"items": [vid(i) for i in range(30)], "channels": 14, "failed": ["Slow Orbit"]}, {"items": [], "channels": 0, "failed": []}),
    (r"/api/yt/recommended", {"items": [vid(i + 5) for i in range(20)], "source": "local"}, {"items": [], "source": "none"}),
    (r"/api/yt/(related|topic).*", {"items": [vid(i + 9) for i in range(16)]}, {"items": []}),
    (r"/api/yt/search", {"items": [{"type": "channel", "id": "UC1", "name": "Buildings, Explained", "handle": "@buildingsexplained", "followers": 812_000, "avatar": "https://yt3.ggpht.com/Buildings", "subscribed": False},
                                   {"type": "channel", "id": "UC2", "name": "Tin Workshop", "handle": "@tin", "followers": 9_100, "avatar": "https://yt3.ggpht.com/Tin", "subscribed": True}] + [{**vid(i), "type": "video"} for i in range(16)]}, {"items": []}),
    (r"/api/yt/library", {"items": [vid(i, size=812_000_000 + i * 9e7, quality="1080", keep=i == 1, expires=NOW + DAY * (i + 1) if i % 3 == 0 else None, mine=True) for i in range(9)], "used": 61_000_000_000, "disk": {"free": 412_000_000_000}}, {"items": [], "used": 0, "disk": None}),
    (r"/api/yt/channel/.*", {"id": "UC1", "name": "Buildings, Explained", "handle": "@buildingsexplained", "followers": 812_000, "avatar": "https://yt3.ggpht.com/Buildings", "banner": pic("Buildings banner", "w1280"), "subscribed": True, "description": PLOT[3], "items": [{**vid(i), "type": "video"} for i in range(18)]}, None),
    (r"/api/yt/video/.*", VIDEO, None), (r"/api/yt/segments/.*", [{"category": "sponsor", "action": "skip", "start": 210, "end": 260}], []),
    (r"/api/yt/comments/.*", {"items": [{"author": "@mossy", "avatar": None, "published": NOW - DAY, "text": "Made this twice this week. The second one was better.", "likes": 214, "replies": []}]}, {"items": []}),
    (r"/api/yt/downloads", [{"job": "1", "id": "lookvid0003", "title": VIDEOS[3][0], "channel": VIDEOS[3][1], "kind": "video", "quality": "1080", "status": "downloading", "progress": 42, "size": 812_000_000, "speed": 6_400_000, "eta": 74},
                            {"job": "2", "id": "lookvid0006", "title": VIDEOS[6][0], "channel": VIDEOS[6][1], "kind": "video", "quality": "best", "status": "failed", "error": "YouTube asked for a sign-in"}], []),
    (r"/api/me/history", {"items": [vid(i, position=[90, 1200, 20, 700][i % 4], watched=NOW - DAY * i) for i in range(12)]}, {"items": []}), (r"/api/me/later", {"items": [vid(i + 3, later=True) for i in range(7)]}, {"items": []}),
    (r"/api/me/subs", [{"channel_id": f"UC{i}", "name": c, "avatar": f"https://yt3.ggpht.com/{c}", "added": NOW - DAY * 90 * (i + 1)} for i, c in enumerate(dict.fromkeys(c for _, c in VIDEOS))], []),
    (r"/api/me/topics", {"topics": ["woodworking", "long-distance trains", "chess"], "suggested": ["pottery", "astronomy"]}, {"topics": [], "suggested": ["pottery"]}),
    (r"/api/seerr/discover", {"trending": titles(18), "movies": [title(i + 20) for i in range(18)], "tv": [title(i + 3, "tv") for i in range(14)], "upcoming": [title(i + 30, year="2027") for i in range(10)], "upcoming_tv": [title(i, "tv") for i in range(8)]},
     {"trending": [], "movies": [], "tv": [], "upcoming": [], "upcoming_tv": []}),
    (r"/api/seerr/(discover/.*|search)", {"items": titles(20) + [{"type": "person", **p, "known_for": ["Night Train", "Salt"]} for p in people[:5]], "pages": 3, "total": 60}, {"items": [], "pages": 0}),
    (r"/api/seerr/movie/.*", {**title(1), "title": FILMS[1], "status": "unknown", "tagline": "Every word of it happened to somebody.", "runtime": 143, "certification": "PG-13", "genres": ["Drama", "Mystery", "Comedy"], "can_request": True, "crew": [{"id": 57, "role": "Director", "name": "Odile Brandt"}, {"id": 58, "role": "Writer", "name": "Colm Raines"}],
                              "cast": people, "trailer": {"id": "lookvid0001"}, "watch": [], "collection": {"id": 100, "name": "The Lantern Saga"}, "seasons": [], "requests": [], "recommended": titles(12, 4), "studios": [{"id": 7, "name": "Harbour Pictures"}], "networks": [], "keywords": [{"id": 5, "name": "snowed in"}, {"id": 6, "name": "based on a letter"}]}, None),
    (r"/api/seerr/tv/.*", {**title(2, "tv"), "status": "partial", "runtime": 47, "certification": "TV-14", "genres": ["Drama"], "can_request": True, "crew": [], "cast": people[:6], "trailer": None, "watch": [], "collection": None, "seasons_count": 4, "network": "Tin Channel", "show_status": "Returning",
                           "seasons": [{"number": n, "name": f"Season {n}", "air": str(2020 + n), "episodes": 10, "poster": pic(f"season {n}"), "status": s} for n, s in ((1, "available"), (2, "available"), (3, "pending"), (4, "missing"))],
                           "requests": [{"by": "maya", "seasons": [3], "created": "2026-12-01T10:00:00Z", "status": "pending", "is4k": False}], "recommended": titles(10), "studios": [], "networks": [], "keywords": []}, None),
    (r"/api/seerr/person/.*", {"id": 50, "name": "Ines Okoro", "department": "Acting", "born": "1984-03-02", "place": "Port Harbour", "died": None, "photo": pic("Ines Okoro", "h632"), "bio": " ".join(PLOT), "items": titles(14)}, None),
    (r"/api/seerr/requests", {"items": asked, "linked": True}, {"items": [], "linked": True}),
    (r"/api/seerr/sets", {"franchises": [set_(i) for i in range(10)], "studios": [set_(i, "studio") for i in range(5)], "networks": [set_(i, "network") for i in range(4)]}, {"franchises": [], "studios": [], "networks": []}),
    (r"/api/seerr/sets/jobs", {"jobs": []}, None), (r"/api/seerr/sets/plan", {"plan": "p", "name": "The Lantern Saga", "count": 7, "left_out": {"there": 2, "requested": 1}, "more": False, "titles": titles(7)}, None),
    (r"/api/seerr/sets/.*", {"name": "The Lantern Saga", "backdrop": pic("Lantern saga", "w1280"), "poster": pic("The Lantern Saga"), "overview": PLOT[0], "items": [title(i) for i in range(12)], "total": 12, "pages": 1, "media": "movie", "can_request": True}, None),
    (r"/api/seerr/users", {"users": [{"id": 7, "name": "Maya", "email": ""}], "suggested": {}}, None),
    (r"/api/arr/apps", {"apps": ["sonarr", "radarr", "lidarr"]}, None),
    (r"/api/arr/queue", {"items": [{"app": "radarr", "id": 1, "title": FILMS[1], "subtitle": "", "quality": "1080p", "state": "downloading", "progress": .63, "left": 2.1e9, "eta": 840, "image": pic(FILMS[1]), "link": "#/movie/1001"},
                                   {"app": "sonarr", "id": 2, "title": SHOWS[2], "subtitle": "S2:E4", "quality": "1080p", "state": "stuck", "why": "No space left", "progress": .2, "image": pic(SHOWS[2]), "link": "#/tv/1002"}], "errors": []}, {"items": [], "errors": []}),
    (r"/api/arr/calendar", {"items": [{"app": "radarr", "title": FILMS[4], "date": "2026-12-24T00:00:00Z", "what": "In cinemas", "image": pic(FILMS[4]), "link": "#/movie/1004"}]}, {"items": []}),
    (r"/api/arr/music/search", {"items": [{"type": "artist", "id": f"a{i}", "name": ALBUMS[i][1], "image": cover(ALBUMS[i][1]), "have": i == 0} for i in range(4)] + [{"type": "album", "id": f"b{i}", "title": n, "artist": a, "year": 2020 - i, "image": cover(n)} for i, (n, a) in enumerate(ALBUMS)]}, {"items": []}),
    (r"/api/arr/music/requests", {"items": [{"id": 1, "title": ALBUMS[3][0], "by": ALBUMS[3][1], "state": "searching", "label": "Lidarr is looking", "image": cover(ALBUMS[3][0]), "why": "Nothing found yet: Parlor gets it from YouTube in 4 hours.", "candidates": []},
                                            {"id": 2, "title": "Ember", "by": "Noor", "state": "imported", "label": "In your library", "image": cover("Ember"), "candidates": []}]}, {"items": []}),
    (r"/music/api/home", {"new": albums(10), "chart": tracks(10), "playlists": [{"id": f"p{i}", "name": n, "owner": "Tin Lantern", "image": cover(n)} for i, n in enumerate(["Late Trains", "Soup Weather", "Songs That Sound Like Driving Home Through Rain", "Focus"])]}, {"new": [], "chart": [], "playlists": []}),
    (r"/music/api/search", {"tracks": tracks(8), "artists": [{"id": f"art{i}", "name": a, "image": None if i == 2 else cover(a)} for i, (_, a) in enumerate(ALBUMS)], "albums": albums(10), "playlists": []}, {"tracks": [], "artists": [], "albums": [], "playlists": []}),
    (r"/music/api/album/.*", {"id": "alb3", "name": ALBUMS[3][0], "artists": [{"id": "art3", "name": ALBUMS[3][1]}], "image": cover(ALBUMS[3][0]), "color": "#4a3a2a", "type": "album", "year": 2021, "total": 11, "tracks": tracks(11), "label": "℗ 2021 Tin Lantern Recordings"}, None),
    (r"/music/api/artist/.*", {"id": "art0", "name": "The Lamps", "image": cover("The Lamps"), "header": pic("The Lamps header", "w1280"), "color": "#2a3a4a", "listeners": 1_204_000, "top": tracks(5), "albums": albums(6), "singles": albums(3, 5), "compilations": []}, None),
    (r"/music/api/library", {"songs": [{"id": f"s{i}", "name": SONGS[i % 11], "album": ALBUMS[i // 11 % 10][0], "album_artist": ALBUMS[i // 11 % 10][1], "artists": [ALBUMS[i // 11 % 10][1]], "track": i % 11 + 1, "disc": 1, "ms": 200_000, "year": 2020, "art": True, "path": f"{ALBUMS[i // 11 % 10][1]}/{ALBUMS[i // 11 % 10][0]}/{i % 11 + 1:02d} {SONGS[i % 11]}.mp3"} for i in range(110)], "unorganized": 12}, {"songs": [], "unorganized": 0}),
    (r"/music/api/playlists", {"playlists": [{"id": "p1", "name": "Late Trains", "owner": "maya", "songs": 48, "synced": NOW - 7200, "image": cover("Late Trains"), "jellyfin": "In Jellyfin", "file": None}, {"id": "p2", "name": "Songs That Sound Like Driving Home Through Rain", "owner": "Tin Lantern", "songs": 212, "synced": 0, "image": cover("Rain"), "jellyfin": "Couldn't reach Jellyfin", "file": None}], "jellyfin": True, "sync_hours": 6}, {"playlists": [], "jellyfin": True, "sync_hours": 6}),
    (r"/music/api/downloads", [{"job": "9", "kind": "album", "title": ALBUMS[3][0], "subtitle": ALBUMS[3][1], "image": cover(ALBUMS[3][0]), "status": "downloading", "total": 11, "finished": 4, "failed": 0, "steps": 0, "step": 0, "songs": [], "stop": False}], []),
    (r"/api/games/requests/status", {"ready": True, "auto": False}, None), (r"/api/games/requests/(discover)", {"popular": [game(i) for i in range(12)], "new": [game(i + 4) for i in range(10)], "upcoming": [game(i + 7) for i in range(8)]}, {"popular": [], "new": [], "upcoming": []}),
    (r"/api/games/requests/search", {"items": [game(i) for i in range(6)]}, {"items": []}),
    (r"/api/games/requests/game/.*", {**game(3), "ready": True, "request": None, "store": "https://example.test", "soon": False, "early": True, "platforms": ["PC (Windows)", "Linux"], "developers": ["Kettle Works"], "publishers": ["Tin Lantern"], "modes": ["Single-player"], "genres": ["Simulation", "Indie"], "reviews": 4211, "summary": PLOT[3],
                                      "screenshots": [f"https://shared.akamai.steamstatic.com/hero/shot {i}.jpg" for i in range(5)]}, None),
    (r"/api/games/requests", {"items": [{"id": 1, "app": 703, "title": GAMES[3], "year": 2024, "by": "maya", "mine": True, "state": "choose", "label": "Pick a release", "image": f"https://shared.akamai.steamstatic.com/poster/{GAMES[3]}.jpg", "why": "Two releases look right and Parlor can't tell which.",
                                         "picks": [{"title": "Kettle.and.Crow.A.Very.Small.Restaurant.Simulator.v1.4-LANTERN", "size": 4.2e9, "seeders": 88, "indexer": "Tin", "kind": "scene", "sure": True}, {"title": "Kettle and Crow (v1.3 + all DLC)", "size": 6e9, "seeders": 12, "indexer": "Tin", "kind": "repack", "sure": False}]}]}, {"items": []}),
    (r"/api/books/requests/discover", {"trending": [book(i) for i in range(12)], "scifi": [book(i + 6) for i in range(10)], "mystery": [book(i + 14) for i in range(10)]}, {}),
    (r"/api/books/requests/search", {"items": [book(i) for i in range(8)]}, {"items": []}),
    (r"/api/books/requests/book/.*", {**book(4), "request": None, "store": "https://example.test", "editions": 42, "subjects": ["Weather", "Walking", "Essays"], "summary": PLOT[0]}, None),
    (r"/api/books/requests", {"items": [{"id": 3, "work": "OL2W", "title": BOOKS[2], "author": "Odile Brandt", "year": 1998, "by": "maya", "mine": True, "state": "downloading", "label": "Downloading", "image": f"https://covers.openlibrary.org/b/{BOOKS[2]}.jpg", "picks": []}]}, {"items": []}),
    (r"/api/live/now", {"youtube": [vid(8, live="is_live", title="Rainy night radio", duration=None)], "twitch": live[:3], "upcoming": [vid(10, live="is_upcoming", duration=None)], "followed": 4}, {"youtube": [], "twitch": [], "upcoming": [], "followed": 0}),
    (r"/api/live/tw/follows", {"channels": live}, {"channels": []}),
    (r"/api/qbit/torrents", {"full_update": True, "rid": 1, "torrents": {f"h{i}": {"name": n, "state": s, "progress": p, "size": 8e9, "ratio": 1.2, "category": "films", "added_on": i, "dlspeed": 3e6, "upspeed": 2e5, "num_seeds": 12, "eta": 900} for i, (n, s, p) in enumerate(
        [("The.Extraordinary.and.Mostly.True.Life.of.Cordelia.Vane.2023.1080p.WEB-DL.DDP5.1.H.264-LANTERN", "downloading", .42), ("Harbour.Lights.S02.1080p", "stalledUP", 1), ("Kestrel.1987.2160p", "error", .1)])}, "torrents_removed": [], "server_state": {"dl_info_speed": 3e6, "up_info_speed": 2e5, "free_space_on_disk": 4e11, "connection_status": "connected"}, "categories": ["films", "shows"], "categories_removed": []}, None),
]
JF_EMPTY = [(r"/api/jf/views", []), (r"/api/jf/(resume|nextup|latest)", []), (r"/api/jf/items", {"items": [], "total": 0, "start": 0})]
STILL = {"i.ytimg.com": "still", "yt3.ggpht.com": "face", "i.scdn.co": "square", "static-cdn.jtvnw.net": "still", "covers.openlibrary.org": "poster"}


def picture_for(url):
    """the image an outside host would send, from the name in its address; None: that host has none (a missing picture)"""
    u = urlparse(url)
    if u.path.startswith("/api/art"):
        return picture_for(parse_qs(u.query)["u"][0])
    name = unquote(u.path.rsplit("/", 1)[-1]).removesuffix(".jpg")
    if u.netloc == "i.ytimg.com":
        name = u.path.split("/")[2]
    if name == "Winter Orchard":
        return None  # one address that doesn't answer with a picture
    if u.netloc == "image.tmdb.org":
        wide, small = "/w1280/" in url or "/w780/" in url, "/w185/" in url or "/h632/" in url
        return art.picture(name, "hero" if wide else "face" if small else "poster", not (wide or small))
    if "steamstatic" in u.netloc:
        return art.picture(name, "hero" if "/hero/" in url else "poster" if "/poster/" in url else "game", "/hero/" not in url)
    shape = "face" if "avatar" in name else STILL.get(u.netloc, "still")
    return art.picture(name, shape, shape in ("poster", "square"))


def answer(route):
    """every request the page makes, in the browser: outside services answered here, Parlor's own passed on"""
    url, mode = route.request.url, MODE.get(threading.get_ident(), "rich")
    u = urlparse(url)
    own = u.hostname == "127.0.0.1"
    if not own or u.path.startswith("/api/art") or "/library/cover" in u.path:
        if "/library/cover" in u.path:
            path = parse_qs(u.query)["path"][0].split("/")
            return route.fulfill(content_type="image/jpeg", body=art.picture(path[1], "square", True, path[0]))
        if not own and not route.request.resource_type == "image":
            return route.abort()
        got = picture_for(url)
        return route.fulfill(status=404, body="") if got is None else route.fulfill(content_type="image/jpeg", body=got, headers={"Cache-Control": "max-age=9999"})
    if u.path.startswith(("/api/yt/stream", "/api/yt/file")) or u.path.startswith("/api/live/") and u.path.endswith(".m3u8"):
        return route.fulfill(status=404, body="")
    if u.path == "/api/games/steam" and route.request.method == "GET":
        return route.fulfill(json={"linked": False} if mode == "empty" else {"linked": True, "profile": {"name": "Maya"}, "games": [{"appid": 1000 + i, "name": g, "minutes": 4300 - 300 * i, "art": f"https://shared.akamai.steamstatic.com/game/{g}.jpg"} for i, g in enumerate(GAMES)],
                                                                           "recent": [{"appid": 1001, "name": GAMES[1], "minutes_2weeks": 310, "art": f"https://shared.akamai.steamstatic.com/game/{GAMES[1]}.jpg"}]})
    found = next((x for x in ROUTES if re.fullmatch(x[0], u.path)), None)
    outside = found or u.path.startswith("/api/jf/") and "/stream/" not in u.path and "/status" not in u.path
    if u.path.startswith("/api/live/tw/channel/"):
        who = next((c for c in live if u.path.endswith(c["login"])), live[0])
        found, outside = (0, {**who, "videos": [{"id": f"{i}", "title": f"Last night's runs, part {i + 1}", "seconds": 7200, "views": 900, "at": "2026-12-20T00:00:00Z", "thumb": f"https://static-cdn.jtvnw.net/{who['login']}{i}-vod.jpg"} for i in range(5)], "clips": []}, None), True
    if not outside or route.request.method != "GET" and "/plan" not in u.path:
        return route.continue_()
    if mode == "error" and "status" not in u.path:
        return route.fulfill(status=502, json={"detail": "Couldn't reach Jellyfin" if "/jf/" in u.path else "The service behind this didn't answer"})
    if mode == "slow":
        return None  # never answered while the picture is taken
    if mode == "empty":
        if found and found[2] is not None:
            return route.fulfill(json=found[2])
        for path, body in JF_EMPTY:
            if re.fullmatch(path, u.path):
                return route.fulfill(json=body)
    return route.fulfill(content_type="application/json", body=json.dumps(found[1])) if found else route.continue_()


def warm(pool):
    """draw what the first screens show, several at once: later runs find them kept"""
    jobs = [(i["Name"], "poster", True, "") for i in list(jfs.ITEMS.values()) if i["Type"] in ("Movie", "Series", "Book") and i.get("ImageTags")]
    jobs += [(n, "hero", False, "") for n in FILMS[:24] + SHOWS] + [(n, "poster", True, "") for n in FILMS + SHOWS + GAMES] + [(f"lookvid{i:04d}", "still", False, "") for i in range(30)]
    list(pool.map(art.keep, [(str(art.CACHE), *j) for j in dict.fromkeys(jobs)], chunksize=4))
