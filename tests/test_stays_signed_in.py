"""A phone or a TV in use stays signed in: the session on the server slid along with use, but its cookie was given once,
for 30 days, so each device was signed out 30 days after its sign-in however much it was used (a real TV, mid-use, on
2026-12-20). And a TV whose session did end keeps one pairing code long enough to be typed, whatever its page does: that
TV's page asked for a fresh code every ten seconds for days."""
import time
import unittest
from unittest import mock

import yeerr_test_env as env  # noqa: F401  (a throwaway data folder, then the app)

import core
import tv
from yeerr_test_env import H, client, signed_in

DAY = 86400


def given(r):
    """the session cookie this answer sets, or ''"""
    return next((c.split("=", 1)[1].split(";")[0] for c in r.headers.get_list("set-cookie") if c.startswith(core.COOKIE + "=")), "")


class Cookie(unittest.TestCase):
    def setUp(self):
        self.c = signed_in("staying")
        self.token = self.c.cookies[core.COOKIE]

    def used_at(self, days):
        now = time.time()
        return mock.patch.object(core.time, "time", lambda: now + days * DAY)

    def test_a_device_in_use_gets_its_cookie_again_for_another_30_days(self):
        with self.used_at(2):
            r = self.c.get("/api/me")
        self.assertEqual(given(r), self.token, "the same sign-in, its cookie's 30 days starting again")
        self.assertIn(f"Max-Age={core.SESSION_DAYS * DAY}", next(c for c in r.headers.get_list("set-cookie")))
        self.assertNotIn("renew", r.text)
        with self.used_at(2):
            self.assertEqual(given(self.c.get("/api/me")), "", "once a day is enough")
        for days in (20, 38, 55, 73):  # past what the first cookie was good for
            with self.used_at(days):
                self.assertEqual(given(self.c.get("/api/me")), self.token, days)

    def test_one_from_before_this_version_gets_it_on_its_first_use(self):
        core.db().execute("UPDATE sessions SET renewed = NULL WHERE token = ?", (core._digest(self.token),))
        self.assertEqual(given(self.c.get("/api/me")), self.token)

    def test_signing_out_is_never_undone_by_it(self):
        with self.used_at(2):
            r = self.c.post("/api/auth/logout-everywhere", headers=H)
            self.assertEqual(r.status_code, 200)
            self.assertNotIn(self.token, str(r.headers.get_list("set-cookie")))
            self.assertEqual(self.c.get("/api/me").status_code, 401)

    def test_a_key_gets_no_cookie(self):
        key = self.c.post("/api/me/api-keys", json={"name": "k"}, headers=H).json()["key"]
        with self.used_at(3):
            r = client().get("/api/me/later", headers={"X-Api-Key": key})
        self.assertEqual((r.status_code, given(r)), (200, ""))


class OneCodeLongEnough(unittest.TestCase):
    def setUp(self):
        tv._tries.clear()
        core.db().execute("DELETE FROM tvs")
        core.db().execute("DELETE FROM tv_codes")
        self.owner = signed_in("codeowner")
        self.t = 0
        now = time.time()
        p = mock.patch.object(tv, "_now", lambda: now + self.t)
        p.start()
        self.addCleanup(p.stop)
        self.screen = client()

    def code(self, screen=None):
        r = (screen or self.screen).post("/api/tv/code", headers=H)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def pair(self, code):
        return self.owner.post("/api/tv/pair", json={"code": code, "name": "Living room"}, headers=H)

    def claim(self, claim, screen=None):
        return (screen or self.screen).post("/api/tv/claim", json={"claim": claim}, headers=H)

    def test_a_tv_that_keeps_asking_keeps_its_code(self):
        first = self.code()
        for self.t in range(11, 230, 11):  # what the real TV did
            again = self.code()
            self.assertEqual((again["code"], again["claim"]), (first["code"], first["claim"]), self.t)
            self.assertLessEqual(again["expires"], tv.CODE_LIFE - self.t + 1, "and says how long it really has left")
            self.assertEqual(again["qr"], first["qr"])
        self.assertEqual(self.pair(first["code"]).status_code, 200)
        self.assertTrue(self.claim(first["claim"]).json()["paired"])

    def test_another_tv_gets_its_own_and_a_new_one_comes_before_the_old_runs_out(self):
        first = self.code()
        self.assertNotEqual(self.code(client())["code"], first["code"])
        self.t = tv.CODE_LIFE - 20
        fresh = self.code()
        self.assertNotEqual(fresh["code"], first["code"], "20 seconds are too short to type it in")
        self.assertEqual(fresh["expires"], tv.CODE_LIFE)
        self.assertEqual(self.pair(first["code"]).status_code, 200, "someone was typing the old one just then")
        self.assertTrue(self.claim(fresh["claim"]).json()["paired"], "and it still pairs this TV")

    def test_two_askers_of_one_page_dont_throw_the_paired_tv_out(self):
        """the page can have two questions under way at once: the second one's 404 put a paired TV back on the code screen"""
        got = self.code()
        self.pair(got["code"])
        late = client()  # the second question left before the first one's answer brought the cookie
        self.assertTrue(self.claim(got["claim"]).json()["paired"])
        self.assertEqual(self.claim(got["claim"], late).json(), {"paired": False}, "asked at the same moment: ask again")
        self.assertEqual(late.get("/api/me").status_code, 401, "no second session out of one code")
        r = self.claim(got["claim"])
        self.assertEqual((r.status_code, r.json()), (200, {"paired": True, "name": "Living room"}), "it is that TV now")
        self.assertEqual(core.one("SELECT COUNT(*) AS n FROM tvs")["n"], 1)
        self.t = 30
        self.assertEqual(self.claim(got["claim"], late).status_code, 404)
        self.assertNotEqual(self.code(late)["code"], got["code"], "a code that was used is never shown again")


if __name__ == "__main__":
    unittest.main()
