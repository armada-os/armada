#!/usr/bin/env python3
"""Armada Proton: the game behind Easy Anti-Cheat's launcher (eac.py)."""

import os
import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packages/armada-proton/game-fixes"))
import eac  # noqa: E402

# Armored Core VI's, shortened: a byte order mark and a trailing comma.
AC6_SETTINGS = ('\ufeff{\n\t"title"\t: "ARMORED CORE VI",\n\t"executable"\t: "armoredcore6.exe",\n'
                '\t"wait_for_game_process_exit"\t: "false",\n}\n')


class Game(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        self.launcher = self.put("start_protected_game.exe")

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, rel, data=b"MZ"):
        path = os.path.join(self.dir, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data.encode("utf-8") if isinstance(data, str) else data)
        return path

    def settings(self, executable, name="settings.json"):
        self.put("EasyAntiCheat/" + name, '{"executable": "%s"}' % executable.replace("\\", "\\\\"))

    def refused(self, args=()):
        with self.assertRaises(ValueError) as caught:
            eac.game(self.launcher, list(args))
        return str(caught.exception)

    def test_armored_core_6(self):
        game = self.put("armoredcore6.exe")
        self.put("EasyAntiCheat/settings.json", AC6_SETTINGS)
        self.assertEqual(eac.game(self.launcher, ["-a", "b"]), (game, ["-a", "b"]))

    def test_subfolder_and_case(self):
        game = self.put("Binaries/Win64/Game-Win64-Shipping.exe")
        self.put("easyanticheat/Settings.json", '{"executable": "binaries\\\\win64\\\\game-win64-shipping.exe"}')
        self.assertEqual(eac.game(self.launcher, []), (game, []))

    def test_settings_option(self):
        self.put("game.exe")
        dx12 = self.put("game_dx12.exe")
        self.settings("game.exe")
        self.settings("game_dx12.exe", "Settings_DX12.json")
        args = ["-x", "-AntiCheat_Settings=settings_dx12.json", "-y"]
        self.assertEqual(eac.game(self.launcher, args), (dx12, ["-x", "-y"]))
        self.assertIn("missing.json not found", self.refused(["-anticheat_settings=missing.json"]))

    def test_strict_json_is_not_rewritten(self):
        game = self.put("a,] b.exe")
        self.settings("a,] b.exe")
        self.assertEqual(eac.game(self.launcher, []), (game, []))

    def test_no_settings(self):
        self.assertIn("no EasyAntiCheat folder", self.refused())
        os.makedirs(os.path.join(self.dir, "EasyAntiCheat"))
        self.assertIn("settings.json not found", self.refused())

    def test_unusable_settings(self):
        self.launcher = self.put("Game/start_protected_game.exe")
        self.put("other.exe")
        self.put("Game/sub/x.exe")
        for text in ("{not json", "[1, 2]", '{"executable": 3}', '{"executable": ""}',
                     '{"executable": "gone.exe"}', '{"executable": "sub"}',
                     '{"executable": "../other.exe"}', '{"executable": "C:\\\\other.exe"}',
                     '{"executable": "/etc/passwd"}', '{"executable": "\\\\other.exe"}',
                     '{"executable": "start_protected_game.exe"}'):
            self.put("Game/EasyAntiCheat/settings.json", text)
            with self.assertRaises(ValueError, msg=text):
                eac.game(self.launcher, [])

    def test_link_out_of_the_folder_is_refused(self):
        self.launcher = self.put("Game/start_protected_game.exe")
        os.symlink(self.put("other.exe"), os.path.join(self.dir, "Game", "game.exe"))
        self.put("Game/EasyAntiCheat/settings.json", '{"executable": "game.exe"}')
        with self.assertRaises(ValueError):
            eac.game(self.launcher, [])


if __name__ == "__main__":
    unittest.main()
