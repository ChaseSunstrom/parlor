"""Accounts: first-run admin setup, sign in (local or Jellyfin), users and settings."""

import json
import logging
import re
import secrets
import time
import uuid
from collections import defaultdict
from typing import Optional

import requests
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

import core
from core import (COOKIE, OLD_COOKIE, session_cookie, _digest, admin, check_password, db, drop_session, SESSION_DAYS, hash_password, me, new_session, one, rows, unpick,
                  set_cookie, set_setting, setting, valid_name, valid_password)
import stack
from errors import Trouble

router = APIRouter(prefix="/api")
log = logging.getLogger("parlor.auth")

# a few wrong passwords per name or address, then a pause: slows down guessing
_failures: dict = defaultdict(list)
FAIL_LIMIT, FAIL_WINDOW = 8, 15 * 60


def _throttled(*keys) -> bool:
    now = time.time()
    if len(_failures) > 10000:  # bounded: forget everything stale
        for key in [k for k, ts in _failures.items() if not ts or now - ts[-1] >= FAIL_WINDOW]:
            del _failures[key]
    for key in keys:
        _failures[key] = [t for t in _failures.get(key, []) if now - t < FAIL_WINDOW]
        if not _failures[key]:
            del _failures[key]
    return any(len(_failures.get(key, [])) >= FAIL_LIMIT for key in keys)


def _failed(*keys):
    for key in keys:
        _failures[key].append(time.time())


class Login(BaseModel):
    name: str
    password: str


def _client(request: Request) -> str:
    return request.client.host if request.client else "?"


def _signed_in(request: Request, response: Response, user_id: int, password: str = ""):
    token = new_session(user_id, request.headers.get("user-agent", ""))
    set_cookie(response, request, token)
    if password:
        import private  # late: it imports this module
        private.hold(user_id, password, token)  # their private items open for this session
    return {"ok": True}


def users_exist() -> bool:
    return one("SELECT 1 AS x FROM users LIMIT 1") is not None


@router.get("/auth/state")
def auth_state():
    """What the sign-in screen should offer (anyone may ask)."""
    return {
        "setup": not users_exist(),
        "signup": setting("open_signup") in ("1", "true", "yes"),
        "jellyfin": bool(setting("jellyfin_url")),
    }


@router.post("/auth/setup")
def setup(body: Login, request: Request, response: Response):
    """The very first account, which is the admin. Only works while there are no accounts."""
    name, password = valid_name(body.name), valid_password(body.password)
    con = db()
    con.execute("BEGIN IMMEDIATE")  # two first-run tabs can't both become admin
    try:
        if one("SELECT 1 AS x FROM users LIMIT 1"):
            raise HTTPException(409, "Setup is already done; sign in instead")
        cur = con.execute("INSERT INTO users(name, pw, admin, created) VALUES (?, ?, 1, ?)",
                          (name, hash_password(password), time.time()))
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise
    if stack.on():  # Parlor's compose: set every app up with this name and password (kept in memory only)
        stack.start(name, password, retries=10)
    return _signed_in(request, response, cur.lastrowid)


@router.post("/auth/signup")
def signup(body: Login, request: Request, response: Response):
    if setting("open_signup") not in ("1", "true", "yes"):
        raise HTTPException(403, "Sign-ups are closed; ask the admin for an account")
    if not users_exist():
        raise HTTPException(409, "Create the admin account first")
    user_id = create_user(body.name, body.password, False)
    return _signed_in(request, response, user_id)


@router.post("/auth/login")
def login(body: Login, request: Request, response: Response):
    name = (body.name or "").strip()
    if not users_exist():
        raise HTTPException(409, "Create the admin account first")  # before setup nobody, not even Jellyfin, may sign in
    keys = (f"name:{name.casefold()}", f"ip:{_client(request)}")
    if _throttled(*keys):
        raise HTTPException(429, "Too many wrong passwords. Wait a few minutes and try again.")
    user = one("SELECT id, pw, jellyfin_id FROM users WHERE name = ?", name)
    if user and user["pw"]:
        if check_password(body.password, user["pw"]):
            return _signed_in(request, response, user["id"], body.password)
    elif setting("jellyfin_url") and (user is None or user["jellyfin_id"]):
        user_id = jellyfin_login(name, body.password)
        if user_id:
            return _signed_in(request, response, user_id, body.password)
    else:
        check_password(body.password, "scrypt$00$00")  # same work either way, so timing doesn't reveal names
    _failed(*keys)
    raise Trouble(401, "Wrong name or password", "wrong_password", "Check both and try again.")


def jellyfin_login(name: str, password: str) -> Optional[int]:
    """Sign in with a Jellyfin account; the first time, it gets an account here.
    Jellyfin admins are admins here too."""
    base = setting("jellyfin_url").rstrip("/")
    device = uuid.uuid5(uuid.NAMESPACE_URL, f"parlor:{name}").hex
    auth = f'MediaBrowser Client="Parlor", Device="Parlor", DeviceId="{device}", Version="1.0"'
    try:
        r = requests.post(f"{base}/Users/AuthenticateByName", json={"Username": name, "Pw": password},
                          headers={"Authorization": auth}, timeout=15)
    except requests.RequestException as exc:
        raise Trouble(502, "Couldn't reach Jellyfin to check your password", "jellyfin_down") from exc
    if r.status_code in (400, 401, 403):
        return None
    if not r.ok:
        raise Trouble(502, f"Jellyfin answered {r.status_code}", "jellyfin_down")
    try:
        data = r.json()
    except ValueError as exc:  # a proxy's own page
        raise Trouble(502, "Something else answered in Jellyfin's place", "jellyfin_down") from exc
    try:  # we only needed to know the password is right; don't leave a session behind in Jellyfin
        requests.post(f"{base}/Sessions/Logout", headers={"Authorization": f'{auth}, Token="{data["AccessToken"]}"'}, timeout=5)
    except requests.RequestException:
        pass
    jf = data["User"]
    linked = one("SELECT id FROM users WHERE jellyfin_id = ?", jf["Id"])
    if linked:
        return linked["id"]
    if one("SELECT 1 AS x FROM users WHERE name = ?", jf["Name"]):
        # never hand an existing local account to someone just because the names match
        raise HTTPException(409, f"An account called {jf['Name']} already exists here; sign in with its password")
    is_admin = bool(jf.get("Policy", {}).get("IsAdministrator"))
    cur = db().execute("INSERT INTO users(name, admin, jellyfin_id, created) VALUES (?, ?, ?, ?)",
                       (valid_name(jf["Name"]), int(is_admin), jf["Id"], time.time()))
    return cur.lastrowid


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    import private  # late: it imports this module
    private.drop(session_cookie(request))
    drop_session(session_cookie(request))
    response.delete_cookie(COOKIE, path="/")
    response.delete_cookie(OLD_COOKIE, path="/")
    return {"ok": True}


@router.post("/auth/logout-everywhere")
def logout_everywhere(response: Response, user=Depends(me)):
    db().execute("DELETE FROM sessions WHERE user_id = ?", (user["id"],))
    db().execute("DELETE FROM api_keys WHERE user_id = ?", (user["id"],))  # every way in, keys included
    unpick(user["id"])  # and a TV acting as them
    import private  # late: it imports this module
    private.drop_user(user["id"])
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


DEVICE_DAYS = 365  # an app's device token that goes unused this long is done


def purge():
    """At start: the sessions nobody came back to (a cookie past its days; a device token unused past DEVICE_DAYS), which
    are otherwise only removed when they are tried again. A paired TV's session is left to its next visit (its owner still
    sees it under TVs until then)."""
    now = time.time()
    gone = db().execute("""DELETE FROM sessions WHERE seen < ? AND (device IS NULL OR seen < ?)
                           AND NOT EXISTS (SELECT 1 FROM tvs WHERE tvs.session = sessions.token)""",
                        (now - SESSION_DAYS * 86400, now - DEVICE_DAYS * 86400)).rowcount
    if gone:
        log.info("removed %d sessions nobody came back to", gone)


@router.post("/auth/device")
def device_token(request: Request, user=Depends(me)):
    """The Android app, signed in, asks for its device token: it keeps it sealed in the phone's Keystore and trades it for a
    new session (below) when the cookie is gone or expired. It rides on this device's session row, so You → Devices, signing
    out, signing out everywhere and a new password end it too. Asking again replaces it. Never for a TV: it pairs by code."""
    if user["tv"]:
        raise HTTPException(403, "A TV pairs with a code; it has no device token")
    token = "pd_" + secrets.token_urlsafe(32)
    cur = db().execute("UPDATE sessions SET device = ? WHERE token = ?", (_digest(token), _digest(session_cookie(request))))
    if not cur.rowcount:
        raise HTTPException(401, "Sign in first")
    return {"token": token}


class DeviceToken(BaseModel):
    token: str


@router.post("/auth/device/signin")
def device_signin(body: DeviceToken, request: Request, response: Response):
    """A device token for a fresh session cookie, no sign-in needed. The row keeps its place in You → Devices; the
    token stays the same (ponytail: a rotating one would lock the phone out when the answer is lost on the way)."""
    key = f"ip:{_client(request)}"
    if _throttled(key):
        raise HTTPException(429, "Too many wrong tokens. Wait a few minutes and try again.")
    digest = _digest(body.token)
    token = secrets.token_urlsafe(32)
    # the read and the swap share one write transaction: two signins at once can't both copy the old row (each would leave a session).
    # ponytail: a scan, not an index (SQLite can't add a unique column to a table that exists); a Parlor has a handful of sessions
    con = db()
    con.execute("BEGIN IMMEDIATE")
    try:
        row = one("SELECT token, seen FROM sessions WHERE device = ?", digest) if body.token.startswith("pd_") else None
        if row and time.time() - row["seen"] > DEVICE_DAYS * 86400:
            con.execute("DELETE FROM sessions WHERE token = ?", (row["token"],))
            row = None
        if row:
            new, old = _digest(token), row["token"]
            # the row moves to its new cookie in steps that a failure rolls back whole (a TV's row points at the session's token,
            # and SQLite can't change a token that something points at)
            con.execute("INSERT INTO sessions(token, user_id, created, seen, agent) SELECT ?, user_id, created, ?, agent FROM sessions WHERE token = ?", (new, time.time(), old))
            con.execute("UPDATE tvs SET session = ? WHERE session = ?", (new, old))  # a TV's app stays that TV
            con.execute("DELETE FROM sessions WHERE token = ?", (old,))
            con.execute("UPDATE sessions SET device = ? WHERE token = ?", (digest, new))
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise
    if not row:
        _failed(key)
        raise HTTPException(401, "Sign in again")
    import private  # late: it imports this module
    private.drop_digest(old)  # a private item's key opened under the old cookie isn't carried over: the passphrase is asked again
    set_cookie(response, request, token)
    return {"ok": True}


def _device_id(digest: str) -> str:
    return _digest("device:" + digest)[:16]  # what the page sees: never the stored session token itself


@router.get("/me/sessions")
def my_sessions(request: Request, user=Depends(me)):
    """The devices signed in as you (newest use first), this one marked; a TV that was paired shows as one too."""
    here = _digest(session_cookie(request))
    return [{"id": _device_id(r["token"]), "agent": r["agent"], "created": r["created"], "seen": r["seen"], "current": r["token"] == here, "tv": bool(r["tv"])}
            for r in rows("""SELECT s.token, s.agent, s.created, s.seen, t.id AS tv FROM sessions s LEFT JOIN tvs t ON t.session = s.token
                             WHERE s.user_id = ? ORDER BY s.seen DESC""", user["id"])]


@router.delete("/me/sessions/{device}")
def sign_out_device(device: str, request: Request, response: Response, user=Depends(me)):
    """Sign one of your own devices out. Another person's device is never found: the answer is the same as for no such one."""
    mine = next((r["token"] for r in rows("SELECT token FROM sessions WHERE user_id = ?", user["id"]) if _device_id(r["token"]) == device), None)
    if not mine:
        raise HTTPException(404, "No such device")
    db().execute("DELETE FROM sessions WHERE token = ? AND user_id = ?", (mine, user["id"]))
    import private  # late: it imports this module
    private.drop_digest(mine)
    if mine == _digest(session_cookie(request)):  # this one: the same as signing out
        response.delete_cookie(COOKIE, path="/")
        response.delete_cookie(OLD_COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def whoami(user=Depends(me)):
    from yt import has_cookies  # late: yt imports this module's neighbours

    import acl

    mine = one("SELECT household, pin IS NOT NULL AS has_pin FROM users WHERE id = ?", user["id"])
    return {**user, "jellyfin": bool(user["jellyfin_id"]), "youtube_cookies": has_cookies(user["id"]), **acl.view(user),
            "household": bool(mine["household"]), "has_pin": bool(mine["has_pin"]),
            **({"notice": said["text"]} if user["admin"] and (said := core.notice()) else {})}


class PasswordChange(BaseModel):
    old: str
    new: str


def confirm_password(user: dict, password: str) -> bool:
    """Is this the signed-in person's own password (theirs here, or their Jellyfin one)? Wrong
    guesses count toward the same limit as signing in."""
    keys = (f"name:{user['name'].casefold()}",)
    if _throttled(*keys):
        return False
    row = one("SELECT pw, jellyfin_id FROM users WHERE id = ?", user["id"])
    ok = check_password(password, row["pw"]) if row and row["pw"] else bool(
        row and row["jellyfin_id"] and setting("jellyfin_url") and jellyfin_login(user["name"], password) == user["id"])
    if not ok:
        _failed(*keys)
    return ok


class PinChange(BaseModel):
    pin: Optional[str] = None  # 4 to 8 digits; null clears it
    password: str


@router.put("/me/pin")
def set_pin(body: PinChange, user=Depends(me)):
    """The PIN that guards switching a TV to you. Setting or clearing it takes your password (a TV acting as you doesn't have it)."""
    if body.pin is not None and not re.fullmatch(r"[0-9]{4,8}", body.pin):
        raise HTTPException(422, "A PIN is 4 to 8 digits")
    if not confirm_password(user, body.password):
        raise HTTPException(403, "Your password isn't right")
    db().execute("UPDATE users SET pin = ? WHERE id = ?", (body.pin and hash_password(body.pin), user["id"]))
    unpick(user["id"])  # a TV already acting as them asks for the new one
    return {"ok": True}


@router.post("/me/password")
def change_password(body: PasswordChange, request: Request, user=Depends(me)):
    row = one("SELECT pw FROM users WHERE id = ?", user["id"])
    if not row["pw"]:
        raise HTTPException(409, "This account signs in with Jellyfin; change the password there")
    if not check_password(body.old, row["pw"]):
        raise HTTPException(403, "Your current password isn't right")
    db().execute("UPDATE users SET pw = ? WHERE id = ?", (hash_password(valid_password(body.new)), user["id"]))
    import private  # late: it imports this module
    private.rewrap(user["id"], body.old, body.new)
    # other devices have to sign in again with the new password
    keep = session_cookie(request)
    db().execute("DELETE FROM sessions WHERE user_id = ? AND token != ?", (user["id"], _digest(keep)))
    unpick(user["id"])
    return {"ok": True}


# --- admin: users -----------------------------------------------------------------

def create_user(name, password, is_admin) -> int:
    name, password = valid_name(name), valid_password(password)
    if one("SELECT 1 AS x FROM users WHERE name = ?", name):
        raise HTTPException(409, f"There's already an account called {name}")
    cur = db().execute("INSERT INTO users(name, pw, admin, created) VALUES (?, ?, ?, ?)",
                       (name, hash_password(password), int(bool(is_admin)), time.time()))
    return cur.lastrowid


@router.get("/users")
def list_users(_=Depends(admin)):
    people = rows("""SELECT u.id, u.name, u.admin, u.jellyfin_id IS NOT NULL AS jellyfin, u.seerr_id, u.jf_user, u.created,
                            u.blocked, u.libraries, u.max_rating, u.household, u.pin IS NOT NULL AS has_pin, (SELECT MAX(seen) FROM sessions s WHERE s.user_id = u.id) AS seen
                     FROM users u ORDER BY u.name""")
    for p in people:
        p["blocked"] = [s for s in (p["blocked"] or "").split(",") if s]
        p["libraries"] = None if p["libraries"] is None else json.loads(p["libraries"])
        p["household"], p["has_pin"] = bool(p["household"]), bool(p["has_pin"])
    return people


class NewUser(BaseModel):
    name: str
    password: str
    admin: bool = False


@router.post("/users")
def add_user(body: NewUser, _=Depends(admin)):
    return {"id": create_user(body.name, body.password, body.admin)}


class UserChange(BaseModel):
    admin: Optional[bool] = None
    password: Optional[str] = None
    seerr_id: Optional[int] = None
    unlink_seerr: bool = False
    jf_user: Optional[str] = None  # the Jellyfin user they play as; "" clears it
    household: Optional[bool] = None  # a TV can act as them (tv.py)
    clear_pin: bool = False  # forgot theirs: the TV PIN goes


def _admins_left_without(user_id: int) -> int:
    return one("SELECT COUNT(*) AS n FROM users WHERE admin = 1 AND id != ?", user_id)["n"]


@router.patch("/users/{user_id}")
def change_user(user_id: int, body: UserChange, _=Depends(admin)):
    target = one("SELECT id, pw FROM users WHERE id = ?", user_id)
    if not target:
        raise HTTPException(404, "No such account")
    if body.admin is False and not _admins_left_without(user_id):
        raise HTTPException(409, "There has to be at least one admin")
    if body.admin is not None:
        db().execute("UPDATE users SET admin = ? WHERE id = ?", (int(body.admin), user_id))
        if body.admin:
            import jfaccess  # late: it talks to Jellyfin
            jfaccess.lift({"id": user_id, "jellyfin_id": None})
    if body.password:
        if not target["pw"]:
            raise HTTPException(409, "This account signs in with Jellyfin")
        db().execute("UPDATE users SET pw = ? WHERE id = ?", (hash_password(valid_password(body.password)), user_id))
        db().execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        db().execute("DELETE FROM api_keys WHERE user_id = ?", (user_id,))
        unpick(user_id)
        import private  # late: it imports this module
        private.drop_user(user_id)
    if body.seerr_id is not None or body.unlink_seerr:
        db().execute("UPDATE users SET seerr_id = ? WHERE id = ?", (None if body.unlink_seerr else body.seerr_id, user_id))
    if body.jf_user is not None:
        db().execute("UPDATE users SET jf_user = ? WHERE id = ?", (_jf_user(body.jf_user) or None, user_id))
    if body.household is not None:
        db().execute("UPDATE users SET household = ? WHERE id = ?", (int(body.household), user_id))
        if not body.household:  # out of the household: no TV acts as them, and theirs act as nobody else
            unpick(user_id)
            db().execute("UPDATE tvs SET viewer_id = NULL WHERE user_id = ?", (user_id,))
    if body.clear_pin:
        db().execute("UPDATE users SET pin = NULL WHERE id = ?", (user_id,))
    return {"ok": True}


@router.delete("/users/{user_id}")
def delete_user(user_id: int, user=Depends(admin)):
    if user_id == user["id"]:
        raise HTTPException(409, "You can't delete your own account")
    if not _admins_left_without(user_id):
        raise HTTPException(409, "There has to be at least one admin")
    import jfaccess  # late: it talks to Jellyfin
    jfaccess.forget({"id": user_id})
    db().execute("DELETE FROM users WHERE id = ?", (user_id,))
    import private  # late: it imports this module
    private.drop_user(user_id)
    private.sweep()  # their private files: no key opens them now
    from yt import cookie_path  # late: yt imports core, which this module also uses

    cookie_path(user_id).unlink(missing_ok=True)
    return {"ok": True}


# --- admin: settings ----------------------------------------------------------------

class Settings(BaseModel):
    seerr_url: Optional[str] = None
    seerr_key: Optional[str] = None
    jellyfin_url: Optional[str] = None
    jellyfin_key: Optional[str] = None
    jellyfin_user: Optional[str] = None  # who unlinked accounts play as
    open_signup: Optional[bool] = None
    music_fallback_wanted: Optional[bool] = None  # YouTube for Lidarr's own wanted list too, not only for requests


def _jf_user(value: str) -> str:
    value = (value or "").strip()
    if len(value) > 64:
        raise HTTPException(422, "Jellyfin user names are at most 64 characters")
    return value


def _url(value: str) -> str:
    value = (value or "").strip().rstrip("/")
    if value and not value.startswith(("http://", "https://")):
        raise HTTPException(422, "Addresses start with http:// or https://")
    return value


@router.delete("/settings/notice")
def notice_seen(_=Depends(admin)):
    """An admin read what happened to the database: it isn't said again."""
    core.notice_seen()
    return {"ok": True}


@router.get("/settings")
def get_settings(_=Depends(admin)):
    key = setting("seerr_key")
    return {
        "seerr_url": setting("seerr_url"),
        "seerr_key_set": bool(key),
        "seerr_key_hint": f"…{key[-4:]}" if len(key) > 8 else "",
        "jellyfin_url": setting("jellyfin_url"),
        "jellyfin_key_set": bool(setting("jellyfin_key")),  # the key itself is never sent back
        "jellyfin_user": setting("jellyfin_user"),
        "open_signup": setting("open_signup") in ("1", "true", "yes"),
        "music_fallback_wanted": setting("music_fallback_wanted") == "1",
    }


@router.put("/settings")
def put_settings(body: Settings, _=Depends(admin)):
    if body.seerr_url is not None:
        set_setting("seerr_url", _url(body.seerr_url))
    if body.seerr_key is not None:
        set_setting("seerr_key", body.seerr_key.strip())
    if body.jellyfin_url is not None:
        set_setting("jellyfin_url", _url(body.jellyfin_url))
    if body.jellyfin_key is not None:
        key = body.jellyfin_key.strip()
        if not re.fullmatch(r"[\w.=+/-]{0,128}", key, re.ASCII):
            raise HTTPException(422, "That doesn't look like a Jellyfin API key")
        set_setting("jellyfin_key", key)
    if body.jellyfin_user is not None:
        set_setting("jellyfin_user", _jf_user(body.jellyfin_user))
    if body.open_signup is not None:
        set_setting("open_signup", "1" if body.open_signup else "0")
    if body.music_fallback_wanted is not None:
        set_setting("music_fallback_wanted", "1" if body.music_fallback_wanted else "0")
    return get_settings(_)
