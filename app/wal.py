"""The database and its side files (-wal and -shm) stay where they are while Parlor runs, and never go missing in silence.

What went wrong before (2026-12-12 and 2026-12-23): SQLite deletes the WAL when the last program closes the database, and
knows that by a lock on the database file. Those are POSIX locks: closing ANY handle a process has on the file drops all
of its locks. Parlor did that with each new thread, so to a second process nobody had the database open. One that merely
looked at it (the container's own Python, SQLite 3.46) wrote the WAL back and deleted it when it ended. SQLite keeps one
index of the WAL per process: the old threads went on in the deleted WAL and new ones in a new file, both by that one
index, and from then on every query failed.

Two things here:
- hold(): a lock no close() can drop (an "open file description" lock), which refuses a second process the one lock it
  needs to delete the WAL, and a connection that stays open. Parlor always has the database and its WAL in hand.
- look(): for what no lock stops (rm, mv, a cleanup script), a cheap look every few seconds and before each new
  connection: is the file at each place still the one Parlor has open? While every thread writes in one WAL, that file and
  the database are whole together: writing stops, a copy of the two is checked, what is missing is put back, and Parlor
  restarts. When another database or another WAL is in play, no program can tell what is right: everything is kept, and
  Parlor stops using the database and says so.

Copies are deleted only when the files in place are proven to be the ones that were checked. "Damaged" is only what SQLite
calls damage: a full disk or too many open files is trouble that passes, and is tried again."""
import errno
import json
import logging
import os
import shutil
import struct
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None

log = logging.getLogger("parlor.wal")
OFD_SETLK = 37 if fcntl and sys.platform == "linux" else None  # F_OFD_SETLK, by its number: not every Python has the name
SHARED_FIRST, SHARED_SIZE = 0x40000000 + 2, 510  # the bytes SQLite locks: shared by whoever has it open, whole by who closes it last
LOOK = 5  # seconds between two looks: three stat calls
SURE = 0.1  # a file missing for less than this was only being renamed
AGAIN = 30  # seconds before another try after one that failed
OFTEN, HOUR = 3, 3600  # so many restarts in an hour, then no more: something keeps deleting the files
PASSES = {3, 5, 6, 8, 9, 10, 13, 14, 15, 22}  # SQLite's codes for trouble that isn't damage: PERM BUSY LOCKED READONLY INTERRUPT IOERR FULL CANTOPEN PROTOCOL NOLFS
NOTICE = "db-notice.json"
SEE = "docs/security.md, “If the database's files are deleted or replaced”"
STOPPED = {  # what people see on every page
    "mixed": f"Parlor stopped using its database so nothing gets damaged: another program changed the database's files while Parlor ran. An admin finds what to do in {SEE}.",
    "replaced": f"Parlor stopped using its database: another database was put in its place while Parlor ran. A restart carries on with that one; an admin finds more in {SEE}.",
    "missing": f"Parlor doesn't start: its database is gone, and there was one here before. An admin finds what to do in {SEE}.",
    "often": f"Parlor stopped using its database: something keeps deleting the database's files. Everything is saved; an admin finds what to do in {SEE}.",
}
TOLD = {  # what an admin reads afterwards; {when}, {where}: the folders with the copies
    "saved": "On {when} another program deleted a file of Parlor's database; Parlor put it back and restarted itself, and nothing was lost.",
    "mixed": "On {when} another program changed the files of Parlor's database, so what was changed around then may be missing (copies are in {where}; see {see}).",
    "replaced": "On {when} another database was put in place of Parlor's while it ran; what Parlor had until then is in {where} (see {see}).",
    "often": "On {when} something had deleted files of Parlor's database again and again, so Parlor stopped; everything was saved (copies are in {where}; see {see}).",
}
_held: dict = {}  # database path -> what hold() keeps open
_tried = -1e9  # when saving last failed (a full disk, a writer that didn't finish)
_unread = 0  # how often in a row the memory ran out over the copy: SQLCipher says that of a damaged page too
stopped = ""  # why Parlor no longer touches the database, in the words people see
saving = False  # something lost is being saved: whoever starts something with the database waits (core.db)
lock = threading.RLock()  # opening a connection, and saving: never both at once


class Unread(Exception):
    """The notice is there, and isn't one (damaged, or of another key)."""


class Stopped(Exception):
    """Parlor doesn't use its database any more until somebody looked at it (the text says why)."""


def restart():
    os._exit(3)  # at once, with writing still held back; non-zero, so "on-failure" restart policies restart it too


# --- what Parlor holds -------------------------------------------------------------------------

def _ofd(fd: int, kind: int):
    fcntl.fcntl(fd, OFD_SETLK, struct.pack("hhqqi", kind, os.SEEK_SET, SHARED_FIRST, SHARED_SIZE, 0))


def _lock(h):
    """the lock that keeps other programs from deleting the WAL. h.locked: True, False (somebody was in the way: look() tries again) or None (never here)"""
    try:
        _ofd(h.fd, fcntl.F_RDLCK)
        h.locked = True
    except (BlockingIOError, PermissionError):  # EAGAIN, EACCES: another program has the database for itself at this moment
        h.locked = False
    except OSError as exc:  # a network folder: SQLite's own locks are all there is
        h.locked = None
        log.warning("this folder doesn't take the lock that keeps other programs from deleting the database's WAL (%s)", exc)


def _of(st) -> tuple:
    return st.st_dev, st.st_ino


def hold(path: Path, connect):
    """path is open in WAL mode: keep it so. connect() gives the connection that stays open. The descriptor of the database opened
    here is never closed while Parlor runs: closing it would drop the locks of every connection. (The WAL has none.)"""
    if path in _held or OFD_SETLK is None:  # only Linux, as in Parlor's container; Windows deletes no open file
        return
    keeper = connect()
    try:
        keeper.execute("SELECT count(*) FROM sqlite_master").fetchone()  # from here on it has the WAL open
        place = Path(os.path.realpath(path))  # SQLite puts the side files beside the real file
        shm = _of(os.stat(f"{place}-shm"))  # never opened here: its locks are POSIX locks too
        wal = os.open(f"{place}-wal", os.O_RDONLY)
        fd = os.open(path, os.O_RDONLY)
    except BaseException:
        keeper.close()
        raise
    h = SimpleNamespace(path=path, keeper=keeper, fd=fd, wal=wal, locked=False, files={
        path.name: (path, _of(os.fstat(fd))), path.name + "-wal": (Path(f"{place}-wal"), _of(os.fstat(wal))), path.name + "-shm": (Path(f"{place}-shm"), shm)},
        place=place, left=None, before=None, unread=0, mute=False)  # of tries that failed: a folder that couldn't be removed, a notice that couldn't be put back, how often
        # it couldn't be read; mute: there is one that can't be read, and none is written over it
    _held[path] = h
    _lock(h)


def holds(path: Path) -> bool:
    return path in _held


def release():
    """As if Parlor had ended (tests)."""
    global stopped, _tried, _unread, saving
    with lock:
        for h in _held.values():
            if h.locked:
                _ofd(h.fd, fcntl.F_UNLCK)
            h.keeper.close()
            os.close(h.wal)
            os.close(h.fd)
        _held.clear()
        stopped, _tried, _unread, saving = "", -1e9, 0, False


# --- is it all still there? --------------------------------------------------------------------

def _at(file: Path, it: tuple) -> str:
    """what is at this place: "ours" (the file Parlor has open), "gone", "other", or "unknown" (the folder doesn't answer: no reason to act)"""
    try:
        return "ours" if _of(os.stat(file)) == it else "other"
    except FileNotFoundError:
        return "gone"
    except OSError:
        return "unknown"


def lost(path: Path) -> list:
    """the files of the database that aren't where Parlor has them open: deleted, moved away, or another file in the place.
    What it writes in such a file, nothing else can read, and a restart loses it"""
    h = _held.get(path)
    return [name for name, (file, it) in h.files.items() if _at(file, it) in ("gone", "other")] if h else []


def _others(h) -> dict:
    """WALs of this database that Parlor's threads hold besides the one of hold(), with something in them: {file: descriptor}"""
    found, start, ours = {}, f"{h.place}-wal", h.files[h.path.name + "-wal"][1]
    for fd in os.listdir("/proc/self/fd"):
        try:
            to = os.readlink(f"/proc/self/fd/{fd}")
            st = os.fstat(int(fd))
            if to.startswith(start) and _of(st) != ours and st.st_size and os.readlink(f"/proc/self/fd/{fd}") == to:  # the number may go to another file meanwhile
                found[_of(st)] = int(fd)
        except OSError:  # closed meanwhile
            pass
    return found


# --- saving it ---------------------------------------------------------------------------------

def _copy(fd: int, to: Path):
    """what an open file holds, by its own descriptor: opening and closing the database's file here would drop its locks"""
    was, at = _of(os.fstat(fd)), 0
    with os.fdopen(os.open(to, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
        while part := os.pread(fd, 1 << 20, at):
            out.write(part)
            at += len(part)
        out.flush()
        os.fsync(out.fileno())
    if _of(os.fstat(fd)) != was:  # its thread ended meanwhile, and the number went to another file
        raise OSError("a file of the database was closed while it was copied")


def _sync(folder: Path):
    fd = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _damage(exc: Exception) -> bool:
    """Does this error say the database is damaged? Trouble that passes (a full disk, no free descriptors, busy) is raised: it is
    tried again. SQLite's own code decides: SQLCipher says plain ERROR of a page that isn't right, and vault.WrongKey wraps any error."""
    global _unread
    real = exc
    while real.__cause__ is not None:
        real = real.__cause__
    if isinstance(real, MemoryError):  # memory that ran out, or a page SQLCipher can't read
        _unread += 1
        if _unread < 3:
            raise exc
        return True
    code = getattr(real, "sqlite_errorcode", None)
    if isinstance(real, OSError) or code is None or code & 0xFF in PASSES:
        raise exc
    return True


def _whole(copy: Path, connect) -> bool:
    """the copied database and its WAL open together, and every page of it is right"""
    global _unread
    try:
        conn = connect(copy)
        try:
            said = conn.execute("PRAGMA quick_check").fetchone()[0]
        finally:
            conn.close()
    except Exception as exc:
        log.error("the copy of the database can't be read (%s: %s)", type(exc).__name__, exc.__cause__ or exc)
        return not _damage(exc)
    _unread = 0
    return said == "ok"


def _hold_writing(keeper) -> bool:
    """Nobody writes from here until the process ends. False: the database is too damaged even for that."""
    try:
        if not keeper.in_transaction:
            keeper.execute("BEGIN IMMEDIATE")
        return True
    except Exception as exc:
        log.error("writing can't be held back (%s: %s)", type(exc).__name__, exc)
        return not _damage(exc)


def _put(copy: Path, to: Path) -> tuple:
    """The copy to its place, whole or not at all, and never over a file that came there meanwhile. Which file it is now."""
    new = to.with_name(to.name + ".back")
    shutil.copyfile(copy, new)
    try:
        os.chmod(new, 0o600)
        with open(new, "rb") as f:
            os.fsync(f.fileno())
            it = _of(os.fstat(f.fileno()))
        try:
            os.link(new, to)
        except FileExistsError:
            raise
        except OSError:  # a folder that knows no hard links
            if os.path.lexists(to):
                raise
            os.rename(new, to)
        return it
    finally:
        new.unlink(missing_ok=True)


def _empty(file: Path, it: tuple) -> bool:
    """another file is in this place, with nothing in it: SQLite makes one when it opens a database whose files were just deleted"""
    return _at(file, it) == "other" and file.stat().st_size == 0


def _save(h, folder: Path, connect, held_back: bool) -> str:
    """With writing held back (else the copies are only kept): "saved" when every file is in its place and whole, else why not. The
    copies stay in the folder either way. Trouble that passes is raised, with everything as it was before."""
    name = h.path.name
    db, wal, shm = (h.files[n] for n in (name, name + "-wal", name + "-shm"))
    more = _others(h)
    _copy(h.fd, folder / name)
    _copy(h.wal, folder / f"{name}-wal{'-1' if more else ''}")  # one: beside the copy, as SQLite looks for it
    for n, fd in enumerate(more.values()):
        _copy(fd, folder / f"{name}-wal-{n + 2}")
    theirs = _at(*wal) == "other" and wal[0].stat().st_size > 0 and _of(wal[0].stat()) not in more
    if theirs:
        shutil.copyfile(wal[0], folder / f"{name}-wal-on-disk")
    _sync(folder)
    if _at(*db) == "other" and not _empty(*db):
        for file, it in (wal, shm):  # Parlor's own WAL beside another database would damage it; what is in it is in the folder
            if _at(file, it) == "ours":
                file.unlink()
        return "replaced"
    if not held_back or more or theirs:  # two WALs, one index: neither is the truth
        return "mixed"
    test = folder / "check"  # opening a copy changes it, and the copies must stay as they were found
    test.mkdir(mode=0o700)
    try:
        for n in (name, name + "-wal"):
            shutil.copyfile(folder / n, test / n)
        if not _whole(test / name, connect):
            return "mixed"
    finally:
        shutil.rmtree(test, ignore_errors=True)
    back = []
    try:
        for file, it in (db, wal):
            if _empty(file, it):
                file.unlink()
        if _at(*db) == "gone":  # first: SQLite deletes a WAL that has no database
            db = (h.place, _put(folder / name, h.place))
            back.append(db)
        if _at(*wal) != "ours":
            wal = (wal[0], _put(folder / f"{name}-wal", wal[0]))
            back.append(wal)
        _sync(h.place.parent)
        if (_at(*db), _at(*wal)) != ("ours", "ours"):
            raise OSError("the database's files changed again while they were put back")
    except BaseException:
        for file, it in reversed(back):  # as it was: the next try starts from what Parlor has open
            if _at(file, it) == "ours":
                file.unlink()
        raise
    return "saved"


def _free(folder: Path) -> Path:
    """this name, or with -2, -3 ... when it is taken: a clock can say the same second twice"""
    n, free = 1, folder
    while os.path.lexists(free):
        n += 1
        free = folder.with_name(f"{folder.name}-{n}")
    return free


def _earlier(h, read) -> dict:
    """The notice from before. When it can't be read because Parlor is short of something, that is tried again, but not for ever: it is a
    courtesy, and never decides whether the data is saved"""
    try:
        note = _note(h.path, read)
        h.unread, h.mute = 0, False
        return note
    except (OSError, Unread) as exc:
        h.unread += 1
        short = getattr(exc, "errno", 0) in (errno.EMFILE, errno.ENFILE, errno.ENOMEM)
        if short and h.unread < 3:
            raise
        h.mute = short or not _aside(h.path, exc)  # one that is only out of reach may be a good one: it stays
    try:
        kept = _kept(h.place)  # which of them an admin read of is in that notice: said again
    except OSError:
        kept = []
    return {"at": time.time(), "what": "mixed", "folders": kept, "times": []} if kept else {}


def look(path: Path, connect, read, write):
    """Is every file of the database still in its place? If not: save it and restart (this doesn't return), or stop using the
    database (Stopped). connect(path) opens a database; read(path) and write(path, bytes) do a file of Parlor's own (the notice)."""
    global _tried, saving, stopped
    if stopped:
        raise Stopped(stopped)
    h = _held.get(path)
    if not h:
        return
    if h.locked is False:
        _lock(h)
    if not lost(path):
        return
    with lock:
        if stopped:
            raise Stopped(stopped)
        if time.monotonic() - _tried < AGAIN:
            raise Stopped("Parlor is saving its database. Try again in a minute.")
        time.sleep(SURE)
        if not (names := " and ".join(lost(path))):
            return
        log.error("%s was deleted, moved or replaced while Parlor runs: saving what Parlor holds", names)
        before, now = h.before, time.time()
        folder, ours, told = h.left or _free(h.place.parent / time.strftime("recover-%Y%m%d-%H%M%S")), h.left is not None, False
        saving = True  # SQLite gives the turn to write to whoever asks at the right moment: among busy writers this one might never get it
        try:
            if before is None:
                before = _earlier(h, read)
            times = [t for t in before.get("times", []) if now - t < HOUR]
            kept = [*before.get("folders", []), folder.name]  # with those an admin hasn't read of yet
            held_back = _hold_writing(h.keeper)
            if h.mute:
                write = _silent
            told = _tell(path, write, {"at": now, "what": "mixed", "folders": kept, "times": times})  # said first: Parlor may be killed at any step from here
            if ours:
                shutil.rmtree(folder, ignore_errors=True)
            folder.mkdir(mode=0o700, parents=True)
            ours = True
            what = _save(h, folder, connect, held_back)
        except Exception:
            _tried, saving = time.monotonic(), False
            if h.keeper.in_transaction:
                h.keeper.execute("ROLLBACK")
            if ours:  # never a folder this process didn't make: it may hold the only copy of an earlier trouble
                shutil.rmtree(folder, ignore_errors=True)  # nothing is lost by that: Parlor still has the files open
                h.left = folder if folder.exists() else None  # with no descriptor free not even that works: the next try takes the same folder
            if told:  # else what was there still is
                h.before = None if _tell(path, write, before) else before
            raise
        if what == "saved":
            times.append(now)
            if len(times) > OFTEN:
                what = "often"
        if what == "saved":
            again = before.get("folders")  # an older trouble nobody read of stays said
            _tell(path, write, {"at": now, "what": before.get("what") if again else what, "folders": again or [], "times": times})
            shutil.rmtree(folder, ignore_errors=True)
            log.error("everything is saved and in its place. Restarting to carry on with it")
            restart()
        _tell(path, write, {"at": now, "what": what, "folders": kept, "times": times})
        stopped, saving = STOPPED[what], False
        log.error("Parlor stopped using its database (%s). Copies of what it had are in %s. See %s", what, folder, SEE)
        raise Stopped(stopped)


def check_start(path: Path, read):
    """No database (or an empty file, as any program makes that only looks), but something on the disk says there was one: an empty one would
    hide what is kept, and offer the first visitor the admin's account. So nothing is made in its place (Stopped). What says so: copies in
    recover-*, a night's copy, the plain copy of the conversion, a WAL with something in it, a notice that names copies or can't be read.
    Not the key: it is made before the database, so a first start that was cut off has one too."""
    global stopped
    for left in Path(os.path.realpath(path)).parent.glob("recover-*/check"):  # Parlor was killed while it looked through a copy
        shutil.rmtree(left, ignore_errors=True)
    if path.exists() and path.stat().st_size:
        return
    place = Path(os.path.realpath(path))
    try:
        signs = _kept(place) + [f"{b.parent.name}/{b.name}" for b in sorted(path.parent.glob(f"backups/{path.stem}-*.db"))[-1:]]
        signs += [p.name for p in (place.with_name(place.name + "-wal"), path.with_name(path.name + ".plain-backup")) if p.exists() and p.stat().st_size]
        signs = signs or _note(path, read).get("folders", [])  # only then: reading it with the key gone would make a new key
    except (OSError, Unread) as exc:  # there is something that can't be read: enough to be careful
        signs = [f"something here can't be read ({exc})"]
    if signs:
        stopped = STOPPED["missing"]
        log.error("%s isn't there, but there was one: %s. Parlor makes no new one. See %s", path.name, ", ".join(signs), SEE)
        raise Stopped(stopped)


# --- telling the admin -------------------------------------------------------------------------

def _note(path: Path, read) -> dict:
    """the notice file: {"at", "what", "folders", "times": the restarts of the last hour}, without "what" once it was read. {}: there is none.
    OSError: it can't be read right now. Unread: it is no notice"""
    file = path.with_name(NOTICE)
    if not file.exists():
        return {}
    try:
        note = json.loads(read(file))
        if (all(isinstance(f, str) for f in list(note.get("folders", []))) and all(isinstance(t, (int, float)) for t in list(note.get("times", [])))
                and ("what" not in note or note["what"] in TOLD and isinstance(note["at"], (int, float)))):
            return note
    except OSError:
        raise
    except Exception as exc:  # another key, half a file, no object
        raise Unread(f"{file.name}: {type(exc).__name__}") from exc
    raise Unread(f"{file.name} has something else in it")


def _aside(path: Path, why: Exception) -> bool:
    """An unreadable notice keeps its text, under a free name: it may name folders. Whatever goes wrong here stops nothing"""
    try:
        to = _free(path.with_name(NOTICE + ".unread"))
        os.rename(path.with_name(NOTICE), to)
        log.error("the notice about the database can't be read (%s): it is kept as %s", why, to.name)
        return True
    except OSError as exc:
        log.error("the notice about the database can't be read (%s), nor put aside (%s): it stays, and no new one is written", why, exc)
        return False


def _silent(*_):
    raise OSError("the one that is there can't be read now, and is kept")


def _kept(place: Path) -> list:
    """the recover-* folders beside the database with something of it in them"""
    return sorted(d.name for d in place.parent.glob("recover-*") if any(f.is_file() and f.stat().st_size for f in d.glob(place.name + "*")))


def _tell(path: Path, write, note: dict) -> bool:
    try:
        if note.get("what") or note.get("times"):
            write(path.with_name(NOTICE), json.dumps(note).encode())
        else:
            path.with_name(NOTICE).unlink(missing_ok=True)
        return True
    except Exception as exc:  # the notice is a courtesy: the data is what counts
        log.error("couldn't write the notice for the admin (%s)", exc)
        return False


def notice(path: Path, read) -> dict:
    """What an admin still has to be told ({} when nothing): {"text", "at"}."""
    try:
        note = _note(path, read)
    except (OSError, Unread):  # the page it is part of goes on
        return {}
    if note.get("what") not in TOLD:
        return {}
    when = time.strftime("%Y-%m-%d at %H:%M", time.localtime(note["at"]))
    return {"at": note["at"], "text": TOLD[note["what"]].format(when=when, where=" and ".join(note.get("folders", [])), see=SEE)}


def seen(path: Path, read, write):
    """An admin read it. How often it happened in the last hour stays known."""
    try:
        times = _note(path, read).get("times", [])
    except Unread as exc:
        if not _aside(path, exc):
            return
        times = []
    _tell(path, write, {"times": times})
