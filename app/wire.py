"""Requests to the apps Parlor sits in front of (Jellyfin, Seerr, the *arrs), over connections kept open. A fresh
connection for each call (a TLS handshake each, when the app is reached by its https name) cost more than most answers,
and a page of posters makes dozens of them. A module of that library's own shape, so the callers read the same."""
import threading

import requests
from requests import ConnectionError, ConnectTimeout, HTTPError, ReadTimeout, RequestException, Response, Timeout  # noqa: A004, F401  (the callers' names for them)
from requests.adapters import HTTPAdapter

POOL = 64  # connections kept per app; more at once are opened and closed as before
_local = threading.local()
_adapter = HTTPAdapter(pool_connections=16, pool_maxsize=POOL)  # one for every thread: its pools are the shared part, and are made for that


def _session() -> requests.Session:
    """this thread's session around the shared connections, with no cookies: what one person's call was given never rides on another's"""
    s = getattr(_local, "session", None)
    if s is None:
        s = _local.session = requests.Session()
        s.mount("http://", _adapter)
        s.mount("https://", _adapter)
    s.cookies.clear()
    return s


def request(method, url, **kw) -> requests.Response:
    """Like requests.request. Only reading goes over a kept connection, and once more when that turns out to be closed at
    the other end; a change gets its own, so it is never sent twice."""
    if method not in ("GET", "HEAD"):
        return requests.request(method, url, **kw)
    try:
        return _session().request(method, url, **kw)
    except (ConnectTimeout, requests.exceptions.SSLError, requests.exceptions.ProxyError):
        raise
    except ConnectionError as exc:
        if "aborted" not in str(exc).lower() and "reset" not in str(exc).lower():  # nobody there: asking again tells nothing new
            raise
        return _session().request(method, url, **kw)
