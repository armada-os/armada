#!/usr/bin/env python3
import json
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.modules.setdefault("websocket", types.ModuleType("websocket"))
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "system_files/usr/lib/armada"))
import armada_steam_ui as steam_ui  # noqa: E402


class SteamUiTest(unittest.TestCase):
    def test_every_failed_attempt_closes_its_connection(self):
        for result, error in (({"description": "gone"}, RuntimeError), ({"value": "not ready"}, steam_ui.NotReady)):
            steam = Mock()
            steam.recv.return_value = json.dumps({"id": 1, "result": {"result": result}})
            page = {"title": "SharedJSContext", "url": "https://steamloopback.host/", "webSocketDebuggerUrl": "steam"}
            with patch.object(steam_ui.websocket, "create_connection", return_value=steam, create=True):
                with self.assertRaises(error):
                    next(steam_ui.states([page], "armadaTest", "watched"))
            steam.shutdown.assert_called_once_with()

    def test_steam_is_asked_without_a_known_state_first(self):
        steam = Mock()
        steam.recv.side_effect = [json.dumps({"method": "Other.event"})] + [
            json.dumps({"id": n, "result": {"result": {"value": "starting"}}}) for n in (1, 2)]
        pages = [
            {"title": "SharedJSContext", "url": url, "webSocketDebuggerUrl": url}
            for url in ("https://example.com/", "https://steamloopback.host/index.html")
        ] + [{"title": "Steam", "url": "https://steamloopback.host/index.html", "webSocketDebuggerUrl": "window"}]
        with patch.object(steam_ui.websocket, "create_connection", return_value=steam, create=True) as create:
            states = steam_ui.states(pages, "armadaTest", "watched")
            next(states)
            next(states)
        create.assert_called_once_with(pages[1]["webSocketDebuggerUrl"], timeout=5, suppress_origin=True)
        steam.settimeout.assert_called_once_with(None)
        asked = [json.loads(call.args[0])["params"]["expression"] for call in steam.send.call_args_list]
        self.assertTrue(asked[0].startswith("window.armadaTest = "))
        self.assertTrue(asked[0].endswith("(watched, null)"))
        self.assertTrue(asked[1].endswith('(watched, "starting")'))


if __name__ == "__main__":
    unittest.main()
