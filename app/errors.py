"""One shape for everything that goes wrong, on every /api and /music/api route:

    {"detail": "Jellyfin isn't answering.", "code": "jellyfin_down", "do": "Try again in a moment.", "retry": true}

`detail` is a plain sentence to show, `code` is for the page to decide by, `do` is what the person can do (it may be
empty), and `retry` says whether the same request can work later as it is (so whether a Try again button makes sense).
A form that wasn't filled in right also has `fields`: [{"field", "why"}]. Routes raise HTTPException as before; Trouble
is one that says its own code. What the server got wrong (5xx) is logged here by route and cause, never with a title."""
import logging
import re
import threading
import time

from fastapi import HTTPException
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("parlor.errors")
AGAIN, LATER, ADMIN = "Try again in a moment.", "Try again in a few minutes.", "Ask an admin."
# what a status means when the route doesn't say: code, what to do, does trying again make sense
USUAL = {
    400: ("bad_request", "", False), 401: ("signed_out", "Sign in again.", False), 403: ("not_allowed", ADMIN, False),
    404: ("not_found", "Go back and pick another; it may have been removed.", False), 405: ("bad_request", "", False),
    409: ("not_now", "", False), 410: ("gone", "Go back and start again.", False), 413: ("too_big", "", False), 415: ("bad_request", "", False),
    416: ("bad_range", "", False), 422: ("bad_input", "Check what you entered.", False), 423: ("locked", "Enter the passphrase.", False),
    429: ("slow_down", "Wait a minute, then try again.", True), 500: ("broken", "Try again; if it keeps happening, an admin finds the reason in Parlor's log.", True),
    502: ("app_down", AGAIN, True), 503: ("not_ready", ADMIN, True), 504: ("too_slow", AGAIN, True),
}


class Trouble(HTTPException):
    """an HTTPException with a code of its own (see the list in docs or at the raise)"""

    def __init__(self, status: int, detail: str, code: str, do: str = None, retry: bool = None, headers=None):
        super().__init__(status, detail, headers)
        self.code, self.do, self.retry = code, do, retry


def shape(status: int, detail, code: str = None, do: str = None, retry: bool = None) -> dict:
    usual = USUAL.get(status) or (("bad_request", "", False) if status < 500 else USUAL[500])
    return {"detail": detail if isinstance(detail, str) else str(detail), "code": code or usual[0], "do": usual[1] if do is None else do,
            "retry": usual[2] if retry is None else retry}


def answer(status: int, detail: str, code: str = None, do: str = None, retry: bool = None, headers=None) -> JSONResponse:
    return JSONResponse(shape(status, detail, code, do, retry), status_code=status, headers=headers)


def ours(request) -> bool:
    """a page's or a program's route; the rest (Subsonic, webhooks, films for a TV) keep what their callers expect"""
    return request.scope.get("path", "").startswith(("/api/", "/music/api/")) or request.scope.get("root_path", "") == "/music"


# --- the log: by route and cause, each at most once a minute ------------------------------------------

_said: dict = {}  # (what, route, cause) -> [when it was last written, how many since]
_lock = threading.Lock()


def route_of(scope) -> str:
    """the route's own pattern (/api/jf/item/{iid}), so no id and nothing a person typed gets into the log"""
    known = getattr(scope.get("route"), "path", None)
    return scope.get("root_path", "") + known if known else re.sub(r"/[^/]*(?:\d|%)[^/]*|/[^/]{25,}", "/…", scope.get("path", ""))[:80]


def note(what: str, scope, cause: str):
    key, now = (what, scope.get("method"), route_of(scope), cause), time.monotonic()
    with _lock:
        last = _said.get(key)
        if last and now - last[0] < 60:
            last[1] += 1
            return
        more = last[1] if last else 0
        if len(_said) > 1000:
            _said.clear()
        _said[key] = [now, 0]
    log.warning("%s: %s %s, %s%s", what, key[1], key[2], cause, f" ({more} more like it since the last line)" if more else "")


# --- the handlers -------------------------------------------------------------------------------------

async def http(request, exc: StarletteHTTPException):
    if not ours(request):
        return await http_exception_handler(request, exc)
    body = shape(exc.status_code, exc.detail, getattr(exc, "code", None), getattr(exc, "do", None), getattr(exc, "retry", None))
    if exc.status_code >= 500 and body["code"] not in ("not_set_up",):
        cause = exc.__cause__ or exc.__context__
        note("failed", request.scope, f"{exc.status_code} {body['code']}" + (f" ({type(cause).__name__})" if cause else ""))
    return JSONResponse(body, status_code=exc.status_code, headers=getattr(exc, "headers", None))


async def wrong_input(request, exc: RequestValidationError):
    """what was sent isn't what the route takes: the field and why. Never what was sent: it may be a password"""
    fields = [{"field": str(next((x for x in reversed(e.get("loc") or ()) if isinstance(x, str) and x not in ("body", "query", "path")), "")),
               "why": str(e.get("msg") or "isn't right")[:200]} for e in exc.errors()[:10]]
    first = fields[0] if fields else {"field": "", "why": ""}
    said = f"“{first['field']}”: {first['why'][:1].lower()}{first['why'][1:]}" if first["field"] else first["why"] or "That request isn't complete"
    return JSONResponse({**shape(422, said), "fields": fields}, status_code=422)


def install(app):
    app.add_exception_handler(StarletteHTTPException, http)
    app.add_exception_handler(RequestValidationError, wrong_input)
