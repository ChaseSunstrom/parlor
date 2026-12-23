"""The database's side files (-wal and -shm) stay where they are while Parlor runs, and never go missing in silence.

What went wrong before (2026-12-12 and 2026-12-23): SQLite deletes the WAL when the last program closes the database, and
knows that by a lock on the database file. Those are POSIX locks: closing ANY handle a process has on the file drops all
of its locks. Parlor did that with each new thread, so to a second process nobody had the database open. One that merely
looked at it (the container's own Python, SQLite 3.46) wrote the WAL back and deleted it when it ended. SQLite keeps one
index of the WAL per process: the old threads went on in the deleted WAL and new ones in a new file, both by that one
index, and from then on every query failed.

Two things here:
- hold(): a lock no close() can drop (an "open file description" lock), which refuses a second process the one lock it
  needs to delete the WAL, and a connection that stays open, so Parlor always has the WAL in hand.
- look(): for what no lock stops (rm, a cleanup script), a cheap look every few seconds and before each new connection.
  While every thread still writes in one deleted WAL that file and the database are whole together: writing stops, the
  two are checked as a copy, the WAL is put back, and Parlor restarts. When two WALs are in play neither is the truth and
  no program can put them together: everything is kept beside the database, and Parlor stops using it and says so."""
import json
import logging
import os
import shutil
import struct
import sys
import threading
import time
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None

log = logging.getLogger("parlor.wal")
OFD_SETLK = 37 if fcntl and sys.platform == "linux" else None  # F_OFD_SETLK, by its number: not every Python has the name
SHARED_FIRST, SHARED_SIZE = 0x40000000 + 2, 510  # the bytes SQLite locks: shared by whoever has it open, whole by who closes it last
AGAIN = 30  # seconds before another try after one that failed
LOOK = 5  # seconds between two looks: a list of this process's open files, about a millisecond
NOTICE = "db-notice.json"
SEE = "docs/security.md, “If the database's WAL is deleted”"
STOPPED = ("Parlor stopped using its database so nothing gets damaged: another program changed the database's files while Parlor ran. "
           f"An admin finds what to do in {SEE}.")
_held: dict = {}  # database path -> (its file's descriptor with the lock on it, the connection that stays open)
_tried = -1e9  # when saving last failed (a full disk, a writer that didn't finish)
stopped = ""  # why Parlor no longer touches the database, in the words people see
saving = False  # a lost WAL is being saved: whoever starts something with the database waits (core.db)
lock = threading.RLock()  # opening a connection, and saving a lost WAL: never both at once


class Stopped(Exception):
    """Parlor doesn't use its database any more until somebody looked at it (the text says why)."""


def restart():
    os._exit(3)  # at once, with writing still held back; non-zero, so "on-failure" restart policies restart it too


def _ofd(fd: int, kind: int):
    fcntl.fcntl(fd, OFD_SETLK, struct.pack("hhqqi", kind, os.SEEK_SET, SHARED_FIRST, SHARED_SIZE, 0))


def hold(path: Path, connect):
    """path is open in WAL mode: keep it so. connect() gives the connection that stays open. The descriptor opened here is
    never closed while Parlor runs: closing it would drop the locks of every connection."""
    if path in _held:
        return
    keeper = connect()
    keeper.execute("SELECT count(*) FROM sqlite_master").fetchone()  # from here on it has the WAL open
    fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC)
    _held[path] = (fd, keeper)
    if OFD_SETLK is None:
        return
    try:
        _ofd(fd, fcntl.F_RDLCK)
    except OSError as exc:  # a network folder: SQLite's own locks are all there is
        log.warning("this folder doesn't take the lock that keeps other programs from deleting the database's WAL (%s)", exc)


def holds(path: Path) -> bool:
    return path in _held


def release():
    """As if Parlor had ended (tests)."""
    global stopped, _tried, saving
    with lock:
        for fd, keeper in _held.values():
            if OFD_SETLK is not None:
                _ofd(fd, fcntl.F_UNLCK)
            keeper.close()
            os.close(fd)
        _held.clear()
        stopped, _tried, saving = "", -1e9, False


def _open(path: Path) -> dict:
    """the side files of this database that Parlor has open: name -> {inode: (descriptor, is it deleted)}"""
    found: dict = {path.name + "-wal": {}, path.name + "-shm": {}}
    where = {str(path) + "-wal": path.name + "-wal", str(path) + "-shm": path.name + "-shm"}
    try:
        fds = os.listdir("/proc/self/fd")  # Linux, as in its container; elsewhere nothing is known
    except OSError:
        return found
    for fd in fds:
        try:
            to = os.readlink(f"/proc/self/fd/{fd}")
            name = where.get(to.removesuffix(" (deleted)"))
            if name:
                found[name][os.fstat(int(fd)).st_ino] = (int(fd), to.endswith(" (deleted)"))
        except OSError:  # closed meanwhile
            pass
    return found


def lost(path: Path) -> list:
    """the side files that were deleted while Parlor has them open: what it writes now is in a file only it can see. A
    file another program made again in its place is still not the one Parlor writes"""
    return [name for name, files in _open(path).items() if any(gone for _, gone in files.values())]


def _copy(fd: int, to: Path):
    """what an open file holds, by its own descriptor: opening and closing the database's file here would drop its locks"""
    was, at = os.fstat(fd).st_ino, 0
    with os.fdopen(os.open(to, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
        while part := os.pread(fd, 1 << 20, at):
            out.write(part)
            at += len(part)
        out.flush()
        os.fsync(out.fileno())
    if os.fstat(fd).st_ino != was:  # its thread ended meanwhile, and the number went to another file
        raise OSError("a file of the database was closed while it was copied")


def _sync(folder: Path):
    fd = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _whole(copy: Path, connect) -> bool:
    """the copied database and its WAL open together, and every page of it is right"""
    try:
        conn = connect(copy)
        try:
            return conn.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        finally:
            conn.close()
    except Exception as exc:  # MemoryError too: what SQLCipher makes of a page that isn't right
        log.error("the copy of the database can't be read (%s)", type(exc).__name__)
        return False


def look(path: Path, connect, write):
    """Is every side file still in its place? If one was deleted: save it and restart (this doesn't return), or stop using
    the database (Stopped). connect(path) opens a database, write(path, bytes) a file of Parlor's own (the notice)."""
    global _tried, saving
    if stopped:
        raise Stopped(stopped)
    if path not in _held or not lost(path):
        return
    with lock:
        if stopped:
            raise Stopped(stopped)
        if time.monotonic() - _tried < AGAIN:
            raise Stopped("Parlor is saving its database. Try again in a minute.")
        names = " and ".join(lost(path))
        log.error("%s was deleted while Parlor runs: saving what is in it", names)
        fd, keeper = _held[path]
        folder = path.parent / time.strftime("recover-%Y%m%d-%H%M%S")
        saving = True  # SQLite gives the turn to write to whoever asks at the right moment: among busy writers this one might never get it
        try:
            safe = _save(path, folder, fd, connect, _hold_writing(keeper))
        except Exception:
            _tried, saving = time.monotonic(), False
            if keeper.in_transaction:
                keeper.execute("ROLLBACK")
            raise
        note = {"at": time.time(), "saved": safe, "folder": "" if safe else folder.name}
        try:
            write(path.with_name(NOTICE), json.dumps(note).encode())
        except Exception:  # the notice is a courtesy: the data is what counts
            log.exception("couldn't write the notice for the admin")
        if safe:
            log.error("everything in the deleted file is saved. Restarting to carry on with it")
            restart()
        saving = False
        _stop(f"what Parlor holds of {names} isn't one whole database. Copies are in {folder}")


def _hold_writing(keeper) -> bool:
    """Nobody writes from here until the process ends. False: the database is too damaged even for that. A writer that
    doesn't finish in time is an error, and the next look tries again."""
    try:
        keeper.execute("BEGIN IMMEDIATE")
        return True
    except Exception as exc:
        if "locked" in str(exc) or "busy" in str(exc):
            raise
        log.error("the database can't be read any more (%s)", type(exc).__name__)
        return False


def _stop(why: str):
    global stopped
    stopped = STOPPED
    log.error("Parlor stopped using its database: %s. See %s", why, SEE)
    raise Stopped(stopped)


def _save(path: Path, folder: Path, fd: int, connect, held_back: bool) -> bool:
    """With writing held back (else the copies are only kept): True when the WAL is back in its place and whole, else its copies stay in the folder."""
    wal = path.with_name(path.name + "-wal")
    held = _open(path)[wal.name]
    folder.mkdir(mode=0o700)
    kept = False
    try:
        _copy(fd, folder / path.name)
        for n, (its, _) in enumerate(held.values()):  # one: beside the copy, as SQLite looks for it
            _copy(its, folder / (wal.name + (f"-{n + 1}" if len(held) > 1 else "")))
        others = wal.exists() and wal.stat().st_ino not in held and wal.stat().st_size > 0
        if others:
            shutil.copyfile(wal, folder / (wal.name + "-on-disk"))
        _sync(folder)
        if not held_back or len(held) != 1 or others:  # two WALs, one index: neither is the truth
            kept = True
            return False
        test = folder / "check"  # opening a copy changes it, and the copies must stay as they were found
        test.mkdir(mode=0o700)
        for name in (path.name, wal.name):
            shutil.copyfile(folder / name, test / name)
        whole = _whole(test / path.name, connect)
        shutil.rmtree(test)
        if not whole:
            kept = True
            return False
        if not wal.exists() or wal.stat().st_ino not in held:
            os.replace(folder / wal.name, wal)
            _sync(path.parent)
        return True
    finally:
        if not kept:
            shutil.rmtree(folder, ignore_errors=True)


def notice(path: Path, read) -> dict:
    """What an admin still has to be told ({} when nothing): {"text", "at"}."""
    file = path.with_name(NOTICE)
    if not file.exists():
        return {}
    try:
        note = json.loads(read(file))
        when = time.strftime("%Y-%m-%d at %H:%M", time.localtime(note["at"]))
    except Exception:
        log.exception("the notice about the database can't be read")
        return {}
    if note["saved"]:
        return {"at": note["at"], "text": f"On {when} another program deleted a file of Parlor's database; Parlor put it back and restarted itself, and nothing was lost."}
    return {"at": note["at"], "text": f"On {when} another program changed the files of Parlor's database, so what was changed around then may be missing "
                                      f"(copies are in {note['folder']}; see {SEE})."}


def seen(path: Path):
    path.with_name(NOTICE).unlink(missing_ok=True)
