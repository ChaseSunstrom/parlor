"""Jellyfin library limits, held by Jellyfin itself: a limited person plays as a Jellyfin user of their own
(their Jellyfin sign-in, else one Parlor makes, hidden and with a random password nobody needs), and that user's
policy lists the libraries they may see and the highest age rating they may watch (MaxParentalRating). Search, Next up, pictures and streams then all follow it, in Parlor and in
any Jellyfin app. Someone sharing the default Jellyfin user is given their own first, so the others keep theirs."""
import json
import secrets
import threading

from fastapi import HTTPException

import jf
from core import db, one

_lock = threading.Lock()  # one change at a time: a double-click on Save mustn't make two Jellyfin users


def libraries() -> list:
    return [{"id": f["ItemId"], "name": f["Name"], "type": f.get("CollectionType") or ""}
            for f in jf.call("GET", "/Library/VirtualFolders").json() if f.get("ItemId")]


def lift(person):
    """No limits: an admin has everything (on promotion), best effort for the Jellyfin side."""
    db().execute("UPDATE users SET blocked = '' WHERE id = ?", (person["id"],))
    try:
        limit(person, None)
    except HTTPException:
        db().execute("UPDATE users SET libraries = NULL WHERE id = ?", (person["id"],))  # an admin plays as anyone anyway
    try:
        rate(person, None)
    except HTTPException:
        db().execute("UPDATE users SET max_rating = NULL WHERE id = ?", (person["id"],))


def forget(person):
    """The person is being deleted: so is the Jellyfin user Parlor made for them alone."""
    row = one("SELECT jf_user, jf_own FROM users WHERE id = ?", person["id"]) or {}
    if row.get("jf_own") and row.get("jf_user"):
        try:
            jf.call("DELETE", f"/Users/{row['jf_user']}")
        except HTTPException:
            pass  # Jellyfin down: a hidden user with a random password, harmless; an admin can remove it there


def _own_user(person) -> str:
    """Their own Jellyfin user's id: their sign-in, the one Parlor made for them, or a new one."""
    row = one("SELECT name, jellyfin_id, jf_user, jf_own FROM users WHERE id = ?", person["id"])
    if row["jellyfin_id"]:
        return row["jellyfin_id"]
    users = jf.call("GET", "/Users").json()
    if row["jf_own"] and any(u["Id"] == row["jf_user"] for u in users):
        return row["jf_user"]  # (one deleted in Jellyfin since is made again below)
    taken = {u["Name"].lower() for u in users}
    name = next(n for n in (f"parlor-{row['name']}-{i}" if i else f"parlor-{row['name']}" for i in range(100)) if n.lower() not in taken)
    made = jf.call("POST", "/Users/New", json={"Name": name, "Password": secrets.token_urlsafe(24)}).json()
    db().execute("UPDATE users SET jf_user = ?, jf_own = 1 WHERE id = ?", (made["Id"], person["id"]))
    jf._users.drop("all")
    return made["Id"]


def limit(person, ids):
    """Only these libraries (a list), or every one (None). Until Jellyfin has taken a limit, the person sees no
    library at all: a failure never leaves them seeing everything."""
    with _lock:
        _limit(person, ids)
    _look_again()


def _look_again():
    """items they could see a moment ago may be hidden now, and their pictures with them"""
    for kept in (jf._seen, jf._pics):
        with kept.lock:
            kept.data.clear()


def _limit(person, ids):
    before = one("SELECT libraries FROM users WHERE id = ?", person["id"])["libraries"]
    if ids is None and before is None:
        return  # already every library: nothing to change
    if ids is not None:
        db().execute("UPDATE users SET libraries = '[]' WHERE id = ?", (person["id"],))  # closed until it's done
        known = {lib["id"] for lib in libraries()}
        if any(i not in known for i in ids):
            db().execute("UPDATE users SET libraries = ? WHERE id = ?", (before, person["id"]))
            raise HTTPException(422, "Jellyfin has no such library")
    _push(person, EnableAllFolders=ids is None, EnabledFolders=list(ids or []))
    db().execute("UPDATE users SET libraries = ? WHERE id = ?", (None if ids is None else json.dumps(list(ids)), person["id"]))


def _push(person, **changes):
    """Their own Jellyfin user's policy as it is, with these changes (a None drops the key), posted back."""
    uid = _own_user(person)
    users = jf.call("GET", "/Users").json()
    policy = dict(next((u.get("Policy") or {} for u in users if u["Id"] == uid), {}))
    kept = one("SELECT max_rating FROM users WHERE id = ?", person["id"])["max_rating"]
    if kept is not None and "MaxParentalRating" not in changes:  # a Jellyfin user made again carries the age limit it had
        changes = {**changes, "MaxParentalRating": kept, "BlockUnratedItems": UNRATED}
    for k, v in changes.items():
        policy.pop(k, None)
        if v is not None:
            policy[k] = v
    row = one("SELECT jf_own, jf_user, jellyfin_id FROM users WHERE id = ?", person["id"])
    if row["jf_own"] and uid == row["jf_user"] and not row["jellyfin_id"]:
        policy["IsHidden"] = True  # only the user Parlor made: someone's own Jellyfin account stays as it was
    jf.call("POST", f"/Users/{uid}/Policy", json=policy)
    jf._users.drop("all")


# Music has no age rating, so a limit never blocks it; everything else with no rating is hidden from a limited person.
UNRATED = ["Movie", "Series", "Trailer", "LiveTvProgram", "LiveTvChannel", "ChannelContent", "Book", "Other"]  # Jellyfin's UnratedItem names: any other and it refuses the whole policy


def rate(person, rating):
    """Hide what is rated above this (Jellyfin's own number: MaxParentalRating), and what has no rating; None lifts it.
    Unlike a library limit, a failure leaves the stored limit as it was."""
    with _lock:
        if rating is None and one("SELECT max_rating FROM users WHERE id = ?", person["id"])["max_rating"] is None:
            return  # nothing to lift, and no Jellyfin user to make for it (a limit is always sent again: Jellyfin may have lost it)
        _push(person, MaxParentalRating=rating, BlockUnratedItems=UNRATED if rating is not None else [])
        db().execute("UPDATE users SET max_rating = ? WHERE id = ?", (rating, person["id"]))
    _look_again()
