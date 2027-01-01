#!/usr/bin/env python3
import importlib.machinery
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "system_files/usr/libexec/armada/edge-swipes"
sys.modules.setdefault("websocket", types.ModuleType("websocket"))
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "system_files/usr/lib/armada"))
import armada_steam_ui  # noqa: E402,F401  Imported first so the installed copy does not win.

LOADER = importlib.machinery.SourceFileLoader("edge_swipes", str(PATH))
swipes = importlib.util.module_from_spec(importlib.util.spec_from_loader("edge_swipes", LOADER))
LOADER.exec_module(swipes)


class Done(BaseException):
    pass


class EdgeSwipesTest(unittest.TestCase):
    def run_swipes(self, *connections):
        """Run against connections that each report these states and then fail."""
        written = []

        def pages():
            if not remaining:
                raise Done
            return []

        def states(_pages, name, watched):
            asked.add((name, watched))
            yield from remaining.pop(0)
            raise ConnectionError

        asked = set()
        remaining = list(connections)
        with (
            patch.object(swipes.steam_ui, "pages", pages),
            patch.object(swipes.steam_ui, "states", states),
            patch.object(swipes, "set_open", written.append),
            patch.object(swipes.time, "sleep"),
            patch("builtins.print") as log,
            self.assertRaises(Done),
        ):
            swipes.main()
        self.assertEqual(asked, {("armadaEdgeSwipes", swipes.SIDE_MENU)})
        return written, len(log.call_args_list)

    def test_gamescope_follows_the_menu(self):
        written, _ = self.run_swipes(["closed", "open", "closed"])
        self.assertEqual(written, [False, False, True, False])

    def test_losing_steam_with_a_menu_open_turns_swipes_back_on(self):
        written, _ = self.run_swipes(["closed", "open"], [], ["closed"])
        self.assertEqual(written, [False, False, True, False, False])

    def test_a_steam_that_can_not_be_asked_is_logged_once(self):
        written, logged = self.run_swipes([], [], [])
        self.assertEqual(written, [False])
        self.assertEqual(logged, 1)


if __name__ == "__main__":
    unittest.main()
