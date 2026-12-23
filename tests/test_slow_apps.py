"""An app or a site that is slow, or answers only in part: the page comes in time with what there is, what failed is named, a
half-empty answer isn't kept, and everybody looking at the same thing asks for it once."""
import threading
import time
import unittest
from unittest import mock

import requests
from fastapi import HTTPException

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)
from yeerr_test_env import signed_in

import activity
import arr
import core
import live
import seerr
import yt

UC = [f"UC{n:022d}" for n in range(6)]


class Answer:
    ok, status_code, content, headers = True, 200, b"x", {}

    def __init__(self, data):
        self.data = data

    def json(self):
        return self.data

    def close(self):
        pass


class Discover(unittest.TestCase):
    def setUp(self):
        self.c = signed_in("admin")
        core.set_setting("seerr_url", "http://seerr.test")
        core.set_setting("seerr_key", "S" * 20)
        self.addCleanup(lambda: [core.set_setting(k, "") for k in ("seerr_url", "seerr_key")])
        self.addCleanup(seerr._discover.data.clear)
        seerr._discover.data.clear()
        seerr._last_shelves.clear()
        self.down = {"discover/tv"}

    def seerr(self, method, url, **kw):
        path = url.split("/api/v1/")[1]
        if path in self.down:
            raise requests.ConnectionError("refused")
        return Answer({"results": [{"id": 1, "mediaType": "movie", "title": path}]})

    def test_a_row_that_failed_is_named_and_asked_for_again_next_time(self):
        with mock.patch.object(seerr.requests, "request", self.seerr):
            d = self.c.get("/api/seerr/discover").json()
            self.assertEqual((d["tv"], d["failed"], d["movies"][0]["title"]), ([], ["tv"], "discover/movies"))
            self.down.clear()
            d = self.c.get("/api/seerr/discover").json()
            self.assertEqual((d["tv"][0]["title"], d["failed"]), ("discover/tv", []), "it stayed empty for half an hour")
            self.down = {"discover/tv"}
            self.assertTrue(self.c.get("/api/seerr/discover").json()["tv"], "a whole answer is kept")
            seerr._discover.data.clear()
            d = self.c.get("/api/seerr/discover").json()
            self.assertEqual((d["tv"][0]["title"], d["failed"]), ("discover/tv", ["tv"]), "the row as it was last, better than none")


class Queue(unittest.TestCase):
    def test_everyone_watching_the_downloads_asks_the_apps_once(self):
        c, asked = signed_in("admin"), []

        def call(app, method, path, **kw):
            asked.append(app)
            time.sleep(0.1)
            return {"records": []}
        activity._queue.data.clear()
        self.addCleanup(activity._queue.data.clear)
        with mock.patch.object(arr, "call", call), mock.patch.object(arr, "key", lambda a: "k"):
            ts = [threading.Thread(target=c.get, args=("/api/arr/queue",)) for _ in range(5)]
            [t.start() for t in ts]
            [t.join() for t in ts]
            self.assertEqual(sorted(asked), ["lidarr", "radarr", "sonarr"])
            activity._queue.data.clear()
            self.assertEqual(c.get("/api/arr/queue").json(), {"items": [], "errors": []})
            self.assertEqual(len(asked), 6)


class Feeds(unittest.TestCase):
    def setUp(self):
        self.c = signed_in("feeder")
        uid = core.one("SELECT id FROM users WHERE name = 'feeder'")["id"]
        core.db().execute("DELETE FROM subs WHERE user_id = ?", (uid,))
        for x in UC:
            core.db().execute("INSERT INTO subs(user_id, channel_id, name, added) VALUES (?, ?, ?, 1)", (uid, x, "Name " + x[-1]))
        for k in (yt._feeds, yt._feeds_miss):
            k.data.clear()
        live._yt_live.clear()
        self.gate = threading.Event()
        self.addCleanup(self.gate.set)

    def test_slow_channels_dont_hold_the_page(self):
        asked = []

        def feed(cid):
            asked.append(cid)
            if cid == UC[1]:
                self.gate.wait(10)
            if cid == UC[2]:
                raise HTTPException(502, "boom")
            return yt._feeds.put(cid, ("n", [{"type": "video", "id": "a" * 10 + cid[-1], "channel_id": cid, "published": 1}]))
        with mock.patch.object(yt, "channel_feed", feed), mock.patch.object(yt, "FEED_WAIT", 0.5):
            t = time.monotonic()
            d = self.c.get("/api/yt/feed").json()
            self.assertLess(time.monotonic() - t, 3)
            self.assertEqual((len(d["items"]), d["failed"], d["late"]), (4, ["Name 2"], ["Name 1"]), "still coming isn't the same as broken")
            self.c.get("/api/yt/feed")
            self.assertEqual((asked.count(UC[2]), asked.count(UC[1])), (1, 1), "one that failed is left alone for some minutes, one under way isn't asked twice")
            self.gate.set()
            for _ in range(50):
                d = self.c.get("/api/yt/feed").json()
                if not d["late"]:
                    break
                time.sleep(0.05)
            self.assertEqual((len(d["items"]), d["late"]), (5, []), "it came in the meantime")

    def test_live_now_comes_in_time_and_says_when_twitch_didnt_answer(self):
        def page(cid, name=""):
            if cid == UC[0]:
                self.gate.wait(10)
            return {"id": "b" * 11, "title": "t", "channel": name, "channel_id": cid, "live": "is_live", "published": None}
        uid = core.one("SELECT id FROM users WHERE name = 'feeder'")["id"]
        core.db().execute("INSERT OR IGNORE INTO twitch_follows(user_id, login, added) VALUES (?, 'someone', 1)", (uid,))
        live._live_cache.clear()
        with mock.patch.object(live, "yt_live", page), mock.patch.object(live, "NOW_WAIT", 0.5), \
                mock.patch.object(live, "gql", side_effect=HTTPException(502, "Twitch isn't answering")):
            t = time.monotonic()
            d = self.c.get("/api/live/now").json()
        self.assertLess(time.monotonic() - t, 3)
        self.assertEqual((len(d["youtube"]), d["late"], d["errors"]), (5, 1, ["Twitch isn't answering"]))


class Once(unittest.TestCase):
    def test_an_error_reaches_everyone_waiting_and_is_not_kept(self):
        kept, asked, got = yt.Cache(60), [], []

        def fetch():
            asked.append(1)
            time.sleep(0.15)
            raise HTTPException(502, "down")

        def one():
            try:
                kept.once("k", fetch)
            except HTTPException as exc:
                got.append(exc.detail)
        ts = [threading.Thread(target=one) for _ in range(5)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual((len(asked), got), (1, ["down"] * 5))
        self.assertEqual(kept.once("k", lambda: 7), 7)
        self.assertEqual(kept.once("k", lambda: 8), 7)
        self.assertFalse(kept.asking)


if __name__ == "__main__":
    unittest.main()
