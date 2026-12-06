#!/usr/bin/env python3
"""Erasing the shader caches and measuring them."""
import json
import subprocess
import sys
import unittest

from shader_fixture import APPID, Fixture, wait_for


@unittest.skipUnless(sys.platform == "linux", "needs Linux")
class EraseTest(Fixture):
    def setUp(self):
        super().setUp()
        for appid in (APPID, "99"):
            base = self.cache(appid)
            (base / "mesa_shader_cache_sf").mkdir(parents=True)
            (base / "mesa_shader_cache_sf/entry").write_bytes(b"x" * 1000)
            (base / "DXVK_state_cache").mkdir()
            (base / "DXVK_state_cache/a.dxvk-cache").write_bytes(b"x" * 10)
            (base / "fozpipelinesv6").mkdir()
            (base / "fozpipelinesv6/steam_pipeline_cache.foz").write_bytes(b"keep")
            (base / "fex-emu/DiskCache").mkdir(parents=True)
            (base / "fex-emu/DiskCache/RWCacheDB.foz").write_bytes(b"x" * 100)
            record = self.home / ".local/share/SCSKiller/games" / f"steam_{appid}"
            record.mkdir(parents=True)
            (record / "state.json").write_text("{}")
        self.stamp().parent.mkdir(parents=True, exist_ok=True)
        self.stamp().write_text("old")
        self.stamp().with_name("99").write_text("old")
        self.start_daemon()

    def test_erases_one_game_and_keeps_steams_data(self):
        self.assertEqual(self.ask(op="erase", appid=APPID), {"ok": True, "reason": None, "freed": 1012})
        self.assertFalse((self.cache() / "mesa_shader_cache_sf").exists())
        self.assertFalse((self.cache() / "DXVK_state_cache").exists())
        self.assertTrue((self.cache() / "fozpipelinesv6/steam_pipeline_cache.foz").exists())
        self.assertTrue((self.cache() / "fex-emu/DiskCache/RWCacheDB.foz").exists())
        self.assertFalse(self.stamp().exists())
        self.assertFalse((self.home / ".local/share/SCSKiller/games" / f"steam_{APPID}").exists())
        self.assertTrue((self.cache("99") / "mesa_shader_cache_sf").exists())
        self.assertTrue(self.stamp().with_name("99").exists())

    def test_reports_what_erasing_would_free(self):
        self.assertEqual(self.ask(op="size", appid=APPID), {"bytes": 1012})
        self.assertEqual(self.ask(op="size"), {"bytes": 2024})
        self.assertTrue((self.cache() / "mesa_shader_cache_sf").exists())

    def test_erases_every_game(self):
        self.assertEqual(self.ask(op="erase")["freed"], 2024)
        for appid in (APPID, "99"):
            self.assertFalse((self.cache(appid) / "mesa_shader_cache_sf").exists())
            self.assertTrue((self.cache(appid) / "fozpipelinesv6").exists())
        self.assertFalse(self.stamp().with_name("99").exists())

    def test_erasing_every_game_leaves_games_armada_does_not_compile(self):
        other = self.cache("55") / "mesa_shader_cache_sf"
        other.mkdir(parents=True)
        (other / "entry").write_bytes(b"x")
        self.ask(op="erase")
        self.assertTrue(other.exists())

    def test_a_cache_folder_the_user_chose_loses_only_mesas_caches(self):
        state, _, _ = self.modules()
        chosen = self.work / "user-cache"
        (chosen / "mesa_shader_cache_sf/x").mkdir(parents=True)
        (chosen / "mesa_shader_cache_sf/x/entry").write_bytes(b"x")
        (chosen / "notes.txt").write_text("mine")
        state.remember_cache(str(self.home), APPID, str(chosen))
        self.ask(op="erase", appid=APPID)
        self.assertFalse((chosen / "mesa_shader_cache_sf").exists())
        self.assertTrue((chosen / "notes.txt").exists())
        self.assertFalse((self.cache() / "mesa_shader_cache_sf").exists())

    def test_refuses_while_a_game_runs(self):
        self.process("7", "reaper", "/s/reaper SteamLaunch AppId=1")
        self.assertEqual(self.ask(op="erase", appid=APPID),
                         {"ok": False, "reason": "running", "freed": 0})
        self.assertTrue((self.cache() / "mesa_shader_cache_sf").exists())

    def test_refuses_while_the_game_compiles(self):
        marker = self.work / "started"
        self.fake("print('steam-step compile', flush=True)\n"
                  f"open({str(marker)!r}, 'w').close()\ntime.sleep(60)\n")
        command, environment = self.launch_command()
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE, text=True)
        self.addCleanup(process.kill)
        self.assertTrue(wait_for(marker.exists, 20))
        self.assertEqual(self.ask(op="erase", appid=APPID)["reason"], "compiling")
        self.assertTrue((self.cache() / "mesa_shader_cache_sf").exists())


if __name__ == "__main__":
    unittest.main()
