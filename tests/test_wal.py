"""The database's WAL stays Parlor's while it runs. On 2026-12-23 a second process only looked
at the database (`python -c "sqlite3.connect(...)"` in the container), and SQLite deleted the WAL under Parlor: every request
failed for six hours while /api/health said healthy. Real processes, threads and files here."""
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import core
import vault
import wal

LINUX = Path("/proc/self/fd").exists() and wal.OFD_SETLK is not None

# The other process: the plain sqlite3 module looks at the database once and ends. The image's SQLite (3.46) deletes the WAL when it
# gets the closing lock; from 3.51 SQLite looks twice first ("breaking Posix advisory locks"), so there the older way is played.
LOOKER = """
import fcntl, os, sqlite3, sys
db = sys.argv[1]
c = sqlite3.connect(db)
try:
    c.execute("PRAGMA quick_check").fetchall()
except sqlite3.DatabaseError:
    pass
c.close()
if sqlite3.sqlite_version_info >= (3, 51) and os.path.exists(db + "-wal"):
    f = open(db, "r+b")
    try:
        fcntl.lockf(f, fcntl.LOCK_EX | fcntl.LOCK_NB, 510, 0x40000000 + 2)
    except OSError:
        sys.exit()
    os.unlink(db + "-wal")
    os.unlink(db + "-shm")
"""


@unittest.skipUnless(LINUX, "needs Linux's locks and /proc, as in Parlor's container")
class Place(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.data, self.keys = Path(self.dir.name) / "config", Path(self.dir.name) / "key"
        self.data.mkdir()
        self.db = self.data / "yeerr.db"
        for p in (mock.patch.object(core, "DATA", self.data), mock.patch.object(vault, "KEY_DIR", self.keys),
                  mock.patch.dict(os.environ, {"ENCRYPT": "1"})):
            p.start()
            self.addCleanup(p.stop)
        self.end()
        self.addCleanup(self.end)

    def end(self):
        """as if Parlor had ended"""
        core._local.__dict__.clear()
        core._ready.clear()
        vault.forget()

    def thread(self, work):
        """work() in a new thread, so with a new connection: what it gave, or its exception"""
        got = []

        def go():
            try:
                got.append(work())
            except BaseException as exc:
                got.append(exc)
        t = threading.Thread(target=go)
        t.start()
        t.join()
        return got[0]


class Kept(Place):
    def test_a_second_process_can_t_take_the_wal_away_even_when_every_lock_was_dropped(self):
        for encrypt in ("1", "0"):
            with self.subTest(encrypt=encrypt), mock.patch.dict(os.environ, {"ENCRYPT": encrypt}):
                self.end()
                self.db.unlink(missing_ok=True)
                core.set_setting("a", "1")
                for n in range(3):  # threads that stay, as the server's pool does
                    self.assertIsNone(self.thread(lambda n=n: core.set_setting(f"t{n}", "x")))
                open(self.db, "rb").close()  # whatever does this, in Parlor or a library: every POSIX lock on the file is gone
                subprocess.run([sys.executable, "-c", LOOKER, str(self.db)], check=True)
                self.assertTrue(Path(f"{self.db}-wal").exists(), "a second process that only looked deleted the WAL")
                self.assertEqual(core.wal_lost(), [])
                self.assertEqual(self.thread(lambda: core.setting("t2")), "x")
                core.set_setting("b", "2")
                self.end()
                self.assertEqual(core.setting("b"), "2")

    def test_the_wal_stays_when_the_last_thread_ends(self):
        self.thread(lambda: core.set_setting("a", "1"))
        self.assertTrue(Path(f"{self.db}-wal").exists())
        subprocess.run([sys.executable, "-c", LOOKER, str(self.db)], check=True)
        self.assertTrue(Path(f"{self.db}-wal").exists())
        self.assertEqual(core.setting("a"), "1")


if __name__ == "__main__":
    unittest.main()
