"""One shape for everything that goes wrong: a plain sentence, a code, what to do and whether trying again makes sense, on
the music routes too; what a person typed is never sent back or logged; and the log names what failed and what was slow."""
import time
import unittest
from unittest import mock

import requests

import yeerr_test_env as env
from yeerr_test_env import H, client, signed_in

import arr
import core
import errors
import jf
import music
import seerr

SHAPE = {"detail", "code", "do", "retry"}


class Html:
    """a proxy's own page where an app's JSON should be"""
    status_code, ok, headers, content, text = 200, True, {}, b"<html>", "<html>"

    def json(self):
        raise requests.exceptions.JSONDecodeError("Expecting value", "<html>", 0)

    def close(self):
        pass


class Shape(unittest.TestCase):
    def setUp(self):
        self.c = signed_in("admin")
        errors._said.clear()
        for k, v in (("jellyfin_url", "https://films.home.example"), ("jellyfin_key", "K" * 20), ("jellyfin_user", "family"),
                     ("seerr_url", "http://10.9.8.7:5055"), ("seerr_key", "S" * 20)):
            core.set_setting(k, v)
        for c in (jf._users, jf._seen, seerr._discover):
            c.data.clear()
        self.addCleanup(lambda: [core.set_setting(k, "") for k in ("jellyfin_url", "jellyfin_key", "jellyfin_user", "seerr_url", "seerr_key")])

    def bad(self, r, status, code):
        self.assertEqual(r.status_code, status, r.text)
        b = r.json()
        self.assertEqual(SHAPE - set(b), set(), b)
        self.assertEqual(b["code"], code, b)
        self.assertIsInstance(b["detail"], str)
        self.assertTrue(b["detail"])
        self.assertIsInstance(b["retry"], bool)
        return b

    def test_every_kind_of_no_has_the_shape(self):
        self.bad(client().get("/api/me"), 401, "signed_out")
        self.bad(client().post("/api/auth/login", json={"name": "admin", "password": "nope-nope"}, headers=H), 401, "wrong_password")
        self.bad(self.c.post("/api/me/later", json={}), 403, "missing_header")
        self.bad(self.c.get("/api/nothing-here"), 404, "not_found")
        self.bad(self.c.get("/music/api/nothing-here"), 404, "not_found")
        self.bad(self.c.delete("/music/api/downloads/zzz", headers=H), 404, "not_found")
        self.bad(self.c.get("/api/jf/item/zz"), 422, "bad_input")
        self.bad(client().get("/api/me", headers={"X-Api-Key": "pk_no"}), 401, "bad_key")
        member = signed_in("shaped")
        core.db().execute("UPDATE users SET blocked = 'watch' WHERE name = 'shaped'")
        self.bad(member.get("/api/yt/feed"), 403, "section_closed")
        self.bad(member.get("/api/users"), 403, "not_allowed")

    def test_a_form_says_which_field_and_never_repeats_what_was_typed(self):
        r = self.c.post("/api/auth/login", json={"name": ["x"], "password": {"secret": "hunter2hunter2"}}, headers=H)
        b = self.bad(r, 422, "bad_input")
        self.assertEqual({f["field"] for f in b["fields"]}, {"name", "password"})
        self.assertIn("name", b["detail"])
        self.assertNotIn("hunter2", r.text)
        b = self.bad(self.c.get("/api/jf/items?limit=100000"), 422, "bad_input")
        self.assertEqual(b["fields"][0]["field"], "limit")
        self.assertIn("200", b["detail"])

    def test_an_app_that_is_down_is_named_and_can_be_tried_again_and_its_address_stays_here(self):
        down = mock.Mock(side_effect=requests.ConnectionError("refused"))
        with mock.patch.object(jf.requests, "request", down), mock.patch.object(seerr.requests, "request", down):
            for path, code in (("/api/jf/views", "jellyfin_down"), ("/api/seerr/search?q=x", "seerr_down"), ("/api/seerr/discover", "seerr_down")):
                b = self.bad(self.c.get(path), 502, code)
                self.assertTrue(b["retry"])
                self.assertNotIn("example", b["detail"])
                self.assertNotIn("10.9.8.7", str(b))
            s = self.c.get("/api/jf/status").json()
            self.assertEqual((s["connected"], s["code"]), (False, "jellyfin_down"))
            s = self.c.get("/api/seerr/status").json()
            self.assertEqual((s["connected"], s["code"]), (False, "seerr_down"))
            self.assertNotIn("10.9.8.7", str(s))

    def test_a_proxys_page_instead_of_an_answer_is_said_not_a_crash(self):
        with mock.patch.object(jf.requests, "request", lambda *a, **k: Html()), mock.patch.object(seerr.requests, "request", lambda *a, **k: Html()):
            self.bad(self.c.get("/api/jf/views"), 502, "jellyfin_down")
            self.bad(self.c.get("/api/seerr/search?q=x"), 502, "seerr_down")

    def test_not_set_up_is_not_the_same_as_down(self):
        core.set_setting("jellyfin_key", "")
        core.set_setting("seerr_key", "")
        self.assertFalse(self.bad(self.c.get("/api/jf/views"), 503, "not_set_up")["retry"])
        self.assertFalse(self.bad(self.c.get("/api/seerr/discover"), 503, "not_set_up")["retry"])

    def test_spotify_going_wrong(self):
        with mock.patch.object(music, "spotify", side_effect=KeyError("albumUnion")):
            quiet = env.TestClient(env.yeerr.app, raise_server_exceptions=False, cookies=dict(self.c.cookies))
            b = self.bad(quiet.get("/music/api/album/abc"), 502, "spotify_down")
            self.assertNotIn("albumUnion", b["detail"])

    def test_a_crash_in_parlor_itself(self):
        quiet = env.TestClient(env.yeerr.app, raise_server_exceptions=False, cookies=dict(self.c.cookies))
        with mock.patch.object(jf, "who", side_effect=RuntimeError("boom at /secret/place")):
            self.assertNotIn("secret", str(self.bad(quiet.get("/api/jf/views"), 500, "broken")))


class Addresses(unittest.TestCase):
    """where the apps are and what is on the server's disk is the admin's business"""

    def test_nothing_of_it_in_what_everybody_reads(self):
        import musicreq
        from fastapi import HTTPException
        said = "Lidarr didn't answer at http://10.9.8.7:8686 (ConnectTimeout)"
        self.assertEqual(arr.shown(arr.ArrError(said)), "Lidarr didn't answer (ConnectTimeout)")
        self.assertEqual(arr.shown(HTTPException(502, "Moved to http://10.9.8.7/x, it says")), "Moved to an app of Parlor's it says")
        self.assertEqual(arr.shown(requests.ConnectionError("host='10.9.8.7'")), "ConnectionError")
        c = signed_in("addresses")
        with mock.patch.object(arr, "key", lambda a: ""):
            r = c.get("/api/arr/music/search?q=x")
        self.assertEqual(r.status_code, 502)
        self.assertNotIn("config.xml", r.text)
        uid = core.one("SELECT id FROM users WHERE name = 'addresses'")["id"]
        core.db().execute("DELETE FROM music_requests")
        self.addCleanup(lambda: core.db().execute("DELETE FROM music_requests"))
        musicreq.add(uid, {"artist_id": 1, "album_id": 2, "title": "x", "id": 2, "type": "album"})
        with mock.patch.object(arr, "call", side_effect=arr.ArrError(said)), mock.patch.object(arr, "key", lambda a: "k"):
            musicreq.tick()
        why = core.one("SELECT why FROM music_requests")["why"]
        self.assertIn("Lidarr didn't answer", why)
        self.assertNotIn("10.9.8.7", why)
        self.assertNotIn("10.9.8.7", musicreq.view({**core.one("SELECT * FROM music_requests"), "why": said})["why"], "one written before this")

    def test_qbittorrent_and_a_search_that_broke(self):
        import api
        import qbit
        with mock.patch.object(qbit, "_send", side_effect=requests.ConnectionError("refused")), self.assertRaises(qbit.HTTPException) as e:
            qbit.api("GET", "/x")
        self.assertNotIn("http", e.exception.detail)
        with mock.patch.dict(api.FINDERS, {"library": mock.Mock(side_effect=RuntimeError("http://10.9.8.7 broke"))}):
            r = signed_in("admin").get("/api/v1/search?q=x&in=library")
        self.assertEqual(r.json()["errors"], {"library": "went wrong (RuntimeError)"})


class Log(unittest.TestCase):
    def setUp(self):
        self.c = signed_in("admin")
        errors._said.clear()
        core.set_setting("jellyfin_url", "https://films.home.example")
        core.set_setting("jellyfin_key", "K" * 20)
        core.set_setting("jellyfin_user", "family")
        self.addCleanup(lambda: [core.set_setting(k, "") for k in ("jellyfin_url", "jellyfin_key", "jellyfin_user")])

    def test_what_failed_is_said_once_a_minute_by_route_with_no_id(self):
        jf._users.data.clear()
        iid = "ab" * 16
        with mock.patch.object(jf.requests, "request", side_effect=requests.ConnectionError("refused")), self.assertLogs("parlor.errors") as log:
            for _ in range(5):
                self.c.get(f"/api/jf/item/{iid}")
            self.assertEqual(len(log.output), 1, log.output)
            errors._said[next(iter(errors._said))][0] -= 61
            self.c.get(f"/api/jf/item/{iid}")
        self.assertIn("GET /api/jf/item/{iid}, 502 jellyfin_down (ConnectionError)", log.output[0])
        self.assertIn("4 more like it", log.output[1])
        self.assertNotIn(iid, str(log.output))
        self.assertNotIn("example", str(log.output))

    def test_a_slow_answer_is_said(self):
        import thin
        with mock.patch.object(thin, "SLOW", 0.05), mock.patch.object(core, "session_user", side_effect=lambda t, was=core.session_user: (time.sleep(0.1), was(t))[1]), \
                self.assertLogs("parlor.errors") as log:
            self.c.get("/api/me/later?q=a-private-word")
        self.assertIn("slow: GET /api/me/later", log.output[0])
        self.assertNotIn("private", str(log.output))


class Wire(unittest.TestCase):
    """connections to an app are kept, never a person's cookies, and a change is never sent twice"""

    def setUp(self):
        import threading
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        seen = self.seen = {"connections": 0, "cookies": [], "methods": []}

        class App(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            one = 0

            def setup(s):
                super().setup()
                seen["connections"] += 1

            def log_message(s, *a):
                pass

            def do_GET(s):
                seen["cookies"].append(s.headers.get("Cookie"))
                seen["methods"].append(s.command)
                s.rfile.read(int(s.headers.get("Content-Length") or 0))
                s.send_response(200)
                s.send_header("Set-Cookie", "who=one-person")
                s.send_header("Content-Length", "2")
                s.end_headers()
                s.wfile.write(b"{}")
                if s.path == "/hangup":  # closed right after, without saying so: what a kept connection runs into
                    s.close_connection = True
            do_POST = do_GET
        self.app = ThreadingHTTPServer(("127.0.0.1", 0), App)
        self.app.daemon_threads = True
        threading.Thread(target=self.app.serve_forever, daemon=True).start()
        self.addCleanup(self.app.server_close)
        self.addCleanup(self.app.shutdown)
        self.url = f"http://127.0.0.1:{self.app.server_port}"

    def test_reading_keeps_its_connection_and_no_cookies(self):
        import wire
        for _ in range(10):
            self.assertEqual(wire.request("GET", self.url + "/x").json(), {})
        self.assertEqual(self.seen["connections"], 1)
        self.assertEqual(set(self.seen["cookies"]), {None})
        wire.request("GET", self.url + "/hangup")
        time.sleep(0.05)
        self.assertEqual(wire.request("GET", self.url + "/x").status_code, 200, "a connection closed at the other end is opened again")

    def test_a_broken_connection_is_read_again_once_and_a_change_never(self):
        import wire
        broken = requests.ConnectionError("('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))")
        with mock.patch.object(requests.Session, "request", side_effect=[broken, "answer"]) as asked:
            self.assertEqual(wire.request("GET", self.url), "answer")
            self.assertEqual(asked.call_count, 2)
        for method, error in (("POST", broken), ("GET", requests.ConnectionError("refused")), ("GET", requests.ConnectTimeout()), ("GET", requests.ReadTimeout())):
            with mock.patch.object(requests.Session, "request", side_effect=error) as asked:
                with self.assertRaises(requests.RequestException):
                    wire.request(method, self.url)
                self.assertEqual(asked.call_count, 1, (method, error))

    def test_the_arrs_answer_over_it_too(self):
        self.assertIs(arr.requests, jf.requests)
        self.assertIs(seerr.requests, jf.requests)


if __name__ == "__main__":
    unittest.main()
