"""The database's WAL stays Parlor's while it runs, and a lost one is never silent. On 2026-12-23 a second process only looked
at the database (`python -c "sqlite3.connect(...)"` in the container), and SQLite deleted the WAL under Parlor: every request
failed for six hours while /api/health said healthy. Real processes, threads and files here."""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import yeerr_test_env as env  # a throwaway data folder, then the app

import core
import vault
import wal

LINUX = Path("/proc/self/fd").exists() and wal.OFD_SETLK is not None
APP = str(Path(core.__file__).parent)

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
                  mock.patch.dict(os.environ, {"ENCRYPT": "1"}), mock.patch.object(core.readable, "last", "")):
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

    def lose(self):
        for side in ("-wal", "-shm"):
            Path(f"{self.db}{side}").unlink()

    def saved(self):
        """look, with the restart caught"""
        with mock.patch.object(wal, "restart", side_effect=SystemExit) as restart:
            with self.assertRaises(SystemExit):
                core.wal_look()
        restart.assert_called_once()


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


class Lost(Place):
    CHILD = """
import os, sys, threading
sys.path.insert(0, sys.argv[1])
import core
core.set_setting("before", "1")
db = str(core.DATA / "yeerr.db")
os.unlink(db + "-wal"), os.unlink(db + "-shm")   # a cleanup script: no lock stops that
core.set_setting("after", "2")                   # an old connection goes on in the deleted file
threading.Thread(target=lambda: core.setting("before")).start()  # a new one must not start another WAL
threading.Event().wait(20)
os._exit(9)
"""

    def test_a_deleted_wal_is_put_back_before_a_restart_and_nothing_is_missing(self):
        out = subprocess.run([sys.executable, "-c", self.CHILD, APP], capture_output=True, text=True, timeout=60,
                             env={**os.environ, "DATA_DIR": str(self.data), "KEY_DIR": str(self.keys)})
        self.assertEqual(out.returncode, 3, out.stderr[-2000:])
        self.assertEqual((core.setting("before"), core.setting("after")), ("1", "2"))
        self.assertEqual(core.db().execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.assertIn("nothing was lost", core.notice()["text"])
        self.assertEqual(list(self.data.glob("recover-*")), [], "no copies left behind: all is in its place")
        core.notice_seen()
        self.assertEqual(core.notice(), {})

    BUSY = """
import os, sys, threading, time
sys.path.insert(0, sys.argv[1])
import core
core.db()
said = os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_APPEND)

def write(n):
    for i in range(10**6):
        core.set_setting(f"{n}-{i}", "v" * 300)
        os.write(said, f"{n}-{i}\\n".encode())  # Parlor said yes: it has to be there afterwards

for n in range(8):
    threading.Thread(target=write, args=(n,), daemon=True).start()
time.sleep(1)
db = str(core.DATA / "yeerr.db")
os.unlink(db + "-wal"), os.unlink(db + "-shm")
time.sleep(0.5)
core.wal_look()
os._exit(9)
"""

    def test_every_write_that_was_answered_is_there_after_it_among_busy_writers(self):
        said = Path(self.dir.name) / "said"
        out = subprocess.run([sys.executable, "-c", self.BUSY, APP, str(said)], capture_output=True, text=True, timeout=60,
                             env={**os.environ, "DATA_DIR": str(self.data), "KEY_DIR": str(self.keys)})
        self.assertEqual(out.returncode, 3, out.stderr[-2000:])
        want, have = set(said.read_text().split()), {r["key"] for r in core.rows("SELECT key FROM settings")}
        self.assertGreater(len(want), 50)
        self.assertEqual(want - have, set())

    def test_only_the_index_deleted_is_a_restart_too(self):
        core.set_setting("a", "1")
        Path(f"{self.db}-shm").unlink()
        self.saved()
        self.end()
        self.assertEqual(core.setting("a"), "1")

    def test_an_empty_wal_another_program_made_gives_way(self):
        core.set_setting("a", "1")
        self.lose()
        Path(f"{self.db}-wal").write_bytes(b"")
        self.saved()
        self.end()
        self.assertEqual(core.setting("a"), "1")

    def stops(self, why):
        with self.assertRaises(wal.Stopped), self.assertLogs("parlor.wal", "ERROR"), \
                mock.patch.object(wal, "restart", side_effect=AssertionError("restarted: " + why)):
            core.wal_look()
        self.assertIsInstance(self.thread(lambda: core.setting("a")), wal.Stopped, why)
        with self.assertRaises(wal.Stopped):
            core.set_setting("a", "never")
        self.assertNotIn(str(self.data), wal.stopped, "people read this")
        folder, = self.data.glob("recover-*")
        return folder

    def test_two_wals_held_are_both_kept_and_neither_is_trusted(self):
        """what the box had: old threads in the deleted WAL, new ones in another, both by one index"""
        core.set_setting("a", "1")
        core.db().execute("PRAGMA wal_checkpoint(FULL)")  # as SQLite does before it deletes a WAL
        self.lose()
        other = vault.connect(self.db, isolation_level=None)  # round core.db(), which would have looked first
        self.addCleanup(other.close)
        self.assertEqual(len(wal._open(self.db)["yeerr.db-wal"]), 2)
        folder = self.stops("two WALs")
        self.assertEqual(sorted(p.name for p in folder.iterdir()), ["yeerr.db", "yeerr.db-wal-1", "yeerr.db-wal-2"])
        self.assertEqual(folder.stat().st_mode & 0o777, 0o700)
        self.assertIn(folder.name, core.notice()["text"])

    def test_a_wal_another_program_wrote_in_is_kept_not_replaced(self):
        core.set_setting("a", "1")
        self.lose()
        Path(f"{self.db}-wal").write_bytes(b"theirs")
        folder = self.stops("another's WAL")
        self.assertEqual((folder / "yeerr.db-wal-on-disk").read_bytes(), b"theirs")
        self.assertEqual(Path(f"{self.db}-wal").read_bytes(), b"theirs")

    def test_a_copy_that_isn_t_whole_is_never_put_back(self):
        core.set_setting("a", "1")
        self.lose()
        for what in ("_whole", "_hold_writing"):  # the copy is damaged; the database is too damaged to hold writing back
            with self.subTest(what), mock.patch.object(wal, what, return_value=False):
                folder = self.stops("damaged")
                self.assertEqual(sorted(p.name for p in folder.iterdir()), ["yeerr.db", "yeerr.db-wal"])
                self.assertFalse(Path(f"{self.db}-wal").exists())
                shutil.rmtree(folder)
                wal._held[self.db][1].execute("ROLLBACK") if wal._held[self.db][1].in_transaction else None
                wal.stopped = ""

    def test_a_full_disk_is_tried_again_and_writing_goes_on_meanwhile(self):
        core.set_setting("a", "1")
        self.lose()
        with mock.patch.object(wal, "_copy", side_effect=OSError("No space left on device")), self.assertRaises(OSError):
            core.wal_look()
        core.set_setting("b", "2")
        self.assertIsInstance(self.thread(lambda: core.setting("a")), wal.Stopped, "no new connection meanwhile")
        self.assertEqual(wal.stopped, "")
        with mock.patch.object(wal, "_tried", -1e9):
            self.saved()
        self.end()
        self.assertEqual(core.setting("b"), "2")


class Said(Place):
    def test_health_fails_when_a_query_fails_and_recovers(self):
        c = env.client()
        self.assertEqual(c.get("/api/health").json(), {"ok": True})
        with mock.patch.object(core, "one", side_effect=MemoryError()), self.assertLogs("parlor.core", "ERROR") as said:
            for _ in range(3):
                self.assertEqual(c.get("/api/health").status_code, 503)
        self.assertEqual(len(said.output), 1, "said once, not every 30 seconds")
        self.assertEqual(c.get("/api/health").status_code, 200)

    def test_health_reads_the_file_not_a_connection_s_memory(self):
        core.set_setting("a", "1")
        core.db().execute("PRAGMA wal_checkpoint(TRUNCATE)")
        self.assertTrue(core.readable())
        with open(self.db, "r+b") as f:
            f.write(b"x" * self.db.stat().st_size)
        self.assertEqual(core.setting("a"), "1", "this connection still remembers")
        self.assertEqual(env.client().get("/api/health").status_code, 503)

    def test_health_answers_while_parlor_waits_for_its_passphrase(self):
        with mock.patch.object(vault, "locked", return_value=True):
            self.assertEqual(env.client().get("/api/health").status_code, 200)

    def test_a_stopped_parlor_says_so_in_one_sentence_everywhere(self):
        core.db()
        with mock.patch.object(wal, "stopped", wal.STOPPED):
            c = env.client()
            for path in ("/api/me", "/api/auth/state", "/music/api/playlists", "/api/health"):
                r = c.get(path)
                self.assertEqual((r.status_code, r.json()["detail"]), (503, wal.STOPPED), path)

    def test_the_notice_is_for_admins_and_goes_when_read(self):
        core.db()
        import auth
        c, m = env.client(), env.client()
        for who, name, is_admin in ((c, "keeper", True), (m, "guest", False)):
            auth.create_user(name, "correct horse", is_admin)
            self.assertEqual(who.post("/api/auth/login", json={"name": name, "password": "correct horse"}, headers=env.H).status_code, 200)
        self.assertNotIn("notice", c.get("/api/me").json())
        vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "saved": True, "folder": ""}).encode())
        self.assertIn("restarted itself", c.get("/api/me").json()["notice"])
        self.assertNotIn("notice", m.get("/api/me").json())
        self.assertEqual(m.delete("/api/settings/notice", headers=env.H).status_code, 403)
        self.assertEqual(c.delete("/api/settings/notice", headers=env.H).status_code, 200)
        self.assertNotIn("notice", c.get("/api/me").json())

    def test_the_look_is_every_few_seconds_and_outlives_a_failure(self):
        self.assertLessEqual(wal.LOOK, 10)
        looks = []

        def look():
            looks.append(1)
            if len(looks) == 1:
                raise sqlite3.OperationalError("database is locked")
        with mock.patch.object(core, "wal_look", look), mock.patch.object(core.time, "sleep", side_effect=[None, SystemExit]), \
                mock.patch.object(core.threading, "Thread") as thread, self.assertLogs("parlor.core", "ERROR"):
            core.start_watch()
            with self.assertRaises(SystemExit):
                thread.call_args.kwargs["target"]()
        self.assertEqual(len(looks), 2)


if __name__ == "__main__":
    unittest.main()
