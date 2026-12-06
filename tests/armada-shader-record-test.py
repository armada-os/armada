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

    def test_a_game_on_another_library_uses_and_needs_that_librarys_cache(self):
        state, library, policy = self.modules()
        other = self.work / "sdcard"
        (other / "steamapps").mkdir(parents=True)
        (self.steam / "steamapps" / f"appmanifest_{APPID}.acf").rename(
            other / "steamapps" / f"appmanifest_{APPID}.acf")
        (self.steam / "steamapps/libraryfolders.vdf").write_text(f'\t"path"\t\t"{other}"\n')
        cache = policy.game_cache(str(self.home), APPID)
        self.assertEqual(cache, other / "steamapps/shadercache" / APPID)
        state.write_stamp(str(self.home), APPID, "inputs", state.COMPILED)
        built = self.cache() / "mesa_shader_cache_sf/x"
        built.mkdir(parents=True)
        (built / "entry").write_text("x")
        self.assertFalse(policy.is_current(str(self.home), APPID, "inputs", cache))
        self.assertTrue(policy.is_current(str(self.home), APPID, "inputs", self.cache()))
        # Steam's ARM64 client keeps such a game's download in its own folder
        settings = {"precompileShaders": True}
        libraries = library.libraries(self.steam)
        before = policy.signature(settings, APPID, libraries, str(self.home))
        download = self.cache() / "fozpipelinesv6/steam_pipeline_cache.foz"
        download.parent.mkdir(parents=True)
        download.write_bytes(b"pipelines")
        self.assertNotEqual(policy.signature(settings, APPID, libraries, str(self.home)), before)

    def proton(self, timestamp="1.0"):
        lib = self.work / "proton/files/lib"
        (self.steam / "steamapps/compatdata" / APPID).mkdir(parents=True, exist_ok=True)
        (self.steam / "steamapps/compatdata" / APPID / "config_info").write_text(
            f"11.0-100\n/fonts/\n{lib}/\n{timestamp}\n")
        return lib

    def test_only_a_new_dxvk_or_vkd3d_proton_counts_from_a_proton_update(self):
        _, _, policy = self.modules()
        settings = {"precompileShaders": True}
        lib = self.proton()
        for name in ("dxvk/x86_64-windows/d3d11.dll", "vkd3d-proton/x86_64-windows/d3d12.dll"):
            (lib / "wine" / name).parent.mkdir(parents=True)
            (lib / "wine" / name).write_bytes(b"v1")
        before = policy.signature(settings, APPID, [self.steam], str(self.home))
        self.proton(timestamp="2.0")
        (lib / "wine/other.dll").write_bytes(b"wine")
        self.assertEqual(policy.signature(settings, APPID, [self.steam], str(self.home)), before)
        (lib / "wine/vkd3d-proton/x86_64-windows/d3d12.dll").write_bytes(b"v2.1")
        self.assertNotEqual(policy.signature(settings, APPID, [self.steam], str(self.home)), before)

    def test_a_new_valve_download_waits_for_idle_when_idle_compiles_are_on(self):
        _, _, policy = self.modules()
        settings = {"precompileShaders": True}
        download = self.cache() / "fozpipelinesv6/steam_pipeline_cache.foz"
        download.parent.mkdir(parents=True)
        for background, launch_changes in ((True, False), (False, True)):
            tweaks = {"global": {"backgroundShaders": background}}
            download.write_bytes(b"a")
            full, launch = policy.inputs(tweaks, settings, APPID, [self.steam], str(self.home))
            download.write_bytes(b"ab")
            full2, launch2 = policy.inputs(tweaks, settings, APPID, [self.steam], str(self.home))
            self.assertNotEqual(full, full2)
            self.assertEqual(launch != launch2, launch_changes, background)


if __name__ == "__main__":
    unittest.main()
