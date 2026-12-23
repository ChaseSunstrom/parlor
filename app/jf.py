"""Play your Jellyfin library in Parlor: browse, playback info, progress and a stream proxy.

Parlor holds one Jellyfin API key (an admin sets it). Everyone plays as a Jellyfin user: the one they signed in
with, else the one an admin linked to them, else the default. The key never reaches a browser: streams go
through /api/jf/stream, which only serves a short whitelist of Jellyfin paths and adds the key itself."""

import logging
import mimetypes
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Optional
from urllib.parse import quote, urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

import wire as requests  # the same calls, over connections kept open
from core import me, one, setting
from errors import Trouble
from music import AUDIO
from yt import Cache, send_file

router = APIRouter(prefix="/api/jf")
log = logging.getLogger("parlor.jf")
T = 10_000_000  # Jellyfin ticks per second
DOWN = "jellyfin_down"  # its code when it is off, too busy, or something else answers in its place
_users = Cache(60, 2)  # Jellyfin's user list, so a page of requests asks once

# --- talking to Jellyfin -------------------------------------------------------------

def _conf():
    url, key = setting("jellyfin_url").rstrip("/"), setting("jellyfin_key")
    if not (url and key):
        raise Trouble(503, "Jellyfin isn't set up: an admin adds its address and an API key in Settings", "not_set_up", retry=False)
    return url, key


def fetch(method, path, headers=None, device="parlor", **kw):
    """One request to Jellyfin with the key in the header; never follows a redirect (the key would go along).
    Playback names a device per person, so Jellyfin keeps their streams apart."""
    url, key = _conf()
    auth = f'MediaBrowser Client="Parlor", Device="Parlor", DeviceId="{device}", Version="1", Token="{key}"'
    try:
        return requests.request(method, url + path, headers={**(headers or {}), "Authorization": auth},
                                timeout=(5, 60), allow_redirects=False, **kw)
    except requests.RequestException as exc:
        raise Trouble(502, "Couldn't reach Jellyfin", DOWN) from exc


def need(r):
    """The response if it's a 2xx, else the error to show."""
    if 200 <= r.status_code < 300:
        return r
    r.close()
    if r.status_code == 404:
        raise Trouble(404, "Jellyfin doesn't have that", "not_in_library")
    if r.status_code in (401, 403):
        raise Trouble(502, "Jellyfin refused Parlor's API key", "jellyfin_key", "An admin puts a new key in Settings.", False)
    raise Trouble(502, f"Jellyfin answered {r.status_code}", DOWN)


def call(method, path, **kw):
    return need(fetch(method, path, **kw))


def said(r):
    """the JSON in an answer; a proxy's own page in its place means Jellyfin isn't there"""
    try:
        return r.json()
    except ValueError as exc:
        raise Trouble(502, "Something else answered in Jellyfin's place", DOWN) from exc


def either(method, new, old, **kw):
    """Jellyfin 10.9 moved the per-user routes; try the new one, then the old."""
    r = fetch(method, new, **kw)
    return need(fetch(method, old, **kw) if r.status_code == 404 else r)


def who(user) -> dict:
    """The Jellyfin user this account plays as: its Jellyfin sign-in, else the admin's link, else the default.
    A person with a library limit plays only as their own user, and sees nothing while the limit is being set."""
    limits = one("SELECT libraries, jf_own FROM users WHERE id = ?", user["id"]) or {}
    if not user.get("admin") and limits.get("libraries") is not None and (
            limits["libraries"] == "[]" or not (user["jellyfin_id"] or limits["jf_own"])):
        raise Trouble(403, "No Jellyfin library is open to your account; ask an admin", "no_library")
    link, via = user["jellyfin_id"], "signin"
    if not link:
        link, via = (one("SELECT jf_user FROM users WHERE id = ?", user["id"]) or {}).get("jf_user"), "link"
    if not link:
        link, via = setting("jellyfin_user"), "default"
    if not link:
        raise Trouble(409, "No Jellyfin user is linked to your account; ask an admin to link one or set a default", "no_jellyfin_user", "Ask an admin.")
    users = _users.once("all", lambda: said(call("GET", "/Users")))
    want = link.replace("-", "").lower()
    for u in users:
        if u["Id"].replace("-", "").lower() == want or u["Name"].lower() == link.lower():
            return {"id": u["Id"], "name": u["Name"], "via": via}
    where = "Settings → Jellyfin and signing in" if via == "default" else "Settings → People"
    raise Trouble(404, f"Jellyfin has no user called {link}" + ("" if via == "signin" else f"; an admin changes it in {where}"), "no_jellyfin_user", "Ask an admin.")


ID = re.compile(r"[0-9a-fA-F]{32}")


def hexid(value, what="id"):
    if not ID.fullmatch(value or ""):
        raise HTTPException(422, f"That isn't a Jellyfin {what}")
    return value


# --- cards: the few fields the page needs, nothing of Jellyfin's own paths ------------

PAGE, CARD, TV = (600, 1920), (480, 960), (480, 1920)  # how wide a poster and a backdrop go out: one title's page, a card in a row, a row on a TV (its backdrop fills the screen)
STILL = 640  # a backdrop on a wide card
QUALITY = 85  # Jellyfin's own default is 100: twice the bytes, nothing to see


def art(item_id, tag, kind="Primary", width=600):
    return f"/api/jf/stream/Items/{item_id}/Images/{kind}?tag={quote(str(tag), safe='')}&maxWidth={width}&quality={QUALITY}" if item_id and tag else None


def secs(ticks):
    return round((ticks or 0) / T)


def card(i, size=PAGE):
    data, tags = i.get("UserData") or {}, i.get("ImageTags") or {}
    image = (art(i["Id"], tags.get("Primary"), width=size[0]) or art(i.get("SeriesId"), i.get("SeriesPrimaryImageTag"), width=size[0])
             or art(i.get("AlbumId"), i.get("AlbumPrimaryImageTag"), width=size[0]))
    back = (i.get("BackdropImageTags") or [None])[0]
    return {"id": i["Id"], "type": i.get("Type"), "name": i.get("Name"), "year": i.get("ProductionYear"),
            "overview": i.get("Overview"), "runtime": secs(i.get("RunTimeTicks")), "played": bool(data.get("Played")),
            "position": secs(data.get("PlaybackPositionTicks")), "favourite": bool(data.get("IsFavorite")),
            "series": i.get("SeriesName"), "series_id": i.get("SeriesId"), "season_id": i.get("SeasonId"), "season": i.get("ParentIndexNumber"),
            "episode": i.get("IndexNumber"), "artists": i.get("Artists") or ([i["AlbumArtist"]] if i.get("AlbumArtist") else []),
            "album": i.get("Album"), "album_id": i.get("AlbumId"), "image": image,
            "backdrop": art(i["Id"], back, "Backdrop/0", size[1]), "still": art(i["Id"], back, "Backdrop/0", STILL), "collection": i.get("CollectionType")}


def listed(found, user, uid) -> list:
    """the cards of a list Jellyfin gave this person's user: what is in it, its pictures may be shown to them without asking again"""
    size = TV if user.get("tv") else CARD
    now = [i[k].lower() for i in found or [] for k in ("Id", "SeriesId", "AlbumId") if i.get(k)]
    _pics.add((uid, x) for x in now)
    return [card(i, size) for i in found or []]


def cards(r, user, uid):
    return listed(said(r).get("Items"), user, uid)


# --- browsing --------------------------------------------------------------------------

@router.get("/status")
def status(user=Depends(me)):
    if not (setting("jellyfin_url") and setting("jellyfin_key")):
        return {"configured": False, "connected": False}
    try:
        info = said(call("GET", "/System/Info"))
    except HTTPException as exc:
        return {"configured": True, "connected": False, "error": exc.detail, "code": getattr(exc, "code", DOWN)}
    out = {"configured": True, "connected": True, "version": info.get("Version"), "server": info.get("ServerName"), "user": None}
    try:
        w = who(user)
        out.update(user={"id": w["id"], "name": w["name"]}, via=w["via"])
    except HTTPException as exc:
        out.update(error=exc.detail, code=getattr(exc, "code", None))
    return out


@router.get("/views")
def views(user=Depends(me)):
    uid = who(user)["id"]
    return cards(either("GET", "/UserViews", f"/Users/{uid}/Views", params={"userId": uid}), user, uid)


TYPES = {"Movie", "Series", "Season", "Episode", "Audio", "MusicAlbum", "MusicArtist", "BoxSet", "Playlist", "Video", "Folder",
         "Book", "AudioBook"}
SORTS = {"SortName", "DateCreated", "PremiereDate", "ProductionYear", "CommunityRating", "Random", "DatePlayed", "PlayCount", "Runtime"}
FILTERS = {"IsFavorite", "IsUnplayed", "IsPlayed", "IsResumable"}


def _list(text, allowed, what):
    parts = [p for p in (text or "").split(",") if p]
    if any(p not in allowed for p in parts):
        raise HTTPException(422, f"Unknown {what}")
    return ",".join(parts)


@router.get("/items")
def items(parent: str = "", types: str = "", sort: str = "", order: str = "", start: int = Query(0, ge=0, le=10**6),
          limit: int = Query(50, ge=1, le=200), search: str = Query("", max_length=100), filters: str = "", user=Depends(me)):
    types, filters = _list(types, TYPES, "type"), _list(filters, FILTERS, "filter")
    if sort and sort not in SORTS or order not in ("", "Ascending", "Descending"):
        raise HTTPException(422, "Unknown sort")
    uid = who(user)["id"]
    params = {"userId": uid, "startIndex": start, "limit": limit, "fields": "Overview"}
    for key, value in (("parentId", hexid(parent, "folder") if parent else ""), ("includeItemTypes", types), ("sortBy", sort),
                       ("sortOrder", order), ("searchTerm", search.strip()), ("filters", filters)):
        if value:
            params[key] = value
    if types or params.get("searchTerm"):
        params["recursive"] = "true"
    r = said(call("GET", "/Items", params=params))
    return {"items": listed(r.get("Items"), user, uid), "total": r.get("TotalRecordCount", 0), "start": start}


@router.get("/latest")
def latest(parent: str = "", limit: int = Query(20, ge=1, le=100), user=Depends(me)):
    uid = who(user)["id"]
    params = {"userId": uid, "limit": limit, "fields": "Overview"}
    if parent:
        params["parentId"] = hexid(parent, "folder")
    return listed(said(either("GET", "/Items/Latest", f"/Users/{uid}/Items/Latest", params=params)), user, uid)


@router.get("/resume")
def resume(limit: int = Query(20, ge=1, le=100), user=Depends(me)):
    uid = who(user)["id"]
    params = {"userId": uid, "limit": limit, "mediaTypes": "Video", "fields": "Overview", "enableTotalRecordCount": "false"}
    return cards(either("GET", "/UserItems/Resume", f"/Users/{uid}/Items/Resume", params=params), user, uid)


@router.get("/nextup")
def nextup(limit: int = Query(20, ge=1, le=100), user=Depends(me)):
    uid = who(user)["id"]
    return cards(call("GET", "/Shows/NextUp", params={"userId": uid, "limit": limit, "fields": "Overview"}), user, uid)


def get_item(iid, uid):
    return said(either("GET", f"/Items/{iid}", f"/Users/{uid}/Items/{iid}", params={"userId": uid}))


_parts = ThreadPoolExecutor(16, thread_name_prefix="jf-parts")  # a title's page asks for its rows at the same time


@router.get("/item/{iid}")
def item(iid: str, user=Depends(me)):
    """One title with what its page shows. A row Jellyfin didn't give is empty and named in `failed`; a show without its
    seasons, a season without its episodes or an album without its songs is an error, not an empty page."""
    hexid(iid)
    uid = who(user)["id"]
    i = get_item(iid, uid)
    out = card(i)
    _pics.add((uid, i[k].lower()) for k in ("Id", "SeriesId", "AlbumId") if i.get(k))
    out.update(genres=i.get("Genres") or [], rating=i.get("CommunityRating"), certification=i.get("OfficialRating"), failed=[],
               people=[{"name": p["Name"], "role": p.get("Role") or p.get("Type")} for p in (i.get("People") or [])[:20] if p.get("Name")])
    kind, params = i.get("Type"), {"userId": uid, "fields": "Overview"}
    rows = {}  # its name on the page -> Jellyfin's list for it
    if kind in ("Movie", "Series"):
        rows["similar"] = (f"/Items/{iid}/Similar", {"limit": 12})
    if kind == "Series":
        rows["seasons"] = (f"/Shows/{iid}/Seasons", {})
        rows["next_up"] = ("/Shows/NextUp", {"seriesId": iid, "limit": 1})
    elif kind == "Season":
        rows["episodes"] = (f"/Shows/{i['SeriesId']}/Episodes", {"seasonId": iid}) if i.get("SeriesId") else ("/Items", {"parentId": iid, "sortBy": "IndexNumber"})
    elif kind == "MusicArtist":
        rows["albums"] = ("/Items", {"artistIds": iid, "includeItemTypes": "MusicAlbum", "recursive": "true", "sortBy": "ProductionYear,SortName", "sortOrder": "Descending"})
    elif kind == "MusicAlbum":
        rows["tracks"] = ("/Items", {"parentId": iid, "includeItemTypes": "Audio", "sortBy": "ParentIndexNumber,IndexNumber"})
    elif kind == "Playlist":
        rows["tracks"] = (f"/Playlists/{iid}/Items", {})
    asked = {name: _parts.submit(call, "GET", path, params={**params, **more}) for name, (path, more) in rows.items()}
    for name, answer in asked.items():
        try:
            out[name] = cards(answer.result(), user, uid)
        except HTTPException:
            if name not in ("similar", "next_up"):
                raise
            out[name] = []
            out["failed"].append(name)
    if "next_up" in out:
        out["next_up"] = (out["next_up"] or [None])[0]
    return out


# --- playback ----------------------------------------------------------------------------

def _codec(name, **limits):
    """what of this codec a browser really shows, in Jellyfin's words; the rest is converted from the start instead of after a black screen"""
    words = {"VideoLevel": "LessThanEqual", "IsAnamorphic": "NotEquals"}
    return {"Type": "Video", "Codec": name, "Conditions": [{"Condition": words.get(k, "EqualsAny"), "Property": k, "Value": v, "IsRequired": False} for k, v in limits.items()]}


HDR = "SDR|HDR10|HDR10Plus|HLG|DOVIWithHDR10|DOVIWithHLG|DOVIWithSDR|DOVIWithHDR10Plus"  # Dolby Vision only with a plain picture under it


def profile(hevc, ac3=False, hevc_hls=False):
    """What this browser can play directly; anything else Jellyfin turns into h264/aac HLS. ac3: it plays Dolby sound too (a
    TV's, Safari). hevc_hls: it takes HEVC in pieces as well, so an MKV is only repacked, not converted."""
    video, sound = "h264,hevc" if hevc else "h264", "aac,ac3,eac3" if ac3 else "aac"
    hls = {"Type": "Video", "Context": "Streaming", "Protocol": "hls", "AudioCodec": sound, "MaxAudioChannels": "6" if ac3 else "2"}
    return {"Name": "Parlor",
            "DirectPlayProfiles": [{"Type": "Video", "Container": "mp4,m4v", "VideoCodec": video, "AudioCodec": sound + ",mp3,opus"},
                                   {"Type": "Video", "Container": "webm", "VideoCodec": "vp8,vp9,av1", "AudioCodec": "vorbis,opus"},
                                   *({"Type": "Audio", "Container": c} for c in ("mp3", "flac", "opus", "m4a", "aac", "ogg", "wav", "webma"))],
            "TranscodingProfiles": ([{**hls, "Container": "mp4", "VideoCodec": "hevc,h264"}] if hevc and hevc_hls else [])
            + [{**hls, "Container": c, "VideoCodec": "h264"} for c in ("ts", "mp4")]
            + [{"Type": "Audio", "Context": "Streaming", "Protocol": "http", "Container": "mp3", "AudioCodec": "mp3"}],
            "CodecProfiles": [_codec("h264", VideoProfile="high|main|baseline|constrained baseline|constrained high", VideoRangeType="SDR", VideoLevel="52", IsAnamorphic="true"),
                              *([_codec("hevc", VideoProfile="main|main 10", VideoRangeType=HDR, VideoLevel="183")] if hevc else [])],
            "SubtitleProfiles": [{"Format": "vtt", "Method": "External"}]}


class Play(BaseModel):
    media_source: Optional[str] = Field(None, max_length=64, pattern=r"^[\w-]+$")
    audio_index: Optional[int] = Field(None, ge=0, le=1000)
    subtitle_index: Optional[int] = Field(None, ge=0, le=1000)  # one Jellyfin draws into the picture (`burn` in subtitles); text ones the page shows itself
    max_bitrate: Optional[int] = Field(None, ge=100_000, le=500_000_000)
    start: Optional[float] = Field(None, ge=0, le=10**7)  # seconds; default is where you left off
    transcode: bool = False
    hevc: bool = False  # the browser plays HEVC in an MP4
    ac3: bool = False  # and Dolby sound (canPlayType says so on many TVs and in Safari)
    hevc_hls: bool = False  # and HEVC through HLS: ask only with a second try by transcode when it fails


@router.post("/playback/{iid}")
def playback(iid: str, body: Play = Play(), user=Depends(me)):
    hexid(iid)
    uid = who(user)["id"]
    i = get_item(iid, uid)
    audio = "Audio" in (i.get("Type"), i.get("MediaType"))
    resume_at = secs((i.get("UserData") or {}).get("PlaybackPositionTicks"))
    position = resume_at if body.start is None else round(body.start)
    ask = {"StartTimeTicks": position * T, "EnableDirectPlay": not body.transcode, "EnableDirectStream": not body.transcode,
           "EnableTranscoding": True, "MaxStreamingBitrate": body.max_bitrate or 20_000_000, "DeviceProfile": profile(body.hevc, body.ac3, body.hevc_hls and not body.transcode)}
    # Jellyfin takes a track's number only together with the file it's in, and with no subtitle named it picks one by itself: a
    # picture one it then draws into the film, which converts all of it. So the file is named whenever it is known: it has
    # one, or a track was picked. A film in several files is left to Jellyfin, which takes the one that plays best
    files, source = i.get("MediaSources") or [], body.media_source
    if not source and (len(files) == 1 or body.audio_index is not None or body.subtitle_index is not None):
        source = files[0].get("Id") if files else iid
    for key, value in (("MediaSourceId", source), ("AudioStreamIndex", body.audio_index),
                       ("SubtitleStreamIndex", body.subtitle_index if body.subtitle_index is not None else -1 if source else None)):
        if value is not None:
            ask[key] = value
    info = said(call("POST", f"/Items/{iid}/PlaybackInfo", params={"userId": uid}, json=ask, device=f"parlor-{user['id']}"))
    if info.get("ErrorCode"):
        raise HTTPException(409, f"Jellyfin can't play this: {info['ErrorCode']}")
    sources = info.get("MediaSources") or []
    src = next((s for s in sources if s.get("Id") == body.media_source), None) if body.media_source else (sources or [None])[0]
    if not src:
        raise HTTPException(409, "Jellyfin has nothing playable for this")
    if src.get("SupportsDirectPlay") and not body.transcode:
        query = urlencode({"static": "true", "MediaSourceId": src["Id"], **({"Tag": src["ETag"]} if src.get("ETag") else {})})
        url, method = f"/api/jf/stream/{'Audio' if audio else 'Videos'}/{iid}/stream?{query}", "direct"
    elif src.get("TranscodingUrl"):
        url, method = proxied(src["TranscodingUrl"]), "transcode"
    else:
        raise HTTPException(409, "Jellyfin offers no way to play this in a browser")
    if not url:
        log.warning("Jellyfin's stream address isn't one Parlor serves: %s", (src.get("TranscodingUrl") or "").split("?")[0])  # the path only: the query has the key
        raise HTTPException(502, "Jellyfin sent a stream address Parlor won't serve")
    streams = src.get("MediaStreams") or []
    try:  # Jellyfin 10.10+ finds intros and credits; an older server has no such route and nothing is offered
        found = [] if audio else said(call("GET", f"/MediaSegments/{iid}")).get("Items") or []
    except HTTPException:
        found = []
    segments = sorted(({"type": s["Type"].lower(), "start": secs(s.get("StartTicks")), "end": secs(s.get("EndTicks"))} for s in found
                       if s.get("Type") in ("Intro", "Outro") and secs(s.get("EndTicks")) > secs(s.get("StartTicks"))), key=lambda s: s["start"])
    return {"method": method, "url": url, "media_source": src["Id"], "play_session": info.get("PlaySessionId"),
            "runtime": secs(src.get("RunTimeTicks") or i.get("RunTimeTicks")), "position": position,
            "audio": [{"index": s["Index"], "language": s.get("Language"), "title": s.get("DisplayTitle"), "codec": s.get("Codec"),
                       "channels": s.get("Channels"), "default": bool(s.get("IsDefault"))} for s in streams if s.get("Type") == "Audio"],
            "subtitles": [{"index": s["Index"], "language": s.get("Language"), "title": s.get("DisplayTitle"), "codec": s.get("Codec"),
                           "default": bool(s.get("IsDefault")),
                           "burn": s.get("DeliveryMethod") != "External",  # a picture one: ask for it with subtitle_index
                           "url": proxied(s["DeliveryUrl"]) if s.get("DeliveryMethod") == "External" and s.get("DeliveryUrl") else None}
                          for s in streams if s.get("Type") == "Subtitle"],
            "chapters": [{"start": secs(c.get("StartPositionTicks")), "name": c.get("Name")} for c in i.get("Chapters") or []],
            "segments": segments}


class Progress(BaseModel):
    id: str
    position: Optional[float] = Field(None, ge=0, le=10**7)  # seconds
    played: Optional[bool] = None
    favourite: Optional[bool] = None


@router.post("/progress")
def progress(body: Progress, user=Depends(me)):
    hexid(body.id)
    saves = []
    if body.position is not None:
        saves.append({"PlaybackPositionTicks": round(body.position * T)})
    if body.played is not None:
        saves.append({"Played": body.played, "PlaybackPositionTicks": 0})
    if body.favourite is not None:
        saves.append({"IsFavorite": body.favourite})
    if not saves:
        raise HTTPException(422, "Nothing to save")
    uid = who(user)["id"]
    for save in saves:
        either("POST", f"/UserItems/{body.id}/UserData", f"/Users/{uid}/Items/{body.id}/UserData", params={"userId": uid}, json=save)
    return {"ok": True}


class Stopped(BaseModel):
    play_session: str = Field(pattern=r"^[\w-]{1,64}$")


@router.post("/stopped")
def stopped(body: Stopped, user=Depends(me)):
    """The player closed or loaded again: Jellyfin stops converting for that play. Left running, a conversion holds
    the server's graphics memory until Jellyfin gives up on it a minute later, and the next film's can't start."""
    device = f"parlor-{user['id']}"  # theirs only: the device is never the browser's to name
    try:
        fetch("DELETE", "/Videos/ActiveEncodings", params={"deviceId": device, "playSessionId": body.play_session}, device=device).close()
    except HTTPException:
        pass  # Jellyfin stops it itself in a minute
    return {"ok": True}


# --- the stream proxy ----------------------------------------------------------------------

_I = r"[0-9a-fA-F]{32}"
_SEGS = r"(?:[\w-][\w.-]*/)*[\w-][\w.-]*"  # path pieces, never "." or ".." or empty
_PLAY = rf"(?:stream(?:\.\w+)?|master\.m3u8|main\.m3u8|hls1/{_SEGS})"
ALLOWED = re.compile(rf"Videos/{_I}/(?:{_PLAY}|{_I}/Subtitles/\d+/(?:\d+/)?Stream\.(?:vtt|srt|ass))"
                     rf"|Audio/{_I}/(?:{_PLAY}|universal)"
                     rf"|Items/{_I}/(?:Images/(?:Primary|Backdrop|Thumb|Logo|Banner)(?:/\d+)?|Download)", re.ASCII)
IMAGE = re.compile(rf"Items/{_I}/Images/[A-Za-z]+(?:/\d+)?", re.ASCII)  # within ALLOWED: pictures (cached longer)
GUID = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
KEYS = {"api_key", "apikey", "x-emby-token"}
DROP = KEYS | {"userid", "deviceid"}  # never forwarded from the browser: the server decides who is asking
_KEY = re.compile(r"([?&])(?:api_key|apikey|x-emby-token)=[^&\s\"']*(&?)", re.I)
PASS = ("content-range", "content-length", "accept-ranges")


def strip_key(text: str) -> str:
    """Text with any api_key=... query parameter taken out."""
    return _KEY.sub(lambda m: m[1] if m[2] else "", text)


def proxied(url: str):
    """Our address for a path Jellyfin gave us (no key), or None if the proxy wouldn't serve it."""
    path, _, query = url.lstrip("/").partition("?")
    head, _, rest = path.partition("/")
    path = f"{head.capitalize()}/{GUID.sub(lambda m: m[0].replace('-', ''), rest)}"  # Jellyfin writes /videos/<id with dashes>/... in its links
    if not ALLOWED.fullmatch(path):
        return None
    query = strip_key("?" + query)[1:] if query else ""
    return f"/api/jf/stream/{path}" + (f"?{query}" if query else "")


class Seen(Cache):
    def add(self, keys):
        now = time.time()
        with self.lock:
            for k in keys:
                self.data[k] = (now, True)
                self.data.move_to_end(k)
            while len(self.data) > self.size:
                self.data.popitem(last=False)


_seen = Cache(60, 5000)  # (Jellyfin user, item) pairs checked lately, so HLS segments don't each ask
_pics = Seen(3600, 60_000)  # and those whose picture may be shown: listed for that user within the hour (jfaccess.py empties both)


def may_see(user, iid, download=False, picture=False):
    """The proxy fetches with the admin key, so check this person's Jellyfin user can see the item
    (and download, for Download) before serving it."""
    uid = who(user)["id"]
    if picture and _pics.get((uid, iid.lower())):
        return
    if _seen.get((uid, iid.lower())) is None:
        get_item(iid, uid)  # a 404 here means their Jellyfin user can't see it
        _seen.put((uid, iid.lower()), True)
        _pics.add([(uid, iid.lower())])
    if download:
        policy = next((u.get("Policy") or {} for u in _users.get("all") or [] if u["Id"] == uid), {})
        if policy.get("EnableContentDownloading") is False:
            raise HTTPException(403, "Your Jellyfin account isn't allowed to download")


@router.get("/stream/{path:path}")
def stream(path: str, request: Request, user=Depends(me)):
    if len(path) > 300 or not ALLOWED.fullmatch(path):
        raise HTTPException(404, "No such stream")
    image = bool(IMAGE.fullmatch(path))
    may_see(user, path.split("/")[1], download=path.endswith("/Download"), picture=image)  # pictures too: a hidden library's art stays hidden
    params = [(k, v) for k, v in request.query_params.multi_items() if k.lower() not in DROP]
    headers = {"Accept-Encoding": "identity"}  # a compressed body would make Content-Length lie
    if request.headers.get("range"):
        headers["Range"] = request.headers["range"]
    if image and "image/webp" in request.headers.get("accept", ""):
        headers["Accept"] = "image/webp,image/*;q=0.8"  # a third of the bytes; Jellyfin sends it only when asked like this
    r = fetch("GET", "/" + path, params=params, headers=headers, stream=True, device=f"parlor-{user['id']}")
    if r.status_code == 416:
        r.close()
        return Response(status_code=416, headers={"Content-Range": r.headers.get("Content-Range", "bytes */*")})
    if r.status_code not in (200, 206):
        need(r)
    ctype = r.headers.get("Content-Type", "application/octet-stream")
    if path.endswith(".m3u8"):  # playlists carry the key in their links
        body = b""
        for chunk in r.iter_content(64 * 1024):
            body += chunk
            if len(body) > 2_000_000:
                r.close()
                raise HTTPException(502, "Jellyfin sent a playlist that's too big")
        r.close()
        return Response(strip_key(body.decode("utf-8", "replace")), status_code=200, media_type=ctype, headers={"Cache-Control": "no-store"})
    # a picture's address holds its tag, which changes with the picture: kept for a month and not asked about again
    headers = {"Cache-Control": ("private, max-age=2592000, immutable" if request.query_params.get("tag") else "private, max-age=3600") if image else "no-store"}
    if image:
        headers["Vary"] = "Accept"
    headers.update({n: r.headers[n] for n in PASS if n in r.headers})
    return StreamingResponse(r.iter_content(64 * 1024), status_code=r.status_code, media_type=ctype, headers=headers,
                             background=BackgroundTask(r.close))


# --- songs on this server's own disk ---------------------------------------------------------

@router.get("/music/{path:path}")
def local_song(path: str, request: Request, user=Depends(me)):
    """A song from the music folder (the working directory, like the music app), with byte ranges."""
    root = Path.cwd().resolve()
    try:
        file = (root / path).resolve()
    except (OSError, ValueError):
        raise HTTPException(404, "No such song")
    if root not in file.parents or file.suffix.lower() not in AUDIO or not file.is_file():
        raise HTTPException(404, "No such song")
    return send_file(file, request, mimetypes.guess_type(file.name)[0] or "application/octet-stream")
