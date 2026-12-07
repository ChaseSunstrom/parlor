"""Parlor serves its own Android app: the release APK sits in the data folder's apps/ (scripts/build-android.sh writes
parlor.apk and parlor.json, which names the version), signed-in people get it and its version and size, and the app asks
/api/app/android for the newest version to offer an update."""
import hashlib
import unittest

import yeerr_test_env as env
from yeerr_test_env import signed_in

import core

APK = b"PK\x03\x04" + bytes(range(256)) * 40  # not a real APK: the route only serves the bytes


class AndroidDownload(unittest.TestCase):
    def setUp(self):
        self.dir = core.DATA / "apps"
        self.dir.mkdir(exist_ok=True)
        self.c = signed_in("dl-user")
        for f in self.dir.iterdir():
            f.unlink()

    def build(self, meta=None):
        (self.dir / "parlor.apk").write_bytes(APK)
        if meta is not None:
            (self.dir / "parlor.json").write_text(meta)

    def test_it_says_the_newest_version_and_its_size(self):
        self.build('{"version": "2026.12.07-abc1234", "code": 1796600000}')
        r = self.c.get("/api/app/android")
        self.assertEqual(r.status_code, 200, r.text)
        got = r.json()
        self.assertEqual((got["version"], got["code"], got["size"]), ("2026.12.07-abc1234", 1796600000, len(APK)))
        self.assertEqual(got["sha256"], hashlib.sha256(APK).hexdigest())
        self.assertEqual(got["url"], "/api/app/android.apk")

    def test_with_no_json_beside_it_the_apks_own_date_is_its_version(self):
        self.build()
        got = self.c.get("/api/app/android").json()
        self.assertEqual(got["size"], len(APK))
        self.assertGreater(got["code"], 1_700_000_000)
        self.assertTrue(got["version"])

    def test_a_damaged_json_doesnt_break_the_page(self):
        self.build("{not json")
        self.assertEqual(self.c.get("/api/app/android").status_code, 200)
        self.build('["a list"]')
        self.assertEqual(self.c.get("/api/app/android").status_code, 200)

    def test_it_serves_the_file_whole(self):
        self.build('{"version": "1", "code": 5}')
        r = self.c.get("/api/app/android.apk")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content, APK)
        self.assertEqual(r.headers["content-type"], "application/vnd.android.package-archive")
        self.assertIn("parlor.apk", r.headers["content-disposition"])

    def test_nobody_signed_out_gets_either(self):
        self.build('{"version": "1", "code": 5}')
        out = env.client()
        self.assertEqual(out.get("/api/app/android").status_code, 401)
        self.assertEqual(out.get("/api/app/android.apk").status_code, 401)

    def test_no_build_is_a_404_that_says_how(self):
        for path in ("/api/app/android", "/api/app/android.apk"):
            r = self.c.get(path)
            self.assertEqual(r.status_code, 404, path)
            self.assertIn("build-android", r.json()["detail"])

    def test_a_folder_in_its_place_is_not_a_build(self):
        (self.dir / "parlor.apk").mkdir()
        self.assertEqual(self.c.get("/api/app/android").status_code, 404)
        (self.dir / "parlor.apk").rmdir()


if __name__ == "__main__":
    unittest.main()
