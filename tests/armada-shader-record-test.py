#!/usr/bin/env python3
"""Recording pipelines with Steam's Fossilize layer, and what makes a game stale."""
import os
import sys
import unittest

from shader_fixture import APPID, LIB, Fixture


class RecordTest(Fixture):
    def setUp(self):
        super().setUp()
        self.filters = self.home / ".local/share/Steam/fossilize_engine_filters.json"
        self.filters.parent.mkdir(parents=True, exist_ok=True)
        self.filters.write_text("{}")

    def record(self, env, settings=None):
        sys.path.insert(0, str(LIB))
        self.addCleanup(sys.path.remove, str(LIB))
        import armada_shader_launch
        settings = {"precompileShaders": True} if settings is None else settings
        armada_shader_launch.record(settings, APPID, env, str(self.home))
        return env

    def test_records_into_the_games_shader_folder_when_steam_does_not(self):
        shader = self.work / "library2/steamapps/shadercache" / APPID
        env = self.record({"STEAM_COMPAT_SHADER_PATH": str(shader)})
        self.assertEqual(env["ENABLE_VK_LAYER_VALVE_steam_fossilize_1"], "1")
        self.assertEqual(env["STEAM_FOSSILIZE_DUMP_PATH"],
                         str(shader / "fozpipelinesv6/steamapprun_pipeline_cache"))
        self.assertTrue((shader / "fozpipelinesv6").is_dir())

    def test_falls_back_to_the_steam_folder(self):
        env = self.record({})
        self.assertEqual(env["STEAM_FOSSILIZE_DUMP_PATH"],
                         str(self.cache() / "fozpipelinesv6/steamapprun_pipeline_cache"))

    def test_hands_the_layer_steams_engine_filter(self):
        self.assertEqual(self.record({})["FOSSILIZE_APPLICATION_INFO_FILTER_PATH"], str(self.filters))

    def test_does_not_record_without_the_filter(self):
        self.filters.unlink()
        self.assertEqual(self.record({}), {})

    def test_leaves_steams_own_recording_alone(self):
        env = self.record({"STEAM_FOSSILIZE_DUMP_PATH": "/steam/own"})
        self.assertEqual(env, {"STEAM_FOSSILIZE_DUMP_PATH": "/steam/own"})

    def test_does_nothing_when_turned_off(self):
        self.assertEqual(self.record({}, {"precompileShaders": False}), {})
        self.assertFalse((self.cache() / "fozpipelinesv6").exists())

    def test_the_first_recording_makes_the_game_stale_but_more_do_not(self):
        state, _, policy = self.modules()
        settings, libraries = {"precompileShaders": True}, [self.steam]
        before = policy.signature(settings, APPID, libraries, str(self.home))
        bucket = self.cache() / "fozpipelinesv6/steamapprun_pipeline_cache.eb3c3503f5dca012"
        bucket.mkdir(parents=True)
        (bucket / "TOUCH").write_text("")
        self.assertEqual(policy.signature(settings, APPID, libraries, str(self.home)), before)
        recording = bucket / "steamapprun_pipeline_cache.d6210e478515723b.1.foz"
        recording.write_bytes(b"a")
        first = policy.signature(settings, APPID, libraries, str(self.home))
        self.assertNotEqual(first, before)
        recording.write_bytes(b"ab")
        (bucket / "steamapprun_pipeline_cache.d6210e478515723b.2.foz").write_bytes(b"c")
        self.assertEqual(policy.signature(settings, APPID, libraries, str(self.home)), first)


    def test_a_non_steam_shortcut_is_not_recorded(self):
        (self.steam / "steamapps" / f"appmanifest_{APPID}.acf").unlink()
        self.assertEqual(self.record({}), {})

    def test_a_new_download_proton_build_or_compiler_makes_the_game_stale(self):
        state, _, policy = self.modules()
        settings = {"precompileShaders": True}
        apps = self.steam / "steamapps"
        os.environ["ARMADA_SCSKILLER"] = str(self.scskiller)
        self.addCleanup(os.environ.pop, "ARMADA_SCSKILLER")
        changes = (
            (apps / "shadercache" / APPID / "fozpipelinesv6/steam_pipeline_cache.foz", "pipelines"),
            (apps / "compatdata" / APPID / "config_info", "proton-11"),
            (apps / f"appmanifest_{APPID}.acf", '\t"buildid"\t\t"8"\n'),
            (self.scskiller.parent / "SCSKiller.Core.dll", "a new build"),
        )
        for path, content in changes:
            before = policy.signature(settings, APPID, [self.steam], str(self.home))
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
            self.assertNotEqual(policy.signature(settings, APPID, [self.steam], str(self.home)), before, path)


if __name__ == "__main__":
    unittest.main()
