"""What travels: text is compressed, an answer that hasn't changed is a 304 with no body, and films, pictures, event streams
and pieces of files are passed on untouched."""
import gzip
import json
import unittest
from pathlib import Path
from unittest import mock

import yeerr_test_env as env
from yeerr_test_env import H, client, signed_in

import core
import music
import thin
import yt


class Travels(unittest.TestCase):
    def setUp(self):
        self.c = signed_in("admin")
        self.c.headers["accept-encoding"] = "gzip"
        jobs = [{"job": f"j{n}", "kind": "album", "id": f"a{n}", "title": f"Record {n}", "status": "done", "error": None, "songs": {}} for n in range(200)]
        p = mock.patch.object(music, "jobs", jobs)
        p.start()
        self.addCleanup(p.stop)
        self.jobs = jobs

    def raw(self, path, **headers):
        """the answer and its bytes as they travelled"""
        with self.c.stream("GET", path, headers=headers) as r:
            return r, b"".join(r.iter_raw())

    def test_a_long_list_is_small_and_then_nothing_at_all_until_it_changes(self):
        r, body = self.raw("/music/api/downloads")
        self.assertEqual((r.status_code, r.headers["content-encoding"], int(r.headers["content-length"])), (200, "gzip", len(body)))
        whole = gzip.decompress(body)
        self.assertEqual(len(json.loads(whole)), 200)
        self.assertLess(len(body), len(whole) / 5)
        self.assertEqual(r.headers["cache-control"], "private, no-cache")
        self.assertIn("Accept-Encoding", r.headers["vary"])
        tag = r.headers["etag"]
        r, body = self.raw("/music/api/downloads", **{"if-none-match": tag})
        self.assertEqual((r.status_code, body, r.headers["etag"]), (304, b"", tag))
        self.jobs[0]["title"] = "Another"
        r, body = self.raw("/music/api/downloads", **{"if-none-match": tag})
        self.assertEqual(r.status_code, 200)
        self.assertNotEqual(r.headers["etag"], tag)

    def test_who_cant_unpack_gets_it_plain(self):
        for says in ("identity", "gzip;q=0", ""):
            r, body = self.raw("/music/api/downloads", **{"accept-encoding": says})
            self.assertNotIn("content-encoding", r.headers)
            self.assertEqual(len(json.loads(body)), 200)

    def test_the_pages_own_files(self):
        r, body = self.raw("/app.css")
        self.assertEqual(r.headers["content-encoding"], "gzip")
        whole = gzip.decompress(body)
        self.assertEqual(whole, (Path(env.yeerr.__file__).parent / "static" / "app.css").read_bytes())
        self.assertLess(len(body), len(whole) / 2)
        r, body = self.raw("/app.css", **{"if-none-match": r.headers["etag"]})
        self.assertEqual((r.status_code, body), (304, b""))
        r, body = self.raw("/icon-192.png")
        self.assertNotIn("content-encoding", r.headers, "a picture is packed already")

    def test_two_files_of_one_size_and_time_keep_their_own_words(self):
        """what an image build leaves: whole seconds, so two files' etags can be the same"""
        import os
        from starlette.applications import Starlette
        from starlette.routing import Mount
        from starlette.staticfiles import StaticFiles
        d = env.TMP / "two"
        d.mkdir(exist_ok=True)
        for n in "ab":
            (d / f"{n}.js").write_text(n * 2000)
            os.utime(d / f"{n}.js", (1_700_000_000, 1_700_000_000))
        c = env.TestClient(thin.Thin(Starlette(routes=[Mount("/", StaticFiles(directory=d))])))
        self.assertEqual((c.get("/a.js").text, c.get("/b.js").text), ("a" * 2000, "b" * 2000))

    def test_pieces_of_a_film_are_untouched(self):
        f = core.VIDEOS / "a.mp4"
        f.write_bytes(bytes(5000))
        self.addCleanup(lambda: (core.db().execute("DELETE FROM videos WHERE id = 'aaaaaaaaaaa'"), f.unlink()))
        core.db().execute("INSERT OR REPLACE INTO videos(id, item, path, size, quality, user_id, added) VALUES ('aaaaaaaaaaa', '{}', 'a.mp4', 5000, '720', ?, 1)",
                          (self.c.get("/api/me").json()["id"],))  # not always 1: test_app.py begins with no accounts at all
        r, body = self.raw("/api/yt/file/aaaaaaaaaaa", range="bytes=10-1999")
        self.assertEqual((r.status_code, r.headers["content-range"], len(body), r.headers.get("content-encoding")), (206, "bytes 10-1999/5000", 1990, None))
        r, body = self.raw("/api/yt/file/aaaaaaaaaaa")
        self.assertEqual((r.status_code, len(body), r.headers.get("content-encoding")), (200, 5000, None))

    def test_whats_personal_isnt_offered_to_the_browser_to_keep(self):
        for n in range(20):
            core.db().execute("INSERT OR IGNORE INTO users(name, pw, created) VALUES (?, 'x', 1)", (f"someone{n}",))
        r, body = self.raw("/api/users")
        self.assertEqual((r.status_code, r.headers["content-encoding"]), (200, "gzip"))
        self.assertNotIn("etag", r.headers)

    def test_an_error_keeps_its_status_and_an_answer_cut_short_is_an_error(self):
        r, _ = self.raw("/music/api/downloads/none")
        self.assertEqual(r.status_code, 405)
        quiet = env.TestClient(env.yeerr.app, raise_server_exceptions=False, cookies=dict(self.c.cookies))
        with mock.patch.object(yt, "view", side_effect=RuntimeError("x")), mock.patch.object(yt, "jobs", [{"job": "1"}]):
            self.assertEqual(quiet.get("/api/yt/downloads").status_code, 500)
        self.assertEqual(client().get("/music/api/downloads").status_code, 401)
        self.assertEqual(self.c.post("/api/me/topics", headers=H).status_code, 405)


if __name__ == "__main__":
    unittest.main()
