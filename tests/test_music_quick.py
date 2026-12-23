"""The music folder's pages, quick on a big folder: the whole library is worked out again only when a file changed, a cover
goes out as big as it is shown, and the downloads list (asked for every few seconds) costs next to nothing."""
import io
import json
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

import yeerr_test_env as env
from yeerr_test_env import client, signed_in

import music
import musicpages

try:
    from PIL import Image
except ImportError:
    Image = None


class Quick(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = signed_in("admin")
        cls.dir = env.TMP / "music" / "Quick Band" / "Record"
        cls.dir.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as t:
            cls.song = Path(t) / "s.mp3"
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=duration=1", "-b:a", "32k", str(cls.song)], check=True)
            cls.bytes = cls.song.read_bytes()
        for n in range(3):
            cls.tag(cls.dir / f"{n}.mp3", f"Song {n}")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir.parent, ignore_errors=True)

    @classmethod
    def tag(cls, path, title, art=None):
        from mutagen.id3 import APIC, ID3, TALB, TIT2, TPE1
        path.write_bytes(cls.bytes)
        x = ID3()
        for f in (TIT2(3, title), TPE1(3, "Quick Band"), TALB(3, "Record"), *([APIC(3, "image/jpeg", 3, "c", art)] if art else [])):
            x.add(f)
        x.save(path)

    def names(self):
        r = self.c.get("/music/api/library")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIn("unorganized", r.json())
        return {s["name"] for s in r.json()["songs"] if "Quick Band" in s["artists"]}

    def test_the_library_is_worked_out_again_only_when_a_file_changed(self):
        self.assertEqual(self.names(), {"Song 0", "Song 1", "Song 2"})
        with mock.patch.object(music, "library_index", side_effect=AssertionError("worked out again")):
            self.assertEqual(self.names(), {"Song 0", "Song 1", "Song 2"})
        self.tag(self.dir / "3.mp3", "Song 3")
        self.assertIn("Song 3", self.names(), "a new song shows at once")
        self.tag(self.dir / "3.mp3", "Song three")
        self.assertIn("Song three", self.names(), "and a changed one")
        (self.dir / "3.mp3").unlink()
        self.assertEqual(self.names(), {"Song 0", "Song 1", "Song 2"})

    @unittest.skipUnless(Image, "Pillow isn't installed here (Parlor's image has it)")
    def test_a_cover_is_as_big_as_it_is_shown(self):
        b = io.BytesIO()
        Image.effect_noise((1500, 1500), 60).convert("RGB").save(b, "JPEG", quality=92)
        self.tag(self.dir / "art.mp3", "Cover", b.getvalue())
        self.addCleanup((self.dir / "art.mp3").unlink)
        url = "/music/api/library/cover?path=Quick Band/Record/art.mp3"
        r = self.c.get(url)
        self.assertEqual((r.status_code, r.headers["content-type"], Image.open(io.BytesIO(r.content)).size), (200, "image/jpeg", (512, 512)))
        self.assertLess(len(r.content), len(b.getvalue()) / 4)
        self.assertEqual(Image.open(io.BytesIO(self.c.get(url + "&w=200").content)).size, (256, 256))
        self.assertEqual(Image.open(io.BytesIO(self.c.get(url + "&w=333").content)).size, (512, 512), "a few sizes only, so a few files are kept")
        self.assertEqual(self.c.get(url + "&w=0").content, b.getvalue(), "the cover itself")
        with mock.patch.object(music, "library_cover", side_effect=AssertionError("read out of the song again")):
            self.assertEqual(self.c.get(url).content, r.content)
        self.tag(self.dir / "bad.mp3", "Broken", b"\xff\xd8 not a picture")
        self.addCleanup((self.dir / "bad.mp3").unlink)
        self.assertEqual(self.c.get("/music/api/library/cover?path=Quick Band/Record/bad.mp3").content, b"\xff\xd8 not a picture", "one that can't be read goes as it is")
        for no in ("Quick Band/Record/0.mp3", "../data/yeerr.db", "nope.mp3"):
            self.assertEqual(self.c.get(f"/music/api/library/cover?path={no}").status_code, 404, no)
        self.assertEqual(client().get(url).status_code, 401)

    def test_the_downloads_list_says_the_same_as_before(self):
        jobs = [{"job": "a1", "kind": "album", "title": "R", "status": "done", "songs": {"u": {"name": "x", "status": "failed"}, "v": {"name": "é", "status": "done"}}}]
        with mock.patch.object(music, "jobs", jobs):
            self.assertEqual(self.c.get("/music/api/downloads").json(), json.loads(json.dumps(music.downloads())))
        self.assertEqual(client().get("/music/api/downloads").status_code, 401)

    def test_an_hour_old_home_is_shown_at_once_and_made_again_behind_it(self):
        made, gate = [], threading.Event()

        def build():
            made.append(1)
            gate.wait(5)
            music._home.update(data={"chart": ["new"]}, at=time.time())
            return music._home["data"]
        with mock.patch.dict(music._home, {"data": {"chart": ["old"]}, "at": time.time() - 4000}), mock.patch.object(music, "_build_home", build):
            t = time.monotonic()
            for _ in range(3):
                self.assertEqual(self.c.get("/music/api/home").json(), {"chart": ["old"]})
            self.assertLess(time.monotonic() - t, 2)
            gate.set()
            for _ in range(100):
                if self.c.get("/music/api/home").json() == {"chart": ["new"]}:
                    break
                time.sleep(0.02)
            self.assertEqual((self.c.get("/music/api/home").json(), len(made)), ({"chart": ["new"]}, 1))

    def test_the_tags_are_read_before_anyone_opens_the_page(self):
        with mock.patch.object(musicpages, "library") as ready:
            env.real["musicpages.start"]().join(5)
        ready.assert_called_once()


if __name__ == "__main__":
    unittest.main()
