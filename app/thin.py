"""The outermost layer: text goes out compressed, an answer that hasn't changed goes out as a 304, and one that took
long is said in the log. The page asks for the downloads every few seconds, a TV around the clock: half a megabyte each
time on a server with some history, for a list that hardly ever changes."""
import gzip
import hashlib
import re
import threading
import time
from collections import OrderedDict

import anyio
from starlette.datastructures import Headers, MutableHeaders

import errors

SLOW = 3.0  # seconds to an answer's first byte before the log says so
LEAST, MOST = 700, 32 * 1024 * 1024  # bytes worth compressing; above MOST it is passed on as it comes
TEXT = re.compile(r"(text/(?!event-stream)|application/(json|javascript|manifest\+json|xml)|image/svg)", re.I)
# answers that are nobody's business but the asker's get no tag, so a browser isn't invited to keep them
SECRET = ("/api/settings", "/api/private", "/api/vault", "/api/me/", "/api/users", "/api/auth", "/api/stack", "/api/tv/")
WAITS = re.compile(r"/api/(tv/events|live/.*chat|tv/sets/\d+/test|private/)|/games/|/qbit/")  # long on purpose
_packed: OrderedDict = OrderedDict()  # a file of the page's, packed once: a digest of its words -> the bytes. Never by its etag: that is only a time and a size, and two files can share them

_lock = threading.Lock()  # small ones are packed on the loop, big ones in a thread


def pack(body: bytes, key: bytes) -> bytes:
    if key and (kept := _packed.get(key)):
        return kept
    out = gzip.compress(body, 6 if key else 4, mtime=0)
    if key:
        with _lock:
            _packed[key] = out
            while len(_packed) > 100:
                _packed.popitem(last=False)
    return out


class Thin:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        began, path, asked = time.monotonic(), scope["path"], Headers(scope=scope)
        held = None  # the answer's start, kept back until its body is whole
        body = bytearray()

        async def out(message):
            nonlocal held
            if message["type"] == "http.response.start":
                took = time.monotonic() - began
                if took > SLOW and not WAITS.match(path):
                    errors.note("slow", scope, f"over {next((n for n in (60, 30, 15, 8) if took >= n), SLOW):g} s")
                h = Headers(raw=message["headers"])
                size = h.get("content-length", "")
                if (scope["method"] == "GET" and message["status"] == 200 and size.isdigit() and LEAST <= int(size) <= MOST
                        and TEXT.match(h.get("content-type", "")) and "content-encoding" not in h and "range" not in asked):
                    held = message
                    return
                return await send(message)
            if held is None or message["type"] != "http.response.body":
                return await send(message)
            body.extend(message.get("body", b""))
            if message.get("more_body"):
                return
            start, held = held, None
            h = MutableHeaders(raw=start["headers"])
            whole, tag, cc = bytes(body), h.get("etag", ""), h.get("cache-control", "")
            file = bool(tag)
            if not tag and "no-store" not in cc and h.get("content-type", "").startswith("application/json") and not path.startswith(SECRET):
                tag = f'"{hashlib.blake2b(whole, digest_size=12).hexdigest()}"'
                if not cc:
                    h["cache-control"] = "private, no-cache"  # keep it, and ask each time whether it changed
            if tag:
                h["etag"] = tag if tag.startswith("W/") else "W/" + tag  # the same words packed or not: a weak one
                if h["etag"].removeprefix("W/") in [t.strip().removeprefix("W/") for t in asked.get("if-none-match", "").split(",")]:
                    for k in ("content-length", "content-type"):
                        del h[k]
                    start["status"], whole = 304, b""
            h.add_vary_header("Accept-Encoding")
            if whole and re.search(r"\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))", asked.get("accept-encoding", "")):
                key = hashlib.blake2b(whole, digest_size=16).digest() if file else b""
                small = pack(whole, key) if len(whole) < 100_000 or key in _packed else await anyio.to_thread.run_sync(pack, whole, key)
                if len(small) < len(whole):
                    whole = small
                    h["content-encoding"], h["content-length"] = "gzip", str(len(whole))
            start["headers"] = h.raw
            await send(start)
            await send({"type": "http.response.body", "body": whole})

        await self.app(scope, receive, out)
