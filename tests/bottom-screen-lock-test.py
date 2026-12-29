#!/usr/bin/env python3
import importlib.machinery
import importlib.util
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "system_files/usr/libexec/armada/bottom-screen-lock"
sys.modules.setdefault("websocket", types.ModuleType("websocket"))
sys.dont_write_bytecode = True
LOADER = importlib.machinery.SourceFileLoader("bottom_screen_lock", str(PATH))
lock = importlib.util.module_from_spec(importlib.util.spec_from_loader("bottom_screen_lock", LOADER))
LOADER.exec_module(lock)


class Done(BaseException):
    pass


class BottomScreenLockTest(unittest.TestCase):
    def run_lock(self, *connections, in_use=False, shown=(True,)):
        """Run against connections that each report these states and then fail."""
        written = []

        def steam_pages():
            if not remaining:
                raise Done
            return [{"type": "page"}] * (2 if windows.pop(0) else 1) + [{"type": "worker"}]

        def lock_states(_pages):
            states = remaining.pop(0)
            if states == "not ready":
                raise lock.NotReady
            yield from states
            raise ConnectionError

        remaining = list(connections)
        windows = [*shown, *shown[-1:] * len(remaining)]
        with tempfile.TemporaryDirectory() as directory:
            record = Path(directory) / "armada/steam-lock"
            if in_use:
                record.parent.mkdir()
                record.touch()
            with (
                patch.object(lock, "LOCK_IN_USE", record),
                patch.object(lock, "lock_states", lock_states),
                patch.object(lock, "steam_pages", steam_pages),
                patch.object(lock, "set_locked", written.append),
                patch.object(lock.time, "sleep"),
                patch("builtins.print") as log,
                self.assertRaises(Done),
            ):
                lock.main()
            return written, record.exists(), [call.args[0] for call in log.call_args_list]

    def test_lock_off_stays_open_through_reloads(self):
        written, in_use, _ = self.run_lock(["lock off"], [], ["lock off"], shown=(False,))
        self.assertEqual(set(written), {False})
        self.assertFalse(in_use)

    def test_lock_in_use_starts_locked_and_locks_when_steam_goes(self):
        written, in_use, _ = self.run_lock([], ["locked", "unlocked"], [], in_use=True, shown=(False,))
        self.assertEqual(written, [True, True, False, True])
        self.assertTrue(in_use)

    def test_turning_the_lock_on_is_remembered(self):
        written, in_use, _ = self.run_lock(["lock off", "unlocked"], [], shown=(False,))
        self.assertEqual(written, [False, False, False, True])
        self.assertTrue(in_use)

    def test_turning_the_lock_off_is_remembered(self):
        written, in_use, _ = self.run_lock(["unlocked", "lock off"], [], in_use=True)
        self.assertEqual(written, [True, False, False])
        self.assertFalse(in_use)

    def test_desktop_prompt_locks_without_counting_as_in_use(self):
        written, in_use, _ = self.run_lock(["lock off", "prompt"], [])
        self.assertEqual(written, [False, False, True, False])
        self.assertFalse(in_use)

    def test_unreadable_lock_opens_once_steam_is_shown(self):
        written, in_use, log = self.run_lock([], [], [], in_use=True, shown=(False, True))
        self.assertEqual(written, [True, False])
        self.assertTrue(in_use)
        self.assertEqual(len(log), 2)
        self.assertIn("can't be read", log[1])

    def test_a_starting_steam_does_not_open(self):
        written, _, _ = self.run_lock("not ready", "not ready", ["locked"], in_use=True)
        self.assertEqual(written, [True, True])

    def test_every_failed_attempt_closes_its_connection(self):
        for result, error in (({"description": "gone"}, RuntimeError), ({"value": "not ready"}, lock.NotReady)):
            steam = Mock()
            steam.recv.return_value = json.dumps({"id": 1, "result": {"result": result}})
            page = {"title": "SharedJSContext", "url": "https://steamloopback.host/", "webSocketDebuggerUrl": "steam"}
            with patch.object(lock.websocket, "create_connection", return_value=steam, create=True):
                with self.assertRaises(error):
                    next(lock.lock_states([page]))
            steam.shutdown.assert_called_once_with()

    def test_steam_is_asked_without_a_known_state_first(self):
        steam = Mock()
        steam.recv.side_effect = [json.dumps({"id": n, "result": {"result": {"value": "starting"}}}) for n in (1, 2)]
        pages = [
            {"title": "SharedJSContext", "url": url, "webSocketDebuggerUrl": url}
            for url in ("https://example.com/", "https://steamloopback.host/index.html")
        ]
        with patch.object(lock.websocket, "create_connection", return_value=steam, create=True) as create:
            states = lock.lock_states(pages)
            next(states)
            next(states)
        create.assert_called_once_with(pages[1]["webSocketDebuggerUrl"], timeout=5, suppress_origin=True)
        steam.settimeout.assert_called_once_with(None)
        asked = [json.loads(call.args[0])["params"]["expression"] for call in steam.send.call_args_list]
        self.assertTrue(asked[0].endswith("(null)"))
        self.assertTrue(asked[1].endswith('("starting")'))

    def test_reload_behind_old_windows_stays_locked(self):
        written, _, _ = self.run_lock(["unlocked"], [], [], in_use=True)
        self.assertEqual(written, [True, False, True])

    def test_unwritable_record_keeps_the_lock_working(self):
        with patch.object(Path, "touch", side_effect=OSError):
            written, _, _ = self.run_lock(["locked"], [], shown=(False,))
        self.assertEqual(written, [False, True])

    def test_another_program_on_the_port_does_not_open(self):
        with patch.object(lock, "steam_pages", side_effect=[{"error": 404, "message": "no"}, Done]):
            with patch.object(lock, "set_locked") as set_locked, patch.object(Path, "exists", lambda _: True):
                with patch.object(lock.time, "sleep"), patch("builtins.print"), self.assertRaises(Done):
                    lock.main()
        set_locked.assert_called_once_with(True)


if __name__ == "__main__":
    unittest.main()
