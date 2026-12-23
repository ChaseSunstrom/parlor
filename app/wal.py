"""The database's side files (-wal and -shm) stay where they are while Parlor runs.

What went wrong before (2026-12-12 and 2026-12-23): SQLite deletes the WAL when the last program closes the database, and
knows that by a lock on the database file. Those are POSIX locks: closing ANY handle a process has on the file drops all
of its locks. Parlor did that with each new thread, so to a second process nobody had the database open. One that merely
looked at it (the container's own Python, SQLite 3.46) wrote the WAL back and deleted it when it ended. SQLite keeps one
index of the WAL per process: the old threads went on in the deleted WAL and new ones in a new file, both by that one
index, and from then on every query failed.

So hold(): a lock no close() can drop (an "open file description" lock), which refuses a second process the one lock it
needs to delete the WAL, and a connection that stays open, so Parlor always has the WAL in hand."""
import logging
import os
import struct
import sys
import threading
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None

log = logging.getLogger("parlor.wal")
OFD_SETLK = 37 if fcntl and sys.platform == "linux" else None  # F_OFD_SETLK, by its number: not every Python has the name
SHARED_FIRST, SHARED_SIZE = 0x40000000 + 2, 510  # the bytes SQLite locks: shared by whoever has it open, whole by who closes it last
_held: dict = {}  # database path -> (its file's descriptor with the lock on it, the connection that stays open)
lock = threading.RLock()  # opening a connection, and letting go of all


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
    with lock:
        for fd, keeper in _held.values():
            if OFD_SETLK is not None:
                _ofd(fd, fcntl.F_UNLCK)
            keeper.close()
            os.close(fd)
        _held.clear()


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
