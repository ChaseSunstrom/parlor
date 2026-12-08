"""The Android app stays signed in with a device token: a signed-in app asks for one (POST /api/auth/device), keeps it sealed
on the phone, and trades it for a fresh session when its cookie is gone or expired (POST /api/auth/device/signin, no
cookie). The token rides on the device's session row, so everything that ends that session ends the token: You → Devices,
signing out, signing out everywhere, a new password. It is stored hashed and unused for a year it stops working."""
import time
import unittest

import yeerr_test_env as env
from yeerr_test_env import H, signed_in

import auth
import core

DAY = 86400


class DeviceToken(unittest.TestCase):
    def setUp(self):
        auth._failures.clear()
        core.db().execute("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE name LIKE 'tok-%')")
        self.app = signed_in("tok-owner")
        self.token = self.enroll(self.app)
        self.addCleanup(auth._failures.clear)  # the wrong tokens sent here would throttle the next module's sign-ins

    def enroll(self, c):
        r = c.post("/api/auth/device", headers=H)
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["token"]

    def exchange(self, token, c=None):
        return (c or env.client()).post("/api/auth/device/signin", json={"token": token}, headers=H)

    def age(self, days):
        core.db().execute("UPDATE sessions SET seen = seen - ? WHERE device IS NOT NULL", (days * DAY,))

    def test_it_signs_a_phone_in_with_no_cookie(self):
        fresh = env.client()
        self.assertEqual(fresh.get("/api/me").status_code, 401)
        r = self.exchange(self.token, fresh)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(fresh.get("/api/me").json()["name"], "tok-owner")
        self.assertIn("httponly", r.headers["set-cookie"].lower())

    def test_it_signs_in_again_and_again_and_each_time_with_a_new_cookie(self):
        first, second = env.client(), env.client()
        self.assertEqual(self.exchange(self.token, first).status_code, 200)
        self.assertEqual(self.exchange(self.token, second).status_code, 200)
        self.assertNotEqual(first.cookies.get(core.COOKIE), second.cookies.get(core.COOKIE))
        self.assertEqual(second.get("/api/me").status_code, 200)
        self.assertEqual(first.get("/api/me").status_code, 401, "the cookie it replaced is dead")
        self.assertEqual(len(second.get("/api/me/sessions").json()), 1, "still the one device")

    def test_it_signs_in_once_the_session_expired(self):
        self.age(40)  # past the 30 days a cookie lasts
        self.assertEqual(self.app.get("/api/me").status_code, 401, "the cookie has expired")
        fresh = env.client()
        self.assertEqual(self.exchange(self.token, fresh).status_code, 200, "an expired session doesn't take its device token with it")
        self.assertEqual(fresh.get("/api/me").status_code, 200)

    def test_a_session_with_no_token_still_goes_when_it_expires(self):
        plain = signed_in("tok-plain")
        core.db().execute("UPDATE sessions SET seen = seen - ? WHERE user_id = (SELECT id FROM users WHERE name = 'tok-plain')", (40 * DAY,))
        self.assertEqual(plain.get("/api/me").status_code, 401)
        self.assertIsNone(core.one("SELECT 1 AS x FROM sessions WHERE user_id = (SELECT id FROM users WHERE name = 'tok-plain')"))

    def test_a_token_unused_for_a_year_stops_working(self):
        self.age(400)
        self.assertEqual(self.exchange(self.token).status_code, 401)

    def test_removing_the_device_revokes_its_token(self):
        phone = env.client()
        self.exchange(self.token, phone)
        mine = phone.get("/api/me/sessions").json()
        self.assertEqual(phone.delete(f"/api/me/sessions/{mine[0]['id']}", headers=H).status_code, 200)
        self.assertEqual(self.exchange(self.token).status_code, 401)

    def test_signing_out_revokes_it(self):
        self.assertEqual(self.app.post("/api/auth/logout", headers=H).status_code, 200)
        self.assertEqual(self.exchange(self.token).status_code, 401)

    def test_signing_out_with_an_expired_cookie_still_revokes_it(self):
        self.age(40)  # the cookie has run out, the device token hasn't
        self.assertEqual(self.app.post("/api/auth/logout", headers=H).status_code, 200)
        self.assertEqual(self.exchange(self.token).status_code, 401, "signed out: the token goes with the row")

    def test_start_up_clears_the_sessions_that_have_run_out(self):
        plain = signed_in("tok-plain")
        who = "(SELECT id FROM users WHERE name = 'tok-plain')"
        core.db().execute(f"UPDATE sessions SET seen = seen - ? WHERE user_id = {who}", (40 * DAY,))
        auth.purge()
        self.assertIsNone(core.one(f"SELECT 1 AS x FROM sessions WHERE user_id = {who}"), "a cookie past its 30 days")
        self.age(40)  # a phone put away for a month: its cookie has run out, its device token hasn't
        auth.purge()
        self.assertEqual(self.exchange(self.token).status_code, 200, "a device token unused for less than a year stays")
        self.age(400)
        auth.purge()
        self.assertIsNone(core.one("SELECT 1 AS x FROM sessions WHERE device IS NOT NULL AND user_id = (SELECT id FROM users WHERE name = 'tok-owner')"),
                          "a device token unused for a year")
        self.assertEqual(plain.get("/api/me").status_code, 401)

    def test_start_up_leaves_a_paired_tv_to_its_next_visit(self):
        user = core.one("SELECT id FROM users WHERE name = 'tok-owner'")
        token = core.new_session(user["id"], "tv")
        core.db().execute("INSERT INTO tvs(user_id, name, session, created) VALUES (?, 'Attic', ?, ?)", (user["id"], core._digest(token), time.time()))
        core.db().execute("UPDATE sessions SET seen = seen - ? WHERE token = ?", (40 * DAY, core._digest(token)))
        try:
            auth.purge()
            self.assertIsNotNone(core.one("SELECT 1 AS x FROM tvs WHERE name = 'Attic'"), "its owner still sees it under TVs")
        finally:
            core.db().execute("DELETE FROM sessions WHERE token = ?", (core._digest(token),))

    def test_signing_out_everywhere_revokes_it(self):
        self.assertEqual(self.app.post("/api/auth/logout-everywhere", headers=H).status_code, 200)
        self.assertEqual(self.exchange(self.token).status_code, 401)

    def test_a_new_password_revokes_the_other_devices_tokens(self):
        other = signed_in("tok-owner")  # this phone, signed in with the password
        r = other.post("/api/me/password", json={"old": "correct horse", "new": "another horse!"}, headers=H)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.exchange(self.token).status_code, 401)
        core.db().execute("UPDATE users SET pw = ? WHERE name = 'tok-owner'", (core.hash_password("correct horse"),))

    def test_what_isnt_a_live_token_is_401(self):
        for bad in ("", "pd_", "x" * 5, "pd_" + "A" * 43, self.token[:-1], self.token + "x", self.token.upper()):
            self.assertEqual(self.exchange(bad).status_code, 401, bad)
        self.assertEqual(env.client().post("/api/auth/device/signin", json={}, headers=H).status_code, 422)

    def test_a_session_cookie_is_not_a_device_token(self):
        self.assertEqual(self.exchange(self.app.cookies.get(core.COOKIE)).status_code, 401)

    def test_it_is_stored_hashed(self):
        stored = " ".join(str(v) for r in core.rows("SELECT * FROM sessions") for v in r.values())
        self.assertNotIn(self.token, stored)

    def test_asking_needs_a_session_and_the_header(self):
        self.assertEqual(env.client().post("/api/auth/device", headers=H).status_code, 401)
        self.assertEqual(self.app.post("/api/auth/device").status_code, 403)
        self.assertEqual(env.client().post("/api/auth/device/signin", json={"token": self.token}).status_code, 403, "no X-Requested-With")

    def test_asking_again_replaces_the_token(self):
        again = self.enroll(self.app)
        self.assertNotEqual(again, self.token)
        self.assertEqual(self.exchange(self.token).status_code, 401)
        self.assertEqual(self.exchange(again).status_code, 200)

    def test_a_paired_tv_cant_have_one(self):
        user = core.one("SELECT id FROM users WHERE name = 'tok-owner'")
        token = core.new_session(user["id"], "tv")
        core.db().execute("INSERT INTO tvs(user_id, name, session, created) VALUES (?, 'Den', ?, ?)", (user["id"], core._digest(token), time.time()))
        tv = env.client()
        tv.cookies.set(core.COOKIE, token)
        self.assertEqual(tv.post("/api/auth/device", headers=H).status_code, 403)

    def test_the_app_on_a_tv_stays_that_tv_when_it_signs_in_again(self):
        user = core.one("SELECT id FROM users WHERE name = 'tok-owner'")
        digest = core._digest(self.app.cookies.get(core.COOKIE))  # it asked for its token first, then became a TV (tv.py adopt)
        core.db().execute("INSERT INTO tvs(user_id, name, session, created) VALUES (?, 'Den', ?, ?)", (user["id"], digest, time.time()))
        tv = env.client()
        self.assertEqual(self.exchange(self.token, tv).status_code, 200)
        self.assertEqual(tv.get("/api/me").status_code, 200)
        mine = core.one("SELECT t.name FROM tvs t JOIN sessions s ON s.token = t.session WHERE s.device IS NOT NULL")
        self.assertEqual(mine["name"], "Den")
        self.assertEqual(self.exchange(self.token).status_code, 200, "and again")

    def test_two_signins_at_once_leave_one_session_for_the_token(self):
        # the app asks several times at once with one token: each must see the row the others moved, not copy the old one
        from concurrent.futures import ThreadPoolExecutor
        clients = [env.client() for _ in range(6)]
        with ThreadPoolExecutor(6) as pool:
            codes = list(pool.map(lambda c: self.exchange(self.token, c).status_code, clients))
        self.assertEqual(codes.count(200), 6, codes)
        self.assertEqual(len(core.rows("SELECT token FROM sessions WHERE device = ?", core._digest(self.token))), 1)

    def test_guessing_is_throttled(self):
        for _ in range(auth.FAIL_LIMIT):
            self.assertEqual(self.exchange("pd_" + "B" * 43).status_code, 401)
        self.assertEqual(self.exchange(self.token).status_code, 429)
        auth._failures.clear()


if __name__ == "__main__":
    unittest.main()
