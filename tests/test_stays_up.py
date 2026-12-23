"""A Parlor left running keeps answering. On the live box a slow leak of open files reached Linux's default limit of
1024 after about two days: the server could no longer accept a connection (asyncio: "socket.accept() out of system
resource", "Too many open files"), so pages never loaded until a restart. Parlor now takes the system's hard limit at
start, and logs what it holds open, by kind, once the count is high and still growing, so a leak names itself."""
import resource
import socket
import tempfile
import threading
import time
import unittest
import urllib.request
from unittest import mock

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import app as parlor

env.no_workers()


class OpenFiles(unittest.TestCase):
    def test_it_takes_the_hard_limit_on_open_files(self):
        soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        try:
            resource.setrlimit(resource.RLIMIT_NOFILE, (min(1024, hard), hard))
            self.assertEqual(parlor.raise_file_limit(), resource.getrlimit(resource.RLIMIT_NOFILE)[0])
            self.assertEqual(resource.getrlimit(resource.RLIMIT_NOFILE)[0], hard if hard != resource.RLIM_INFINITY else 1 << 20)
        finally:
            resource.setrlimit(resource.RLIMIT_NOFILE, (max(soft, resource.getrlimit(resource.RLIMIT_NOFILE)[0]), hard))

    def test_a_server_holding_more_files_than_the_old_limit_still_answers(self):
        soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        if hard != resource.RLIM_INFINITY and hard < 2048:
            self.skipTest("this machine's hard limit is too low to show it")
        resource.setrlimit(resource.RLIMIT_NOFILE, (1024, hard))  # what the box's container started with
        server, port = env.start_server(env.yeerr.app)
        files = []
        try:
            for _ in range(1100):  # the leak: connections held open, past the old limit (each is two files here: both ends)
                c = socket.create_connection(("127.0.0.1", port), timeout=5)
                files.append(c)
            started = time.monotonic()
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2) as r:  # 2 s: this machine is shared with other work
                self.assertEqual(r.status, 200)
            self.assertLess(time.monotonic() - started, 2)
        finally:
            for f in files:
                f.close()
            env.stop_server(server)
            resource.setrlimit(resource.RLIMIT_NOFILE, (max(soft, resource.getrlimit(resource.RLIMIT_NOFILE)[0]), hard))

    def test_what_is_open_is_counted_by_kind_and_a_socket_by_its_peer(self):
        with tempfile.NamedTemporaryFile() as f, socket.socket() as srv, socket.socket() as c:
            srv.bind(("127.0.0.1", 0))
            srv.listen()
            c.connect(srv.getsockname())
            held = parlor.open_files()
            self.assertEqual(held[f.name], 1)
            self.assertGreaterEqual(held["socket to 127.0.0.1 (open)"], 1)
            self.assertGreaterEqual(held["socket to 0.0.0.0 (listening)"] + held["socket to 127.0.0.1 (listening)"], 1)

    def test_a_growing_count_is_logged_with_what_it_is_once_until_it_grows_again(self):
        files = [tempfile.TemporaryFile() for _ in range(20)]
        try:
            parlor.files_check.last = 0
            warn = sum(parlor.open_files().values()) - 10  # what this process held before, other tests' files included
            with self.assertLogs("parlor", "WARNING") as said:
                parlor.files_check(warn=warn)
                parlor.files_check(warn=warn)  # no more than before: quiet
                parlor.log.warning("end")
            self.assertEqual(len(said.output), 2, said.output)
            self.assertIn("open files", said.output[0])
            self.assertIn(f"20 deleted files in {tempfile.gettempdir()}", said.output[0])  # what they are: unnamed temporary files here
        finally:
            for f in files:
                f.close()

    def test_a_second_climb_after_it_came_down_is_said_again(self):
        parlor.files_check.last = 0
        warn = sum(parlor.open_files().values()) + 20
        files = [tempfile.TemporaryFile() for _ in range(30)]
        with self.assertLogs("parlor", "WARNING") as said:
            parlor.files_check(warn=warn)
            for f in files[5:]:
                f.close()
            parlor.files_check(warn=warn)  # down below the line: quiet, and it forgets the peak
            files[5:] = [tempfile.TemporaryFile() for _ in range(20)]  # 25: under the old peak, over the line
            parlor.files_check(warn=warn)
        for f in files:
            f.close()
        self.assertEqual(len(said.output), 2, said.output)


class StuckDownloads(unittest.TestCase):
    def test_a_batch_that_ends_in_the_moment_it_is_given_up_is_closed_too(self):
        """who closes its loop is settled once: the batch's thread when it was given up before it ended, else whoever gave it up"""
        import asyncio
        import music

        class Stub:
            def __init__(self, ends):
                self.loop, self.settings, self.ends = asyncio.new_event_loop(), {}, ends

            def download_multiple_songs(self, songs):
                return self.loop.run_until_complete(asyncio.sleep(self.ends))
        for moment in ("while it is told to stop", "just before"):
            with self.subTest(moment):
                stub = Stub(60 if moment == "while it is told to stop" else 0.3)
                threads = []

                class Thread(threading.Thread):
                    def __init__(self, *a, **kw):
                        super().__init__(*a, **kw)
                        threads.append(self)

                    def is_alive(self):  # it ends right after this answer
                        alive = super().is_alive()
                        if moment == "just before" and alive is False:
                            return not getattr(self, "said", False) and not setattr(self, "said", True)
                        return alive
                tell = stub.loop.call_soon_threadsafe

                def told(*a):
                    tell(*a)
                    threads[0].join(5)  # it is over before the one who told it gets a turn
                stub.loop.call_soon_threadsafe = told
                with mock.patch.object(music, "BATCH_LIMIT", 0.2 if moment == "while it is told to stop" else 1), mock.patch.object(music.threading, "Thread", Thread):
                    w = music.Watched(iter([stub, Stub(0)]).__next__)
                    with self.assertRaises(TimeoutError):
                        w.download_multiple_songs([])
                threads[0].join(5)
                self.assertTrue(stub.loop.is_closed(), "its loop stayed open, with its files")
                self.assertFalse(w.downloader.loop.is_closed())
                w.downloader.loop.close()

    def test_a_hung_batch_s_downloader_is_closed_once_it_stops(self):
        import asyncio
        import music

        class Stub:
            def __init__(self):
                self.loop, self.settings = asyncio.new_event_loop(), {}

            def download_multiple_songs(self, songs):
                return self.loop.run_until_complete(asyncio.sleep(60))  # hangs until the loop is stopped

        made = []
        was = music.BATCH_LIMIT
        music.BATCH_LIMIT = 0.3
        try:
            w = music.Watched(lambda: made.append(Stub()) or made[-1])
            with self.assertRaises(TimeoutError):
                w.download_multiple_songs([])
            first = made[0]
            for _ in range(400):  # up to 20 seconds, on a machine busy with other work
                if first.loop.is_closed():
                    break
                time.sleep(0.05)
            self.assertTrue(first.loop.is_closed())  # its loop's selector and wake-up pipe are closed: no files left behind
            self.assertFalse(w.downloader.loop.is_closed())  # the fresh one carries on
        finally:
            music.BATCH_LIMIT = was
            for d in made:
                if not d.loop.is_closed():
                    d.loop.close()


if __name__ == "__main__":
    unittest.main()
