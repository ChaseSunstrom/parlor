"""The browser tests run side by side (several checkouts on one machine): each takes a free port for its server and drives a browser of its own."""
import re
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent


class Ports(unittest.TestCase):
    def test_no_fixed_port(self):
        for f in sorted(HERE.glob("*.py")):
            text = f.read_text()
            with self.subTest(f.name):
                self.assertIsNone(re.search(r"remote-debugging-port=[1-9]", text), "a DevTools port with a number is another run's browser")
                self.assertIsNone(re.search(r"uvicorn\.(?:run|Config)\([^\n]*port=[1-9]", text), "a server's port is a free one: 0, or one asked for")
                self.assertIsNone(re.search(r"connect_over_cdp\([^)\n]*:\d{4}", text), "only a browser this test started")


if __name__ == "__main__":
    unittest.main()
