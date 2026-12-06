#!/usr/bin/env python3
"""What armada-shaderd remembers about each game's compiles, and how a compile's end is named."""
import os
import unittest

from shader_fixture import APPID, Fixture


class SettleTest(Fixture):
    def setUp(self):
        super().setUp()
        self.state = self.module("armada_shader_state")

    def settle(self, outcome, has_cache=True):
        return self.state.settle(self.home, APPID, "inputs", outcome, has_cache)

    def test_a_compile_that_left_a_cache_is_compiled(self):
        self.assertEqual(self.settle("compiled"), "compiled")
        self.assertEqual(self.state.read_stamp(self.home, APPID), ("inputs", "compiled", "inputs"))

    def test_the_stamp_keeps_the_part_a_launch_waits_for(self):
        self.state.settle(self.home, APPID, "inputs", "compiled", True, "launch")
        self.assertEqual(self.state.read_stamp(self.home, APPID).launch, "launch")
        self.assertEqual([p.name for p in self.state.root(self.home).iterdir() if p.name.endswith(".tmp")], [])

    def test_a_compile_that_left_no_cache_has_nothing_to_compile(self):
        self.assertEqual(self.settle("compiled", has_cache=False), "cannot")

    def test_a_game_scskiller_cannot_compile_is_left_until_it_changes(self):
        self.assertEqual(self.settle("cannot"), "cannot")

    def test_failures_are_counted_until_the_game_is_given_up(self):
        self.assertEqual([self.settle("failed"), self.settle("stalled"), self.settle("failed")],
                         [None, None, "failed"])
        self.assertEqual(self.state.read_stamp(self.home, APPID).outcome, "failed")

    def test_stalls_count_only_where_asked(self):
        for _ in range(3):
            self.assertIsNone(self.state.settle(self.home, APPID, "inputs", "stalled", True, None, ("failed",)))
        self.assertIsNone(self.state.read_stamp(self.home, APPID))

    def test_a_compile_that_never_ended_counts_as_a_failure_once(self):
        self.state.begin_attempt(self.home, APPID, "inputs")
        self.assertTrue(self.state.crashed(self.home, APPID, "inputs"))
        self.assertFalse(self.state.crashed(self.home, APPID, "inputs"))
        for _ in range(2):
            self.state.begin_attempt(self.home, APPID, "inputs")
            self.state.crashed(self.home, APPID, "inputs", "launch")
        self.assertEqual(self.state.read_stamp(self.home, APPID), ("inputs", "failed", "launch"))

    def test_the_launchs_cache_folder_is_remembered_and_forgotten(self):
        self.state.remember_cache(self.home, APPID, "/games/shadercache/" + APPID)
        self.assertEqual(self.state.read_cache(self.home, APPID), "/games/shadercache/" + APPID)
        self.state.forget(self.home, APPID)
        self.assertIsNone(self.state.read_cache(self.home, APPID))

    def test_a_stopped_compile_decides_nothing_and_ends_its_attempt(self):
        self.state.begin_attempt(self.home, APPID, "inputs")
        self.assertIsNone(self.settle("skipped"))
        self.assertIsNone(self.state.read_stamp(self.home, APPID))
        self.assertFalse(self.state.take_attempt(self.home, APPID, "inputs"))

    def test_the_old_folder_is_kept_under_the_new_name(self):
        old = self.home / ".local/share/armada/shader-step"
        old.mkdir(parents=True)
        (old / APPID).write_text("inputs\ncompiled\n")
        (old / "run").mkdir()
        (old / "run/1.lock").write_text("")
        self.state.migrate(self.home)
        self.assertEqual(self.state.read_stamp(self.home, APPID)[:2], ("inputs", "compiled"))
        self.assertFalse(old.exists())
        self.assertEqual(list(self.state.state_dir(self.home).iterdir()), [])


class OutcomeTest(Fixture):
    def test_each_end_has_the_protocols_name(self):
        compiler = self.module("armada_shader_compiler")
        protocol = self.module("armada_shaderd_protocol")
        Result = compiler.Result
        cases = {
            Result("exit", None, compiler.COMPILED, True): "compiled",
            Result("exit", None, compiler.CURRENT, False): "compiled",
            Result("exit", None, compiler.CANNOT, False): "cannot",
            Result("exit", None, 1, True): "failed",
            Result("space", None, None, True): "space",
            Result("stall", None, None, True): "stalled",
            Result("requested", "skipped", None, True): "skipped",
        }
        for result, name in cases.items():
            self.assertEqual(compiler.outcome(result), name)
            self.assertIn(name, protocol.OUTCOMES)


class ThreadsTest(Fixture):
    def test_background_compiles_use_fewer_cores_than_a_launch(self):
        config = self.module("armada_shader_config")
        cores = os.cpu_count() or 4
        self.assertEqual(config.compile_threads(False), max(1, cores // 2))
        self.assertEqual(config.compile_threads(True), max(1, cores // 4))


class EnvironmentTest(Fixture):
    def test_the_compile_takes_none_of_the_games_own_settings(self):
        compiler = self.module("armada_shader_compiler")
        env = {"PATH": "/bin", "HOME": "/h", "LD_PRELOAD": "x", "STEAM_COMPAT_DATA_PATH": "x",
               "ENABLE_VK_LAYER_VALVE_steam_fossilize_1": "1", "FOSSILIZE_DUMP_PATH": "x",
               "DXVK_HUD": "1", "WINEDEBUG": "-all", "SteamAppId": APPID}
        self.assertEqual(compiler.compile_environment(env), {"PATH": "/bin", "HOME": "/h"})


if __name__ == "__main__":
    unittest.main()
