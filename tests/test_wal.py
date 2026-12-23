"""The database's files stay Parlor's while it runs, and a lost one is never silent. On 2026-12-23 a second process only looked
at the database (`python -c "sqlite3.connect(...)"` in the container), and SQLite deleted the WAL under Parlor: every request
failed for six hours while /api/health said healthy. Real processes, threads, files and limits here."""
import datetime
import json
import os
import resource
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

env.no_workers()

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
    WORKERS = {"db-watch", "db-backup", "library-index", "bulk-requests", "music-requests", "tv-films", "yt-retention", "yt-download-0", "downloader", "playlist-sync",
               "music-library", "book-requests", "game-requests", "stack-recheck"}

    def setUp(self):
        # in here a restart is only played: the process goes on. A worker another test file left running would go on in this test's
        # folder too, with connections from before the "restart". What Parlor does with all its threads on: the tests with child()
        self.assertEqual(self.WORKERS & {t.name for t in threading.enumerate()}, set(), "another test left Parlor's workers running")
        self.assertEqual(env.servers(), [], "another test left a server running: its open streams ask for their session again and again")
        # and whoever else is still there gets no connection to this test's database, whatever its name
        before, real = set(threading.enumerate()) - {threading.current_thread()}, core._connect

        def connect(path, timeout):
            if threading.current_thread() in before:
                raise wal.Stopped(f"{threading.current_thread().name} is another test's, and asked for this one's database")
            return real(path, timeout)
        p = mock.patch.object(core, "_connect", connect)
        p.start()
        self.addCleanup(p.stop)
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

    def lose(self, *sides):
        for side in sides or ("-wal", "-shm"):
            Path(f"{self.db}{side}").unlink()

    @staticmethod
    def restarts():
        """a restart as good as it can be played: nothing in this process gets at the database after it, until end()"""
        wal.stopped = "restarted"
        raise SystemExit

    def look(self):
        """what a look comes to: "" (nothing to do), "restart", or the exception"""
        with mock.patch.object(wal, "restart", self.restarts):
            try:
                core.wal_look()
                return ""
            except SystemExit:
                return "restart"
            except Exception as exc:
                return exc

    def saved(self, **have):
        """look: it restarts, and afterwards everything is there"""
        self.assertEqual(self.look(), "restart")
        self.end()
        for k, v in have.items():
            self.assertEqual(core.setting(k), v)
        self.assertEqual(core.db().execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.assertEqual(list(self.data.glob("recover-*")), [], "no copies left behind: all is in its place")

    def stops(self, what):
        """look: Parlor stops using the database, and keeps what it had"""
        self.assertIsInstance(self.look(), wal.Stopped)
        self.assertEqual(wal.stopped, wal.STOPPED[what])
        self.assertIsInstance(self.thread(lambda: core.setting("a")), wal.Stopped)
        with self.assertRaises(wal.Stopped):
            core.set_setting("a", "never")
        folder, = self.data.glob("recover-*")
        self.assertEqual(folder.stat().st_mode & 0o777, 0o700)
        self.assertIn(folder.name, core.notice()["text"])
        return folder

    def child(self, code, *args):
        """a real Parlor of its own, to be killed or to restart"""
        head = "import os, sys, threading, time\nsys.path.insert(0, sys.argv[1])\nimport core, vault, wal\ndb = str(core.DATA / 'yeerr.db')\n"
        return subprocess.run([sys.executable, "-c", head + code, APP, *args], capture_output=True, text=True, timeout=60,
                              env={**os.environ, "DATA_DIR": str(self.data), "KEY_DIR": str(self.keys)})


# a Parlor as it runs: the watch, threads that keep a connection, threads that come and go
ALIVE = """
wal.LOOK, wal.AGAIN = 0.05, 0.2
core.db()

def writes(n):
    for i in range(10**9):
        try:
            core.set_setting(f"busy{n}", str(i))
        except Exception:
            pass
        time.sleep(0.002)

def comes_and_goes():
    while True:
        t = threading.Thread(target=core.readable)
        t.start()
        t.join()

core.start_watch()
for n in range(4):
    threading.Thread(target=writes, args=(n,), daemon=True).start()
threading.Thread(target=comes_and_goes, daemon=True).start()
time.sleep(0.3)
"""


class Kept(Place):
    def test_a_second_process_can_t_take_the_wal_away_even_when_every_lock_was_dropped(self):
        for encrypt in ("1", "0"):
            with self.subTest(encrypt=encrypt), mock.patch.dict(os.environ, {"ENCRYPT": encrypt}):
                self.end()
                shutil.rmtree(self.data)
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

    def test_a_lock_somebody_was_in_the_way_of_is_taken_later(self):
        real, tries = wal._ofd, []

        def busy_once(fd, kind):
            tries.append(kind)
            if len(tries) == 1:
                raise BlockingIOError("busy")
            real(fd, kind)
        with mock.patch.object(wal, "_ofd", busy_once):
            core.set_setting("a", "1")
            self.assertEqual(self.look(), "")
        open(self.db, "rb").close()
        subprocess.run([sys.executable, "-c", LOOKER, str(self.db)], check=True)
        self.assertTrue(Path(f"{self.db}-wal").exists(), "the lock was never taken")

    def test_a_system_without_such_locks_runs_without_them(self):
        """Windows: no fcntl, no os.O_CLOEXEC, and it deletes no open file"""
        gone = {"O_CLOEXEC": os.O_CLOEXEC}
        del os.O_CLOEXEC
        try:
            with mock.patch.object(wal, "OFD_SETLK", None), mock.patch.object(wal, "fcntl", None):
                core.set_setting("a", "1")
                self.assertEqual((core.setting("a"), self.look()), ("1", ""))
                self.end()
        finally:
            os.O_CLOEXEC = gone["O_CLOEXEC"]

    def test_a_database_that_won_t_go_to_wal_mode_can_still_be_written(self):
        """some network folders: then every commit needs the very lock hold() keeps from others"""
        class Rollback(sqlite3.Connection):
            def execute(self, sql, *a):
                return super().execute("PRAGMA journal_mode=DELETE" if sql == "PRAGMA journal_mode=WAL" else sql, *a)
        real = vault.connect
        with mock.patch.dict(os.environ, {"ENCRYPT": "0"}), \
                mock.patch.object(vault, "connect", lambda path, **kw: real(path, **{**kw, "timeout": 0.2}, factory=Rollback)):
            core.set_setting("a", "1")
            self.assertEqual(core.setting("a"), "1")
            self.assertEqual(self.look(), "")
            self.end()


class Saved(Place):
    """a file went that no lock protects: it is put back, and Parlor restarts"""

    def test_nothing_is_missing_after_the_restart(self):
        out = self.child("""
core.set_setting("before", "1")
os.unlink(db + "-wal"), os.unlink(db + "-shm")   # a cleanup script
core.set_setting("after", "2")                   # an old connection goes on in the deleted file
threading.Thread(target=lambda: core.setting("before")).start()  # a new one must not start another WAL
threading.Event().wait(20)
os._exit(9)
""")
        self.assertEqual(out.returncode, 3, out.stderr[-2000:])
        self.assertEqual((core.setting("before"), core.setting("after")), ("1", "2"))
        self.assertIn("nothing was lost", core.notice()["text"])
        self.assertEqual(list(self.data.glob("recover-*")), [])
        core.notice_seen()
        self.assertEqual(core.notice(), {})

    def test_every_write_that_was_answered_is_there_after_it_among_busy_writers(self):
        said = Path(self.dir.name) / "said"
        out = self.child("""
core.db()
said = os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_APPEND)

def write(n):
    for i in range(10**6):
        core.set_setting(f"{n}-{i}", "v" * 300)
        os.write(said, f"{n}-{i}\\n".encode())  # Parlor said yes: it has to be there afterwards

for n in range(8):
    threading.Thread(target=write, args=(n,), daemon=True).start()
time.sleep(1)
os.unlink(db + "-wal"), os.unlink(db + "-shm")
time.sleep(0.5)
core.wal_look()
os._exit(9)
""", str(said))
        self.assertEqual(out.returncode, 3, out.stderr[-2000:])
        want, have = set(said.read_text().split()), {r["key"] for r in core.rows("SELECT key FROM settings")}
        self.assertGreater(len(want), 50)
        self.assertEqual(want - have, set())

    def test_whichever_files_went_all_of_it_is_there(self):
        """the database too: only its WAL was put back once, and SQLite deletes a WAL without a database: everything was gone"""
        for sides in (("", "-wal", "-shm"), ("",), ("-wal",), ("-shm",), ("", "-wal")):
            for written in ("in the WAL", "in the database"):
                with self.subTest(gone=sides, written=written):
                    self.end()
                    shutil.rmtree(self.data)
                    core.set_setting("a", "1")
                    if written == "in the database":
                        core.db().execute("PRAGMA wal_checkpoint(TRUNCATE)")
                    self.lose(*sides)
                    self.saved(a="1")

    def test_a_moved_wal_is_as_lost_as_a_deleted_one(self):
        core.set_setting("a", "1")
        os.rename(f"{self.db}-wal", f"{self.db}-wal.old")
        self.saved(a="1")

    def test_a_folder_or_a_database_behind_a_link_is_looked_after_too(self):
        for link in ("folder", "database"):
            with self.subTest(link):
                self.end()
                real = Path(self.dir.name) / f"real-{link}"
                real.mkdir()
                shutil.rmtree(self.data) if self.data.is_dir() and not self.data.is_symlink() else self.data.unlink()
                if link == "folder":
                    self.data.symlink_to(real)
                else:
                    self.data.mkdir()
                    (real / "it.db").touch()
                    self.db.symlink_to(real / "it.db")
                core.set_setting("a", "1")
                self.assertEqual(self.look(), "", "all is in its place")
                for f in real.glob("*-*"):
                    f.unlink()
                self.saved(a="1")

    def test_empty_files_sqlite_makes_in_that_moment_give_way(self):
        core.set_setting("a", "1")
        self.lose("", "-wal", "-shm")
        for side in ("", "-wal"):
            Path(f"{self.db}{side}").touch()
        self.saved(a="1")

    def test_a_folder_without_hard_links_and_a_file_that_comes_in_between(self):
        core.set_setting("a", "1")
        self.lose("", "-wal", "-shm")

        def link(new, to):  # somebody's file is there first: never written over
            Path(to).write_bytes(b"theirs")
            raise PermissionError(1, "Operation not permitted")
        with mock.patch.object(wal.os, "link", link):
            self.assertIsInstance(self.look(), PermissionError)
        self.assertEqual(self.db.read_bytes(), b"theirs")
        self.db.unlink()
        with mock.patch.object(wal.os, "link", side_effect=PermissionError(1, "Operation not permitted")), mock.patch.object(wal, "_tried", -1e9):
            self.saved(a="1")

    def test_files_that_go_between_the_look_and_the_connection(self):
        """health opens its own connection: it neither fails on that moment nor leaves a second WAL behind"""
        real = vault.connect
        for sides in (("-wal", "-shm"), ("", "-wal", "-shm")):
            for work in (core.readable, lambda: self.thread(lambda: core.setting("a"))):
                with self.subTest(gone=sides):
                    self.end()
                    shutil.rmtree(self.data)
                    core.set_setting("a", "1")
                    once = [self.lose]

                    def connect(*a, **kw):
                        while once:
                            once.pop()(*sides)
                        return real(*a, **kw)
                    with mock.patch.object(vault, "connect", connect), mock.patch.object(wal, "restart", self.restarts):
                        try:
                            self.assertIsInstance(work(), SystemExit)
                        except SystemExit:
                            pass
                    self.assertEqual(wal.stopped, "restarted")
                    self.end()
                    self.assertEqual(core.setting("a"), "1")


class Calm(Place):
    """what is no loss is no reason to restart, or to stop for good"""

    def test_the_same_file_in_its_place_again_is_nothing(self):
        """/proc calls it "(deleted)" all the same; some folders (FUSE, network) look like that by themselves"""
        core.set_setting("a", "1")
        w = f"{self.db}-wal"
        os.link(w, f"{self.db}-x")
        os.unlink(w)
        os.rename(f"{self.db}-x", w)
        self.assertEqual((core.wal_lost(), self.look()), ([], ""))

    def test_a_file_that_is_only_away_for_a_moment_is_nothing(self):
        core.set_setting("a", "1")
        w = f"{self.db}-wal"
        os.rename(w, f"{self.db}-x")
        with mock.patch.object(wal.time, "sleep", side_effect=lambda s: os.rename(f"{self.db}-x", w)):
            self.assertEqual(self.look(), "")

    def test_a_folder_that_doesn_t_answer_is_nothing(self):
        core.set_setting("a", "1")
        with mock.patch.object(wal.os, "stat", side_effect=OSError(5, "Input/output error")):
            self.assertEqual((core.wal_lost(), self.look()), ([], ""))

    def passes(self, trouble):
        """a real limit while the copy is checked: tried again, never "damaged"; then it is saved"""
        core.set_setting("a", "1")
        self.lose()
        real = vault.connect_copy

        def limited(path):
            undo = trouble()
            try:
                return real(path)
            finally:
                undo()
        with mock.patch.object(vault, "connect_copy", limited):
            got = self.look()
        self.assertIsInstance(got, Exception)
        self.assertNotIsInstance(got, wal.Stopped)
        self.assertEqual(wal.stopped, "")
        self.assertEqual((list(self.data.glob("recover-*")), core.notice()), ([], {}))
        core.set_setting("b", "2")  # writing goes on meanwhile
        self.assertIsInstance(self.thread(lambda: core.setting("a")), wal.Stopped, "no new connection meanwhile")
        with mock.patch.object(wal, "_tried", -1e9):
            self.saved(a="1", b="2")

    def test_no_free_descriptors_is_not_damage(self):
        for left in (0, 1):
            with self.subTest(left=left):
                self.end()
                shutil.rmtree(self.data)

                def trouble():
                    was, taken = resource.getrlimit(resource.RLIMIT_NOFILE), []
                    resource.setrlimit(resource.RLIMIT_NOFILE, (len(os.listdir("/proc/self/fd")) + 40, was[1]))
                    try:
                        while True:
                            taken.append(os.open("/dev/null", os.O_RDONLY))
                    except OSError:
                        pass
                    for _ in range(left):
                        os.close(taken.pop())

                    def undo():
                        for fd in taken:
                            os.close(fd)
                        resource.setrlimit(resource.RLIMIT_NOFILE, was)
                    return undo
                self.passes(trouble)

    def test_a_running_parlor_without_descriptors_waits_for_them(self):
        """no file can be opened for a while, by any thread: no stop, nothing left behind by each try, and what was said before stays said"""
        core.set_setting("a", "1")
        vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "what": "mixed", "folders": ["recover-old"], "times": [1, 2]}).encode())
        self.end()
        out = self.child(ALIVE + """
import resource
from pathlib import Path
resource.setrlimit(resource.RLIMIT_NOFILE, (len(os.listdir("/proc/self/fd")) + 60, resource.getrlimit(resource.RLIMIT_NOFILE)[1]))
taken, tries, tell = [], [], wal._tell

def take():
    try:
        while True:
            taken.append(os.open("/dev/null", os.O_RDONLY))
    except OSError:
        pass

def telling(path, write, note):  # the first try gets as far as its notice and its folder, and then there is no descriptor
    done = tell(path, write, note)
    tries.append(1)
    take()
    return done
wal._tell = telling
os.unlink(db + "-wal"), os.unlink(db + "-shm")
time.sleep(2)
fd = taken.pop()
os.close(fd)
print(repr(wal.stopped), len(list(Path(db).parent.glob("recover-*"))), len(tries) > 1, flush=True)
wal._tell = tell
for fd in taken:
    os.close(fd)
time.sleep(20)
os._exit(9)
""")
        self.assertEqual(out.returncode, 3, (out.stdout, out.stderr[-1500:]))
        self.assertIn(out.stdout.split()[:2], (["''", "0"], ["''", "1"]), out.stdout)
        self.assertEqual(core.setting("a"), "1")
        self.assertEqual(list(self.data.glob("recover-*")), [])
        self.assertEqual(wal._note(self.db, vault.read)["folders"], ["recover-old"])

    def test_a_notice_that_can_t_be_read_right_now_isn_t_forgotten(self):
        """or the count of restarts would begin again, and the loop with it"""
        core.set_setting("a", "1")
        vault.write(self.data / wal.NOTICE, json.dumps({"times": [wal.time.time()] * wal.OFTEN}).encode())
        self.lose()
        with mock.patch.object(vault, "read", side_effect=OSError(24, "Too many open files")):
            self.assertIsInstance(self.look(), OSError)
            self.assertEqual(core.notice(), {})  # part of an admin's /api/me, which goes on without it
        with mock.patch.object(wal, "_tried", -1e9):
            self.stops("often")

    def test_a_notice_that_can_never_be_read_doesn_t_decide_whether_the_data_is_saved(self):
        core.set_setting("a", "1")
        (self.data / wal.NOTICE).mkdir()  # a folder in its place
        self.lose()
        self.saved(a="1")
        vault.write(self.data / wal.NOTICE, b"{}")
        core.db()
        self.lose()
        with mock.patch.object(vault, "read", side_effect=OSError(24, "Too many open files")):  # it might pass, but not for ever
            for _ in range(2):
                self.assertIsInstance(self.look(), OSError)
                wal._tried = -1e9
            self.saved(a="1")

    def test_a_try_that_can_t_write_its_notice_leaves_the_older_one(self):
        core.set_setting("a", "1")
        vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "what": "mixed", "folders": ["recover-old"], "times": []}).encode())
        self.lose()
        full = OSError(24, "Too many open files")
        with mock.patch.object(vault, "read", side_effect=full), mock.patch.object(vault, "write", side_effect=full), mock.patch.object(wal, "_copy", side_effect=full):
            for _ in range(4):
                self.assertIsInstance(self.look(), OSError)
                wal._tried = -1e9
        self.assertIn("recover-old", core.notice()["text"])

    def test_a_kept_folder_of_the_same_name_is_never_touched(self):
        """the clock can say the same second twice: the hour that comes again in autumn, a small computer without a clock battery"""
        core.set_setting("a", "1")
        name = "recover-20261025-023000"
        (self.data / name).mkdir()
        (self.data / name / "yeerr.db").write_bytes(b"the only copy")
        with mock.patch.object(wal.time, "strftime", return_value=name):
            self.lose()
            with mock.patch.object(wal, "_copy", side_effect=OSError(28, "No space left on device")):
                self.assertIsInstance(self.look(), OSError)
            self.assertEqual([p.name for p in self.data.glob("recover-*")], [name])
            self.assertEqual((self.data / name / "yeerr.db").read_bytes(), b"the only copy", "a try that failed took it")
            wal._tried = -1e9
            self.assertEqual(self.look(), "restart")
        self.assertEqual((self.data / name / "yeerr.db").read_bytes(), b"the only copy", "a save that worked took it")
        self.assertEqual([p.name for p in self.data.glob("recover-*")], [name])

    def test_a_disk_that_takes_no_more_is_not_damage(self):
        def trouble():  # no file may grow: SQLite can't make the copy's index, as on a full disk
            was = resource.getrlimit(resource.RLIMIT_FSIZE)
            resource.setrlimit(resource.RLIMIT_FSIZE, (4096, was[1]))
            return lambda: resource.setrlimit(resource.RLIMIT_FSIZE, was)
        self.passes(trouble)

    def test_a_full_disk_while_copying_is_tried_again(self):
        core.set_setting("a", "1")
        self.lose()
        with mock.patch.object(wal, "_copy", side_effect=OSError(28, "No space left on device")):
            self.assertIsInstance(self.look(), OSError)
        with mock.patch.object(wal, "_tried", -1e9):
            self.saved(a="1")

    def test_a_put_back_that_fails_half_way_leaves_all_as_it_was(self):
        core.set_setting("a", "1")
        self.lose("", "-wal", "-shm")
        real = wal._put
        with mock.patch.object(wal, "_put", side_effect=lambda c, to: real(c, to) if to.name == "yeerr.db" else (_ for _ in ()).throw(OSError(28, "full"))):
            self.assertIsInstance(self.look(), OSError)
        core.set_setting("b", "2")
        with mock.patch.object(wal, "_tried", -1e9):
            self.saved(a="1", b="2")

    def test_memory_that_runs_out_is_tried_again_and_the_third_time_it_is_damage(self):
        core.set_setting("a", "1")
        self.lose()
        with mock.patch.object(vault, "connect_copy", side_effect=MemoryError()):
            for _ in range(2):
                with mock.patch.object(wal, "_tried", -1e9):
                    self.assertIsInstance(self.look(), MemoryError)
            wal._tried = -1e9
            self.stops("mixed")


class Unsure(Place):
    """another database or another WAL is in play, or a page is damaged: nothing is guessed, everything is kept"""

    def rows_of(self, pair):
        """what the kept copies hold"""
        with tempfile.TemporaryDirectory() as d:
            for side in ("", "-wal"):
                if (pair / f"yeerr.db{side}").exists():
                    shutil.copyfile(pair / f"yeerr.db{side}", f"{d}/yeerr.db{side}")
            c = vault.connect_copy(Path(d) / "yeerr.db")
            try:
                return {k: v for k, v in c.execute("SELECT key, value FROM settings")}
            finally:
                c.close()

    def test_a_backup_put_in_place_while_parlor_runs(self):
        """Parlor's WAL never goes beside it (it couldn't be opened then), and what Parlor had is kept"""
        for removed in (("-wal", "-shm"), ()):
            with self.subTest(removed=removed):
                self.end()
                shutil.rmtree(self.data)
                core.set_setting("a", "old")
                backup = core.backup_db(datetime.date(2026, 3, 1))
                core.set_setting("a", "new")
                shutil.copyfile(backup, self.data / "yeerr.db.new")
                os.replace(self.data / "yeerr.db.new", self.db)
                self.lose(*removed) if removed else None
                folder = self.stops("replaced")
                self.assertEqual(self.rows_of(folder)["a"], "new")
                self.assertFalse(Path(f"{self.db}-wal").exists())
                self.end()
                self.assertEqual(core.setting("a"), "old", "after a restart Parlor runs on the backup")

    def test_two_wals_held_are_both_kept_and_neither_is_trusted(self):
        """what the box had: old threads in the deleted WAL, new ones in another, both by one index"""
        core.set_setting("a", "1")
        core.db().execute("PRAGMA wal_checkpoint(FULL)")  # as SQLite does before it deletes a WAL
        self.lose()
        other = vault.connect(self.db, isolation_level=None)  # round core.db(), which would have looked first
        self.addCleanup(other.close)
        other.execute("INSERT INTO settings(key, value) VALUES ('b', '2')")
        folder = self.stops("mixed")
        self.assertEqual(sorted(p.name for p in folder.iterdir()), ["yeerr.db", "yeerr.db-wal-1", "yeerr.db-wal-2"])

    def test_a_wal_another_program_wrote_in_is_kept_not_replaced(self):
        core.set_setting("a", "1")
        self.lose()
        Path(f"{self.db}-wal").write_bytes(b"theirs")
        folder = self.stops("mixed")
        self.assertEqual((folder / "yeerr.db-wal-on-disk").read_bytes(), b"theirs")
        self.assertEqual(Path(f"{self.db}-wal").read_bytes(), b"theirs")
        self.assertEqual(self.rows_of(folder)["a"], "1")

    def test_a_damaged_page_stops_it_and_isn_t_tried_for_ever(self):
        for where in (100, 4096 * 5 + 100):  # the first page, and one in the middle: SQLCipher says "SQL logic error" of that one
            with self.subTest(where=where):
                self.end()
                shutil.rmtree(self.data)
                for i in range(200):
                    core.set_setting(f"k{i}", "v" * 300)
                core.db().execute("PRAGMA wal_checkpoint(TRUNCATE)")
                fd = os.open(self.db, os.O_WRONLY)
                os.pwrite(fd, b"x" * 500, where)
                os.close(fd)
                self.lose()
                folder = self.stops("mixed")
                self.assertEqual(sorted(p.name for p in folder.iterdir()), ["yeerr.db", "yeerr.db-wal"])
                self.assertFalse(Path(f"{self.db}-wal").exists())


class Told(Place):
    def test_killed_at_any_step_what_it_had_is_in_place_or_the_admin_is_told_where(self):
        steps = {"folder": "Path.mkdir", "copy 1": "wal._copy", "copy 2": "wal._copy", "checked": "wal._whole", "back": "wal._put", "in place": "wal._sync"}
        for gone in (("-wal", "-shm"), ("", "-wal", "-shm")):
            for step, name in steps.items():
                with self.subTest(step, gone=gone):
                    self.end()
                    shutil.rmtree(self.data)
                    self.data.mkdir()
                    at = 2 if step in ("folder", "copy 2", "in place") else 1  # (the notice makes sure of its folder first)
                    out = self.child(f"""
from pathlib import Path
core.set_setting("a", "1")
owner, _, name = {name!r}.rpartition(".")
owner = Path if owner == "Path" else wal
real, calls = getattr(owner, name), []

def then_killed(*a, **kw):
    got = real(*a, **kw)
    calls.append(1)
    if len(calls) == {at}:
        os._exit(9)
    return got
for side in {gone!r}:
    os.unlink(db + side)
setattr(owner, name, then_killed)
core.wal_look()
""")
                    self.assertEqual(out.returncode, 9, out.stderr[-1500:])
                    if not self.db.exists():  # no empty database in its place, which would hide it all
                        self.assertIsInstance(self.thread(core.db), wal.Stopped)
                        self.assertFalse(self.db.exists())
                    if wal.stopped or core.setting("a") != "1":
                        folder, = self.data.glob("recover-*")
                        self.assertIn(folder.name, core.notice().get("text", ""), "lost in silence")
                        if step not in ("folder", "copy 1"):
                            self.assertEqual(Unsure.rows_of(self, folder)["a"], "1")
                    self.assertEqual(list(self.data.glob("recover-*/check")), [])

    def test_a_gone_database_with_copies_kept_is_no_first_start(self):
        """an empty one would offer the admin's account to whoever comes first"""
        vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "what": "mixed", "folders": ["recover-old"], "times": []}).encode())
        env.yeerr.start()  # it doesn't raise: the server would only start again and again
        c = env.client()
        for path in ("/api/auth/state", "/api/health"):
            self.assertEqual((c.get(path).status_code, c.get(path).json()["detail"]), (503, wal.STOPPED["missing"]))
        self.assertFalse(self.db.exists())
        self.end()
        with mock.patch.object(vault, "read", side_effect=PermissionError(13, "Permission denied")):  # it is there: enough to be careful
            env.yeerr.start()
        self.assertEqual((wal.stopped, self.db.exists()), (wal.STOPPED["missing"], False))
        self.end()
        (self.data / wal.NOTICE).unlink()  # on purpose, as the docs say
        core.db()
        self.assertTrue(self.db.exists())

    def test_no_database_is_a_first_start_only_when_nothing_says_there_was_one(self):
        """else an empty one would hide what is kept, and offer the first visitor the admin's account"""
        def notice(raw):
            return lambda: (self.data / wal.NOTICE).write_bytes(raw)

        def other_key():
            vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "what": "mixed", "folders": ["recover-old"], "times": []}).encode())
            (self.keys / "db.key").write_text("ab" * 32)

        def file(name, raw=b"x"):
            def make():
                (self.data / name).parent.mkdir(exist_ok=True)
                (self.data / name).write_bytes(raw)
            return make
        said = {
            "a damaged notice": notice(vault.SEALED + b"!!"), "half a notice": notice(b'{"what": "mix'), "a notice of another key": other_key,
            "JSON that is no object": notice(b"[]"), "folders that are no list": notice(b'{"folders": 3}'), "a folder in the notice's place": lambda: (self.data / wal.NOTICE).mkdir(),
            "a notice that names copies": notice(b'{"at": 1, "what": "mixed", "folders": ["recover-old"], "times": []}'),
            "a notice with a count only": notice(b'{"times": [1]}'), "only a notice that was put aside": file("db-notice.json.unread-2"),
            "copies, and no notice": file("recover-20260301-053300/yeerr.db"), "only the WALs of two": file("recover-20260301-053300/yeerr.db-wal-1"),
            "a night's copy": file("backups/yeerr-2026-03-01.db"), "a WAL with something in it": file("yeerr.db-wal"), "the plain copy of the conversion": file("yeerr.db.plain-backup"),
        }
        first = {
            "nothing": lambda: None, "an empty folder": lambda: (self.data / "recover-20260301-053300").mkdir(), "an empty WAL": file("yeerr.db-wal", b""),
            "an empty backups folder": lambda: (self.data / "backups").mkdir(), "a key made before": lambda: vault.key(),
        }
        for empty in (False, True):  # a second process that only looks makes an empty yeerr.db
            for what, make in {**said, **first}.items():
                with self.subTest(what, empty=empty):
                    self.end()
                    shutil.rmtree(self.data)
                    self.data.mkdir()
                    make()
                    self.end()
                    before = {p: p.read_bytes() for p in self.data.rglob("*") if p.is_file()}
                    if empty:
                        self.db.touch()
                    env.yeerr.start()
                    if what in first:
                        self.assertEqual((wal.stopped, core.setting("a", "none")), ("", "none"))
                    else:
                        self.assertEqual(wal.stopped, wal.STOPPED["missing"])
                        self.assertEqual({p: p.read_bytes() for p in before}, before, "what says so is still there")
                        self.assertEqual(self.db.exists() and self.db.stat().st_size, 0 if empty else False)
                    (self.keys / "db.key").unlink(missing_ok=True)

    def test_copies_of_a_database_behind_a_link_of_another_name_are_seen(self):
        """they are named after the link, and lie beside the real file"""
        real = Path(self.dir.name) / "elsewhere"
        real.mkdir()
        (real / "it.db").touch()
        self.db.symlink_to(real / "it.db")
        core.set_setting("a", "1")
        for side in ("", "-wal", "-shm"):
            Path(f"{real / 'it.db'}{side}").unlink()
        with mock.patch.object(wal, "_whole", return_value=False):
            self.assertIsInstance(self.look(), wal.Stopped)
        self.end()
        (self.data / wal.NOTICE).unlink()  # the copies alone say it
        kept, = real.glob("recover-*")
        for at in (kept, self.data / kept.name):  # beside the real file, and in the data folder
            if at != kept:
                shutil.move(kept, at)
            with self.subTest(at.parent.name):
                env.yeerr.start()
                self.assertEqual((wal.stopped, (real / "it.db").exists()), (wal.STOPPED["missing"], False))
            self.end()

    def test_a_start_without_database_and_key_makes_neither(self):
        """the key folder isn't there (not mounted, say) and nor is the database: a new key would only be in the way of the old one"""
        core.set_setting("a", "1")
        vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "what": "mixed", "folders": ["recover-old"], "times": []}).encode())
        (self.data / "recover-20260301-053300").mkdir()
        os.replace(self.db, self.data / "recover-20260301-053300" / "yeerr.db")
        self.end()
        shutil.rmtree(self.keys)
        env.yeerr.start()
        self.assertEqual((wal.stopped, self.db.exists(), (self.keys / "db.key").exists()), (wal.STOPPED["missing"], False, False))

    def test_an_old_folder_or_notice_is_no_reason_to_stop_while_the_database_is_there(self):
        core.set_setting("a", "1")
        (self.data / "recover-20260301-053300").mkdir()
        (self.data / "recover-20260301-053300" / "yeerr.db").write_bytes(b"x")
        for raw in (b"[]", vault.SEALED + b"!!"):
            self.end()
            (self.data / wal.NOTICE).write_bytes(raw)
            env.yeerr.start()
            self.assertEqual((wal.stopped, core.setting("a"), core.notice()), ("", "1", {}))

    def test_an_unreadable_notice_is_put_aside_and_what_is_kept_is_said_again(self):
        core.set_setting("a", "1")
        old = self.data / "recover-20260301-053300"
        old.mkdir()
        (old / "yeerr.db").write_bytes(b"x")
        for n, raw in enumerate((b"[]", vault.SEALED + b"!!")):
            core.db()
            (self.data / wal.NOTICE).write_bytes(raw)
            self.lose()
            self.assertEqual(self.look(), "restart")
            self.end()
            self.assertIn(old.name, core.notice()["text"])
            self.assertEqual([(self.data / f"{wal.NOTICE}.unread{s}").read_bytes() for s in ("", "-2")[:n + 1]], [b"[]", vault.SEALED + b"!!"][:n + 1])
        (self.data / wal.NOTICE).write_bytes(b"{}{}")
        core.notice_seen()  # pressing OK doesn't write over it either
        self.assertEqual((self.data / f"{wal.NOTICE}.unread-3").read_bytes(), b"{}{}")

    def test_a_notice_that_can_t_be_put_aside_stops_nothing_and_stays(self):
        core.set_setting("a", "1")
        (self.data / wal.NOTICE).write_bytes(b"[]")
        self.lose()
        real = os.rename
        with mock.patch.object(wal.os, "rename", side_effect=lambda a, b: (_ for _ in ()).throw(OSError(30, "Read-only file system")) if wal.NOTICE in str(a) else real(a, b)):
            self.assertEqual(self.look(), "restart")
        self.assertEqual((self.data / wal.NOTICE).read_bytes(), b"[]")
        self.end()
        self.assertEqual(core.setting("a"), "1")

    def test_a_running_parlor_restarts_three_times_and_then_stops(self):
        """all its threads on, and a real end of the process each time"""
        for n in range(wal.OFTEN + 1):
            out = self.child(ALIVE + f"""
core.set_setting("round{n}", "x")
os.unlink(db + "-wal"), os.unlink(db + "-shm")
for _ in range(400):
    time.sleep(0.05)
    if wal.stopped:
        print(wal.stopped, flush=True)
        os._exit(9)
""")
            self.assertEqual(out.returncode, 9 if n == wal.OFTEN else 3, (n, out.stdout, out.stderr[-1500:]))
        self.assertEqual(out.stdout.strip(), wal.STOPPED["often"])
        self.assertEqual([core.setting(f"round{n}") for n in range(wal.OFTEN + 1)], ["x"] * (wal.OFTEN + 1))
        self.assertEqual(len(list(self.data.glob("recover-*"))), 1)

    def test_something_that_keeps_deleting_them_ends_in_a_stop_not_in_a_loop(self):
        core.set_setting("a", "1")
        for _ in range(wal.OFTEN):
            self.lose()
            self.saved(a="1")
            core.notice_seen()  # that it was read doesn't start the count again
        self.lose()
        self.stops("often")
        self.end()
        self.assertEqual(core.setting("a"), "1", "everything is in its place for the next start")

    def test_an_older_trouble_nobody_read_of_stays_said(self):
        core.set_setting("a", "1")
        vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "what": "mixed", "folders": ["recover-old"], "times": []}).encode())
        self.lose()
        self.assertEqual(self.look(), "restart")
        self.assertIn("recover-old", core.notice()["text"])

    def test_a_recover_folder_doesn_t_open_the_data_folder_to_others(self):
        core.db()
        (self.data / "recover-20260301-053300").mkdir()
        os.chmod(self.data, 0o755)
        vault.lock_down(self.data)
        self.assertEqual(self.data.stat().st_mode & 0o777, 0o700)

    def test_what_people_read_names_no_folder_of_the_server(self):
        for text in wal.STOPPED.values():
            self.assertNotIn("/config", text)
            self.assertIn(wal.SEE.split("“")[1].strip("”"), (Path(APP).parent / "docs" / "security.md").read_text())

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
        with mock.patch.object(wal, "stopped", wal.STOPPED["mixed"]):
            c = env.client()
            for path in ("/api/me", "/api/auth/state", "/music/api/playlists", "/api/health"):
                r = c.get(path)
                self.assertEqual((r.status_code, r.json()["detail"]), (503, wal.STOPPED["mixed"]), path)

    def test_the_notice_is_for_admins_and_goes_when_read(self):
        core.db()
        import auth
        c, m = env.client(), env.client()
        for who, name, is_admin in ((c, "keeper", True), (m, "guest", False)):
            auth.create_user(name, "correct horse", is_admin)
            self.assertEqual(who.post("/api/auth/login", json={"name": name, "password": "correct horse"}, headers=env.H).status_code, 200)
        self.assertNotIn("notice", c.get("/api/me").json())
        vault.write(self.data / wal.NOTICE, json.dumps({"at": 1790000000, "what": "saved", "folders": [], "times": []}).encode())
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
            env.real["core.start_watch"]()
            with self.assertRaises(SystemExit):
                thread.call_args.kwargs["target"]()
        self.assertEqual(len(looks), 2)


if __name__ == "__main__":
    unittest.main()
