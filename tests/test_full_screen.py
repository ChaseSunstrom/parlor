"""Full screen shows the whole picture on every shape of screen: a 16:9 film on a long phone lost its lower fifth, since the box's
one row grew to the film's own height. Measured in a browser on a phone, a tablet and a TV; this keeps the rules that made it right."""
import re
import unittest
from pathlib import Path

STATIC = Path(__file__).resolve().parents[1] / "app" / "static"


def rule(css, selector):
    return " ".join(re.findall(re.escape(selector) + r" \{([^}]*)\}", css))


class FullScreen(unittest.TestCase):
    def test_the_row_is_as_high_as_the_screen_not_as_the_film(self):
        css = (STATIC / "css" / "player.css").read_text(encoding="utf-8")
        box = rule(css, ".player:fullscreen")
        self.assertIn("display: grid", box)
        self.assertIn("grid-template: minmax(0, 1fr) / minmax(0, 1fr)", box)
        self.assertIn("object-fit: contain", rule(css, ".player video"))
        self.assertIn("object-fit: cover", rule(css, ".player.fill:fullscreen video"))

    def test_a_pinch_is_no_double_tap(self):
        core = (STATIC / "js" / "core.js").read_text(encoding="utf-8")
        tap = core[core.index("function doubleTap"):core.index("/* ---------- building blocks")]
        self.assertIn("if (!e.isPrimary)", tap)


if __name__ == "__main__":
    unittest.main()
