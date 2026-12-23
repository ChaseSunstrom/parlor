"""The music folder's pages, quick on a big folder. music.py is music-fndr's own file, copied in whole: these routes stand in
front of four of its, with the same answers. The library is worked out again only when a file changed (it took over a
second each time with 5,000 songs, and fifteen for the first person after a restart), a cover goes out as big as it is
shown (it was the original, often a megabyte for a tile), and the downloads list is written without a detour."""
import json
import os
import threading
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

import music
import subsonic
from yt import Cache

router = APIRouter()
_library = Cache(7 * 86400, 1)  # the folder as it was -> the answer made from it


def _folder(root: Path) -> tuple:
    """what the folder looks like now: how many songs, and every one's place, time and size in one number"""
    count = mix = 0
    for here, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith((".", "@"))]  # the same ones music.scan leaves out
        for name in files:
            if os.path.splitext(name)[1].lower() in music.AUDIO and not name.startswith((".", "@")):
                try:
                    st = os.stat(os.path.join(here, name))
                except OSError:
                    continue
                count += 1
                mix ^= hash((here, name, st.st_mtime_ns, st.st_size))
    return str(root), count, mix


@router.get("/music/api/library")
def library():
    """Everything in the music folder, one entry per song."""
    body = _library.once(_folder(Path.cwd()), lambda: json.dumps(music.library_index(), separators=(",", ":")).encode())
    return Response(body, media_type="application/json")


@router.get("/music/api/library/cover")
def cover(path: str, w: int = Query(512, ge=0, le=4000)):
    """The cover inside a song, at most `w` wide (the next of a few sizes up); 0 gives it as it is."""
    root = Path.cwd().resolve()
    try:
        file = (root / path).resolve()
    except (OSError, ValueError):
        raise HTTPException(404, "No such song") from None
    if not w or root not in file.parents or not file.is_file():
        return music.library_cover(path)
    data = subsonic.resized(lambda: music.library_cover(path).body, str(file), w)
    return Response(data, media_type="image/png" if data[:4] == b"\x89PNG" else "image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/music/api/downloads")
def downloads():
    with music.lock:
        body = json.dumps([music.view(j) for j in music.jobs], separators=(",", ":"))
    return Response(body, media_type="application/json")


_refreshing = threading.Lock()


@router.get("/music/api/home")
def home():
    """Charts, new releases and playlists. Older than an hour it is shown as it is and made again behind the page: Spotify
    takes up to a quarter of a minute for it, and somebody waited for that every hour."""
    kept = music._home["data"]
    if not kept or time.time() - music._home["at"] < 3600:
        return music.home()
    if _refreshing.acquire(blocking=False):
        def again():
            try:
                music.home()
            except Exception:
                music.log.exception("couldn't make the music page again")
            finally:
                _refreshing.release()
        threading.Thread(target=again, daemon=True, name="music-home").start()
    return kept


def start() -> threading.Thread:
    """Reads the songs' tags once after a start, so the first person to open the page doesn't wait for all of them."""
    def ready():
        try:
            library()
        except Exception:
            music.log.exception("couldn't read the music folder ahead of time")
    t = threading.Thread(target=ready, daemon=True, name="music-library")
    t.start()
    return t
