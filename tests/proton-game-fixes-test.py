#!/usr/bin/env python3
"""Armada Proton game fixes: the matcher and the shipped fixes."""

import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
HOME = ROOT / "packages/armada-proton/game-fixes"
FIXES = HOME / "fixes"
sys.path.insert(0, str(HOME))
import game_fixes as gf  # noqa: E402
import launcher2k  # noqa: E402
import prereqs  # noqa: E402


def fix(**over):
    base = {"id": "test-fix", "title": "Test", "why": "Because", "when": {"game.steam_appid": ["100"]},
            "change": {"env": {"VKD3D_FEATURE_LEVEL": "12_0"}}}
    base.update(over)
    return gf.validate(base)


class FakeLaunch(gf.Launch):
    def __init__(self, env=None, argv=None, facts=None, files=None):
        self.env = env or {}
        self.argv = argv or []
        self.facts = dict(facts or {})
        self._files = files if files is not None else []
        self._scanned = True


def statuses(fixes, launch, args=()):
    return {f["id"]: s for f, s, _ in gf.plan(fixes, launch, list(args))}


class Validate(unittest.TestCase):
    def test_rejects(self):
        bad = [
            {"unknown": 1},
            {"id": "Bad Id"},
            {"when": {"tool.name": ["armada"]}},
            {"when": {"device.gpu": ["adreno-740"]}},
            {"when": {"game.steam_appid": ["Hades"]}},
            {"when": {"game.steam_appid": ["1"], "device.gpu": ["adreno740"]}},
            {"when": {"program.name": ["*"]}},
            {"when": {"game.files": ["**/*"]}},
            {"change": {"dll": {"TabTip.exe": "d"}}},
            {"title": "bad\u0000"},
            {"change": {"env": {"LD_PRELOAD": "x"}}},
            {"change": {"env": {"VKD3D_FEATURE_LEVEL": 12}}},
            {"change": {"dll": {"x": "native"}}},
            {"change": {"fex": {"RootFS": "/"}}},
            {"change": {"program": "x.exe"}},
            {"when": {"game.files": ["[abc].dll"]}},
            {"when": {"game.files": ["a**b/x"]}},
            {"when": {"program.name": ["bin/x.exe"]}},
            {"change": {"args": [{"add": "-dx11"}]}},
            {"change": {"env": {"VKD3D_FEATURE_LEVEL": "12_0\u0000"}}},
            {"change": {"args": [{"add": ["-x\n"]}]}},
            {"change": {"env": []}},
            {"when": {"game.files": ["**"]}},
            {"title": "bad\ud800"},
            {"change": {"env": {"VKD3D_FEATURE_LEVEL": "12_0\udc80"}}},
            {"change": {"args": [{"add": ["-x\udc80"]}]}},
            {"change": {"dll": {"dxgi": []}}},
            {"change": {"dll": {"dxgi": None}}},
            {"change": {"env": {"TU_DEBUG": "x"}, "fex": {"Multiblock": "0"}}},
            {"change": {"install": ["vcrun2019"]}},
            {"change": {"install": []}},
            {"change": {"install": "webview2"}},
            {"change": {"install": ["webview2"], "env": {"TU_DEBUG": "x"}}},
        ]
        for over in bad:
            with self.subTest(over=over), self.assertRaises(gf.Invalid):
                fix(**over)

    def test_accepts_one_condition_as_list(self):
        self.assertEqual(fix()["when"], [{"game.steam_appid": ["100"]}])
        self.assertEqual(fix(**{"except": {"device.gpu": ["adreno-830"]}})["except_"], [{"device.gpu": ["adreno-830"]}])


class Patterns(unittest.TestCase):
    def check(self, pattern, path):
        return bool(gf._translate(pattern).match(path))

    def test_gitignore_rules(self):
        self.assertTrue(self.check("coreclr.dll", "coreclr.dll"))
        self.assertTrue(self.check("coreclr.dll", "data_sts2_windows_x86_64/coreclr.dll"))
        self.assertTrue(self.check("CoreCLR.DLL", "data/coreclr.dll"))
        self.assertFalse(self.check("bin/x.dll", "game/bin/x.dll"))
        self.assertTrue(self.check("bin/x.dll", "bin/x.dll"))
        self.assertTrue(self.check("**/d3d12/d3d12core.dll", "game/binaries/win64/d3d12/d3d12core.dll"))
        self.assertTrue(self.check("*_data/plugins/a.dll", "game_data/plugins/a.dll"))
        self.assertFalse(self.check("*_data/plugins/a.dll", "x/game_data/plugins/a.dll"))
        self.assertFalse(self.check("*.pck", "dir/a.pck.bak"))
        self.assertTrue(self.check("bin/**", "bin/a/b"))
        self.assertTrue(self.check("/coreclr.dll", "coreclr.dll"))
        self.assertFalse(self.check("/coreclr.dll", "tools/coreclr.dll"))


class Plan(unittest.TestCase):
    def test_match_and_fix_wins(self):
        f = fix()
        self.assertEqual(statuses([f], FakeLaunch(facts={"game.steam_appid": "100"})), {"test-fix": "applied"})
        self.assertEqual(statuses([f], FakeLaunch(facts={"game.steam_appid": "200"})), {})
        user = FakeLaunch(env={"VKD3D_FEATURE_LEVEL": "12_1"}, facts={"game.steam_appid": "100"})
        [(_, status, reason)] = gf.plan([f], user, [])
        self.assertEqual((status, reason), ("applied", "replacing VKD3D_FEATURE_LEVEL=12_1"))
        self.assertIn("replacing VKD3D_FEATURE_LEVEL=12_1", gf.line(f, status, reason))

    def test_unknown_fact_never_turns_on(self):
        gpu = fix(when={"game.steam_appid": ["100"], "device.gpu": ["adreno-740"]})
        self.assertEqual(statuses([gpu], FakeLaunch(facts={"game.steam_appid": "100"})), {})
        exc = fix(**{"except": [{"device.gpu": ["adreno-830"]}]})
        self.assertEqual(statuses([exc], FakeLaunch(facts={"game.steam_appid": "100"})), {})
        self.assertEqual(statuses([exc], FakeLaunch(facts={"game.steam_appid": "100", "device.gpu": "adreno-740"})),
                         {"test-fix": "applied"})

    def test_all_of_and_files(self):
        f = fix(when=[{"game.files": ["*.pck"]}, {"game.files": ["godotsharp.dll"]}])
        self.assertEqual(statuses([f], FakeLaunch(files=["game.pck", "data/godotsharp.dll"])), {"test-fix": "applied"})
        self.assertEqual(statuses([f], FakeLaunch(files=["game.pck"])), {})
        self.assertEqual(statuses([f], FakeLaunch(files=[])), {})

    def test_bad_entry_skips_only_itself(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "f.json"
            good = {"id": "good-fix", "title": "t", "why": "w", "when": {"game.steam_appid": ["1"]},
                    "change": {"env": {"TU_DEBUG": "x"}}}
            bad_dll = dict(good, id="bad-dll", change={"dll": {"dxgi": []}})
            bad_text = dict(good, id="bad-text", title="\ud800")
            entries = [good, dict(good, id="bad-fix", change={"env": []}), 5, bad_dll, bad_text]
            path.write_text(json.dumps({"format": 1, "fixes": entries}))
            fixes, problems = gf.load(path)
            self.assertEqual([f["id"] for f in fixes], ["good-fix"])
            self.assertEqual(len(problems), 4)


    def test_fixes_off(self):
        f = fix(when={"game.files": ["coreclr.dll"]})

        class Counting(FakeLaunch):
            def files(self):
                raise AssertionError("scanned")
        self.assertEqual(statuses([f], Counting(env={"PROTON_GAME_FIXES": "0"})), {})

    def test_fix_wins_except_given_arguments(self):
        env = {"WINEDLLOVERRIDES": "TabTip.exe=n;dxgi=b", "FEX_TSOENABLED": "1"}
        launch = FakeLaunch(env=env, facts={"game.steam_appid": "100"})
        cases = {
            "a-dll": {"dll": {"tabtip.exe": "d"}},
            "b-fexenv": {"fex": {"TSOEnabled": "0"}},
            "c-args": {"args": [{"add": ["--rendering-driver", "vulkan"], "unless": ["--rendering-driver"]}]},
        }
        fixes = [fix(id=k, change=v) for k, v in cases.items()]
        plan = gf.plan(fixes, launch, ["--Rendering-Driver=opengl3"])
        self.assertEqual({f["id"]: (s, r) for f, s, r in plan}, {
            "a-dll": ("applied", "replacing WINEDLLOVERRIDES tabtip.exe"),
            "b-fexenv": ("applied", "replacing FEX_TSOENABLED"),
            "c-args": ("skipped", "the launch arguments already give --rendering-driver")})
        new_env, _ = gf.apply(plan, env, [])
        # FEX_* stays until the FEX config with the fix's value is written.
        self.assertEqual(new_env, {"WINEDLLOVERRIDES": "dxgi=b", "FEX_TSOENABLED": "1"})
        self.assertEqual(gf.fex_env(plan), ["FEX_TSOENABLED"])
        paths = gf.apply([(fixes[0], "applied", "")], {"WINEDLLOVERRIDES": "C:\\x\\TabTip.exe=n;*tabtip.exe=b;d3d11=n"}, [])[0]
        self.assertEqual(paths, {"WINEDLLOVERRIDES": "d3d11=n"})
        only_dll = gf.apply([(fixes[0], "applied", "")], {"WINEDLLOVERRIDES": "TabTip.exe=b"}, [])[0]
        self.assertNotIn("WINEDLLOVERRIDES", only_dll)

    def test_conflict_applies_neither(self):
        a = fix(id="a-fix")
        b = fix(id="b-fix", change={"env": {"VKD3D_FEATURE_LEVEL": "12_2"}})
        same = fix(id="c-fix")
        got = statuses([a, b, same], FakeLaunch(facts={"game.steam_appid": "100"}))
        self.assertEqual(got, {"a-fix": "conflict", "b-fix": "conflict", "c-fix": "conflict"})
        got = statuses([a, same], FakeLaunch(facts={"game.steam_appid": "100"}))
        self.assertEqual(got, {"a-fix": "applied", "c-fix": "applied"})

    def test_conflicts_compare_options_and_dll_names(self):
        launch = FakeLaunch(facts={"game.steam_appid": "100"})
        vulkan = fix(id="a-vulkan", change={"args": [{"add": ["--rendering-driver", "vulkan"]}]})
        d3d12 = fix(id="b-d3d12", change={"args": [{"add": ["--rendering-driver", "d3d12"]}]})
        self.assertEqual(statuses([vulkan, d3d12], launch), {"a-vulkan": "conflict", "b-d3d12": "conflict"})
        joined = fix(id="c-joined", change={"args": [{"add": ["--rendering-driver=d3d12"]}]})
        self.assertEqual(statuses([vulkan, joined], launch), {"a-vulkan": "conflict", "c-joined": "conflict"})
        again = fix(id="d-again", change={"args": [{"add": ["--rendering-driver", "vulkan"]}]})
        self.assertEqual(statuses([vulkan, again], launch), {"a-vulkan": "applied", "d-again": "applied"})
        native = fix(id="e-native", change={"dll": {"dxgi": "n"}})
        builtin = fix(id="f-builtin", change={"dll": {"dxgi.dll": "b"}})
        self.assertEqual(statuses([native, builtin], launch), {"e-native": "conflict", "f-builtin": "conflict"})

    def test_except_decided_by_any_known_mismatch(self):
        launch = FakeLaunch(facts={"game.steam_appid": "100"})
        for cond in ({"device.gpu": ["adreno-740"], "game.steam_appid": ["200"]},
                     {"game.steam_appid": ["200"], "device.gpu": ["adreno-740"]}):
            with self.subTest(cond=list(cond)):
                f = fix(**{"except": [cond]})
                self.assertEqual(statuses([f], launch), {"test-fix": "applied"})

    def test_known_file_mismatch_decides_except(self):
        f = fix(**{"except": [{"device.gpu": ["adreno-740"], "game.files": ["missing.dll"]}]})
        launch = FakeLaunch(facts={"game.steam_appid": "100"}, files=["other.dll"])
        self.assertEqual(statuses([f], launch), {"test-fix": "applied"})
        empty = FakeLaunch(facts={"game.steam_appid": "100"}, files=[])
        self.assertEqual(statuses([f], empty), {"test-fix": "applied"})

    def test_apply(self):
        f = fix(change={"env": {"VKD3D_FEATURE_LEVEL": "12_0", "PROTON_NO_D3D11": None},
                        "args": [{"add": ["--rendering-driver", "vulkan"]}]})
        plan = [(f, "applied", ""), (fix(id="other", change={"env": {"TU_DEBUG": "x"}}), "conflict", "")]
        env = {"PROTON_NO_D3D11": "1", "KEEP": "1"}
        new_env, new_args = gf.apply(plan, env, ["-x"])
        self.assertEqual(new_env, {"KEEP": "1", "VKD3D_FEATURE_LEVEL": "12_0"})
        self.assertEqual(new_args, ["-x", "--rendering-driver", "vulkan"])
        self.assertEqual(env, {"PROTON_NO_D3D11": "1", "KEEP": "1"})
        self.assertEqual(gf.apply(plan, {}, ["--rendering-driver", "vulkan"])[1], ["--rendering-driver", "vulkan"])

    def test_merge_fex(self):
        f = fix(change={"fex": {"X87ReducedPrecision": "0"}})
        config = {"Config": {"TSOEnabled": "1"}, "ThunksDB": {}}
        merged = gf.merge_fex(config, [(f, "applied", "")])
        self.assertEqual(merged["Config"], {"TSOEnabled": "1", "X87ReducedPrecision": "0"})
        self.assertEqual(merged["ThunksDB"], {})
        self.assertEqual(config["Config"], {"TSOEnabled": "1"})

    def test_merge_fex_wins_over_per_program_overrides(self):
        f = fix(change={"fex": {"X87ReducedPrecision": "1"}})
        config = {"Config": {}, "AppOverrides": {"setup*": {"X87ReducedPrecision": "0"}, "game*": {"Multiblock": "0"}}}
        merged = gf.merge_fex(config, [(f, "applied", "")])
        self.assertEqual(merged["Config"], {"X87ReducedPrecision": "1"})
        # FEX takes the first matching entry: an emptied one stays, in its place.
        self.assertEqual(list(merged["AppOverrides"].items()), [("setup*", {}), ("game*", {"Multiblock": "0"})])
        for bad in ({"Config": True}, {"AppOverrides": []}, {"AppOverrides": {"x": 1}}, []):
            with self.subTest(bad=bad), self.assertRaises((ValueError, TypeError, AttributeError)):
                gf.merge_fex(bad, [(f, "applied", "")])


class Launch(unittest.TestCase):
    def test_facts_and_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = pathlib.Path(tmp)
            game = tmp / "steamapps/common/Game"
            (game / "Data").mkdir(parents=True)
            (game / "Data/CoreCLR.dll").write_text("")
            (tmp / "steamapps/appmanifest_100.acf").write_text("x")
            dt = tmp / "compatible"
            dt.write_bytes(b"ayn,thor\0qcom,qcs8550\0qcom,sm8550\0")
            env = {"SteamGameId": "100", "STEAM_COMPAT_INSTALL_PATH": str(game)}
            launch = gf.Launch(env, ["proton", "waitforexitandrun", "Z:\\Game\\Game.EXE"], device_tree=str(dt))
            self.assertEqual(launch.facts, {"game.steam_appid": "100", "program.name": "game.exe",
                                            "device.gpu": "adreno-740"})
            self.assertEqual(launch.files(), ["data/coreclr.dll"])
            (game / "Mods").mkdir()
            (game / "Mods/hostfxr.dll").write_text("")
            self.assertEqual(sorted(gf.Launch(env, ["p", "run", "g.exe"], device_tree=str(dt)).files()),
                             ["data/coreclr.dll", "mods/hostfxr.dll"])
            none = gf.Launch({}, ["proton", "run", "x.exe"], device_tree=str(dt))
            self.assertIsNone(none.files())
            self.assertIn("unknown", none.files_note)


class Scan(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.game = pathlib.Path(self.tmp.name)
        for d in ("a", "b"):
            (self.game / d).mkdir()
            (self.game / d / "x.dll").write_text("")
        self.limit = gf.MAX_FILES

    def tearDown(self):
        gf.MAX_FILES = self.limit
        for d in self.game.iterdir():
            if not d.is_symlink():
                d.chmod(0o755)
        self.tmp.cleanup()

    def launch(self):
        return gf.Launch({"STEAM_COMPAT_INSTALL_PATH": str(self.game)}, ["p", "run", "g.exe"], device_tree="/nonexistent")

    def test_empty_folder_is_known(self):
        empty = self.game / "a"
        (empty / "x.dll").unlink()
        launch = gf.Launch({"STEAM_COMPAT_INSTALL_PATH": str(empty)}, ["p", "run", "g.exe"], device_tree="/nonexistent")
        self.assertEqual(launch.files(), [])

    def test_folder_links_are_not_files(self):
        (self.game / "coreclr.dll").symlink_to(self.game / "a", target_is_directory=True)
        (self.game / "hostfxr.dll").symlink_to(self.game / "a" / "x.dll")
        self.assertEqual(sorted(self.launch().files()), ["a/x.dll", "b/x.dll", "hostfxr.dll"])

    def test_counts_each_entry_once(self):
        gf.MAX_FILES = 4  # a, b, a/x.dll, b/x.dll
        self.assertEqual(sorted(self.launch().files()), ["a/x.dll", "b/x.dll"])
        gf.MAX_FILES = 3
        launch = self.launch()
        self.assertIsNone(launch.files())
        self.assertIn("over 3 entries", launch.files_note)

    @unittest.skipIf(os.geteuid() == 0, "root reads everything")
    def test_unreadable_part_is_unknown(self):
        (self.game / "b").chmod(0)
        launch = self.launch()
        self.assertIsNone(launch.files())
        self.assertIn("not fully readable", launch.files_note)
        f = fix(when={"game.steam_appid": ["100"]}, **{"except": [{"game.files": ["x.dll"]}]})
        launch.facts["game.steam_appid"] = "100"
        self.assertEqual(statuses([f], launch), {})


class SkipLauncher(unittest.TestCase):
    """Launcher fixes, with a real game folder: Armored Core VI's layout."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        game = os.path.join(self.tmp.name, "Game")
        os.makedirs(os.path.join(game, "EasyAntiCheat"))
        for name in ("start_protected_game.exe", "armoredcore6.exe"):
            with open(os.path.join(game, name), "wb") as f:
                f.write(b"MZ")
        with open(os.path.join(game, "EasyAntiCheat", "settings.json"), "w", encoding="utf-8") as f:
            f.write('\ufeff{"executable": "armoredcore6.exe",}')
        self.launcher = os.path.join(game, "start_protected_game.exe")
        self.game = os.path.join(game, "armoredcore6.exe")
        self.eac = fix(id="eac", when={"program.name": ["start_protected_game*.exe"]},
                       change={"skip_launcher": "eac"})

    def tearDown(self):
        self.tmp.cleanup()

    def launch(self, program=None, env=None):
        argv = ["proton", "waitforexitandrun", program or self.launcher, "-x"]
        return gf.Launch(env or {"SteamGameId": "1888160"}, argv, device_tree=os.devnull)

    def test_validate(self):
        for change in ({"skip_launcher": "rockstar"}, {"skip_launcher": "eac", "args": [{"add": ["-x"]}]},
                       {"skip_launcher": ""}, {"skip_launcher": ["eac"]}):
            with self.assertRaises(gf.Invalid, msg=change):
                fix(change=change)

    def test_starts_the_game_and_other_fixes_match_it(self):
        game_fix = fix(id="ac6", when={"program.name": ["armoredcore6.exe"]},
                       change={"env": {"VKD3D_FEATURE_LEVEL": "12_0"}})
        launcher_fix = fix(id="launcher-args", when={"program.name": ["start_protected_game.exe"]},
                           change={"args": [{"add": ["-y"]}]})
        fixes = [self.eac, game_fix, launcher_fix]
        launch = self.launch()
        entries, argv = gf.skip_launcher(fixes, launch)
        self.assertEqual([(f["id"], s) for f, s, _ in entries], [("eac", "applied")])
        self.assertEqual(argv, ["proton", "waitforexitandrun", self.game, "-x"])
        moved = launch.with_argv(argv)
        self.assertEqual(moved.facts["program.name"], "armoredcore6.exe")
        self.assertEqual(moved.facts["game.steam_appid"], "1888160")
        self.assertEqual(statuses(fixes, moved, argv[3:]), {"ac6": "applied"})
        self.assertIn("skip the eac launcher", gf.line(*entries[0]))

    def test_other_programs_and_off(self):
        self.assertEqual(gf.skip_launcher([self.eac], self.launch(self.game)), ([], None))
        env = {"SteamGameId": "1888160", "PROTON_GAME_FIXES": "0"}
        self.assertEqual(gf.skip_launcher([self.eac], self.launch(env=env)), ([], None))
        self.assertEqual(statuses([self.eac], self.launch()), {})

    def test_unusable_settings_skip_the_fix(self):
        with open(os.path.join(self.tmp.name, "Game", "EasyAntiCheat", "settings.json"), "w") as f:
            f.write('{"executable": "gone.exe"}')
        entries, argv = gf.skip_launcher([self.eac], self.launch())
        self.assertIsNone(argv)
        self.assertEqual(entries[0][1], "skipped")
        self.assertIn("gone.exe", entries[0][2])
        self.assertIn("skipped (", gf.line(*entries[0]))

    def test_except_by_appid(self):
        online = fix(id="eac", when={"program.name": ["start_protected_game*.exe"]},
                     change={"skip_launcher": "eac"}, **{"except": [{"game.steam_appid": ["1888160"]}]})
        self.assertEqual(gf.skip_launcher([online], self.launch()), ([], None))

    def test_same_target_twice_applies(self):
        other = dict(self.eac, id="eac-2")
        entries, argv = gf.skip_launcher([self.eac, other], self.launch())
        self.assertEqual([s for _, s, _ in entries], ["applied", "applied"])
        self.assertEqual(argv[2], self.game)

    def test_different_targets_conflict(self):
        other = fix(id="other", when={"program.name": ["start_protected_game.exe"]},
                    change={"skip_launcher": "eac"})
        other["change"] = {"skip_launcher": "stub"}
        old = dict(gf.LAUNCHERS)
        gf.LAUNCHERS["stub"] = lambda program, args: ("/elsewhere.exe", args)
        try:
            entries, argv = gf.skip_launcher([self.eac, other], self.launch())
        finally:
            gf.LAUNCHERS.clear()
            gf.LAUNCHERS.update(old)
        self.assertIsNone(argv)
        self.assertEqual([s for _, s, _ in entries], ["conflict", "conflict"])


class Install(unittest.TestCase):
    def test_validate_and_plan(self):
        f = fix(change={"install": ["webview2", "webview2"]})
        launch = FakeLaunch(facts={"game.steam_appid": "100"})
        plan = gf.plan([f], launch, [])
        self.assertEqual(gf.installs(plan), ["webview2"])
        self.assertEqual(gf.summary(f), "install webview2, install webview2")
        self.assertEqual(gf.apply(plan, {"A": "1"}, []), ({"A": "1"}, []))

    def test_catalog(self):
        for name, entry in prereqs.PREREQS.items():
            with self.subTest(name):
                self.assertTrue(entry["url"].startswith("https://"))
                self.assertRegex(entry["sha256"], r"\A[0-9a-f]{64}\Z")
                self.assertIsInstance(entry["size"], int)
                self.assertGreater(entry["space"], entry["size"])
                self.assertIn(entry["kind"], ("installer", "file"))
                if entry["kind"] == "installer":
                    self.assertTrue(all(isinstance(a, str) for a in entry["args"]))
                    self.assertFalse(entry["present"].startswith("/") or ".." in entry["present"].split("/"))
                    continue
                for dest, spec in entry["files"].items():
                    self.assertEqual(prereqs._target("/c", dest), "/c/pfx/drive_c/" + dest)
                    self.assertRegex(spec["sha256"], r"\A[0-9a-f]{64}\Z")
                    self.assertIsInstance(spec["size"], int)
                    self.assertIsInstance(spec["member"], str)


class Response:
    def __init__(self, data, status=200, length=True):
        self.data, self.status = data, status
        self.headers = {"Content-Length": str(len(data))} if length else {}

    def read(self, n):
        block, self.data = self.data[:n], self.data[n:]
        return block

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class Prereqs(unittest.TestCase):
    PAYLOAD = b"installer" * 1000

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        self.env = {"XDG_CACHE_HOME": str(self.root / "cache")}
        import hashlib
        entry = {"kind": "installer", "title": "Test", "url": "https://example.invalid/x.exe",
                 "size": len(self.PAYLOAD), "sha256": hashlib.sha256(self.PAYLOAD).hexdigest(), "args": ["/s"],
                 "present": "App/*/app.exe", "space": 1}
        self.saved = dict(prereqs.PREREQS)
        prereqs.PREREQS.clear()
        prereqs.PREREQS["test"] = entry
        self.entry = entry
        self.compat = self.root / "compat [1]"
        (self.compat / "pfx/drive_c").mkdir(parents=True)

    def tearDown(self):
        prereqs.PREREQS.clear()
        prereqs.PREREQS.update(self.saved)
        self.tmp.cleanup()

    def part(self):
        return pathlib.Path(prereqs.cache_dir(self.env)) / (self.entry["sha256"] + ".exe.part")

    def installs_app(self):
        app = self.compat / "pfx/drive_c/App/1.0/app.exe"
        app.parent.mkdir(parents=True, exist_ok=True)
        app.write_bytes(b"app")

    def run_recorder(self, rc=0, install=True, raise_on=None):
        runs = []

        def run(argv, timeout=None, **kw):
            runs.append(argv)
            if raise_on and raise_on(argv):
                raise subprocess.TimeoutExpired(argv, timeout)
            if argv[0] == "wine":
                if install:
                    self.installs_app()
                return type("R", (), {"returncode": rc})()
            return type("R", (), {"returncode": 0})()
        return runs, run

    def go(self, run):
        return prereqs.install(["test", "test"], str(self.compat), self.env, "wine", "wineserver",
                               fetch=lambda n, e: "/x.exe", run=run)

    def test_fetch_keeps_a_cut_off_download(self):
        with self.assertRaises(prereqs.Failed):
            prereqs.fetch("test", self.env, opener=lambda r, timeout: Response(self.PAYLOAD[:2000], length=False))
        self.assertEqual(self.part().stat().st_size, 2000)

    def test_fetch_finishes_a_complete_part_without_asking(self):
        self.part().parent.mkdir(parents=True)
        self.part().write_bytes(self.PAYLOAD)
        path = prereqs.fetch("test", self.env, opener=lambda r, timeout: self.fail("downloaded again"))
        self.assertEqual(pathlib.Path(path).read_bytes(), self.PAYLOAD)

    def test_fetch_downloads_once_and_resumes(self):
        calls = []

        def opener(request, timeout):
            calls.append(request.headers.get("Range"))
            start = int(request.headers["Range"][6:-1]) if request.headers.get("Range") else 0
            return Response(self.PAYLOAD[start:], 206 if start else 200)
        folder = pathlib.Path(prereqs.cache_dir(self.env))
        folder.mkdir(parents=True)
        (folder / (self.entry["sha256"] + ".exe.part")).write_bytes(self.PAYLOAD[:100])
        path = prereqs.fetch("test", self.env, opener=opener)
        self.assertEqual(pathlib.Path(path).read_bytes(), self.PAYLOAD)
        self.assertEqual(prereqs.fetch("test", self.env, opener=opener), path)
        self.assertEqual(calls, ["bytes=100-"])

    def test_fetch_rejects_wrong_data(self):
        bad = b"x" * len(self.PAYLOAD)
        with self.assertRaises(prereqs.Failed):
            prereqs.fetch("test", self.env, opener=lambda r, timeout: Response(bad))
        folder = pathlib.Path(prereqs.cache_dir(self.env))
        self.assertEqual([p.name for p in folder.iterdir() if p.name != ".lock"], [])
        with self.assertRaises(prereqs.Failed):
            prereqs.fetch("test", self.env, opener=lambda r, timeout: Response(self.PAYLOAD + b"x"))
        with self.assertRaises(prereqs.Failed):
            prereqs.fetch("test", self.env, opener=lambda r, timeout: (_ for _ in ()).throw(OSError("offline")))

    def test_fetch_deadline_keeps_the_part(self):
        ticks = iter([0, 0, 0, prereqs.DOWNLOAD_DEADLINE + 1] + [10 ** 6] * 100)
        prereqs.CHUNK, chunk = 1000, prereqs.CHUNK
        try:
            with self.assertRaises(prereqs.Failed):
                prereqs.fetch("test", self.env, opener=lambda r, timeout: Response(self.PAYLOAD),
                              clock=lambda: next(ticks))
        finally:
            prereqs.CHUNK = chunk
        self.assertGreater(self.part().stat().st_size, 0)

    def test_install_once_then_finds_it(self):
        runs, run = self.run_recorder()
        self.assertEqual(self.go(run), [("test", "installed")])
        self.assertEqual(runs, [["wine", "/x.exe", "/s"], ["wineserver", "-w"]])
        self.assertEqual(self.go(run), [("test", "already installed")])
        self.assertEqual(len(runs), 2)
        self.assertEqual(sorted(p.name for p in self.compat.iterdir()), ["armada-prereqs.lock", "pfx"])

    def test_install_counts_a_runtime_from_elsewhere(self):
        self.installs_app()
        runs, run = self.run_recorder()
        self.assertEqual(self.go(run), [("test", "already installed")])
        self.assertEqual(runs, [])

    def test_install_failures_try_again_next_launch(self):
        runs, run = self.run_recorder(rc=3, install=False)
        self.assertEqual(self.go(run), [("test", "not installed: the installer failed with 3")])
        self.assertEqual(self.go(run), [("test", "not installed: the installer failed with 3")])
        self.assertEqual(len(runs), 4)
        runs, run = self.run_recorder(install=False)
        self.assertEqual(self.go(run), [("test", "not installed: the installer finished, but the prerequisite "
                                                 "is not there")])

    def test_install_timeout_still_settles(self):
        runs, run = self.run_recorder(raise_on=lambda argv: argv[:2] == ["wine", "/x.exe"])
        self.assertEqual(self.go(run), [("test", "not installed: the installer took too long")])
        self.assertEqual([a[0] if a[0] == "wine" else a[1] for a in runs], ["wine", "-w"])

    def test_install_settles_the_prefix(self):
        runs, run = self.run_recorder(raise_on=lambda argv: argv == ["wineserver", "-w"])
        self.assertEqual(self.go(run), [("test", "installed")])
        self.assertEqual(runs, [["wine", "/x.exe", "/s"], ["wineserver", "-w"], ["wineserver", "-k"]])


class FilePrereqs(unittest.TestCase):
    DLL = b"MZ dll" * 500

    def setUp(self):
        import hashlib
        import zipfile
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        self.zip = self.root / "pkg.zip"
        with zipfile.ZipFile(self.zip, "w") as z:
            z.writestr("bin/x.dll", self.DLL)
        self.saved = dict(prereqs.PREREQS)
        prereqs.PREREQS.clear()
        prereqs.PREREQS["f"] = {"kind": "file", "title": "F", "url": "https://example.invalid/f.zip",
                                "size": 1, "sha256": "1" * 64, "space": 1,
                                "files": {"windows/system32/x.dll": {"member": "bin/x.dll", "size": len(self.DLL),
                                                                     "sha256": hashlib.sha256(self.DLL).hexdigest()}}}
        self.compat = self.root / "compat"
        (self.compat / "pfx").mkdir(parents=True)
        self.dll = self.compat / "pfx/drive_c/windows/system32/x.dll"
        self.fetches = 0

    def tearDown(self):
        prereqs.PREREQS.clear()
        prereqs.PREREQS.update(self.saved)
        self.tmp.cleanup()

    def go(self):
        def fetch(name, env):
            self.fetches += 1
            return str(self.zip)
        return prereqs.install(["f"], str(self.compat), {}, "wine", "wineserver", fetch=fetch,
                               run=lambda *a, **k: self.fail("ran Wine"))

    def test_places_then_finds_and_restores(self):
        self.assertEqual(self.go(), [("f", "installed")])
        self.assertEqual(self.dll.read_bytes(), self.DLL)
        self.assertEqual(self.go(), [("f", "already installed")])
        self.assertEqual(self.fetches, 1)
        self.dll.unlink()
        self.assertEqual(self.go(), [("f", "installed")])
        self.assertEqual(self.dll.read_bytes(), self.DLL)

    def test_replaces_a_different_file(self):
        self.dll.parent.mkdir(parents=True)
        self.dll.write_bytes(b"older")
        self.assertEqual(self.go(), [("f", "installed")])
        self.assertEqual(self.dll.read_bytes(), self.DLL)

    def test_a_bad_member_fails_and_leaves_nothing(self):
        prereqs.PREREQS["f"]["files"]["windows/system32/x.dll"]["sha256"] = "0" * 64
        result = self.go()
        self.assertTrue(result[0][1].startswith("not installed: windows/system32/x.dll does not match"))
        self.assertEqual(list(self.dll.parent.iterdir()), [])

    def test_wine_gameinput_check(self):
        dll = self.root / "gameinput.dll"
        dll.write_bytes(b"MZ GameInputCreate\0")
        self.assertIsNone(prereqs.hides_gameinput(dll))
        dll.write_bytes(b"MZ GameInputInitialize\0")
        self.assertEqual(prereqs.hides_gameinput(dll), "it has GameInputInitialize")
        dll.write_bytes(b"MZ \xbd\x04\xef\xfe")
        self.assertEqual(prereqs.hides_gameinput(dll), "it has a version resource")

    def test_bad_destinations(self):
        for dest in ("../x", "a//b", "/abs", "a/./b"):
            with self.assertRaises(ValueError):
                prereqs._target("/c", dest)


class Launcher2K(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = pathlib.Path(self.tmp.name) / "Binaries" / "Win32"
        self.folder.mkdir(parents=True)
        self.launcher = self.folder / "Launcher.exe"
        (self.folder / "Launcher.Content.dll").write_bytes(b"MZ")

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, *names, files=("Borderlands2.exe",)):
        text = b"".join(n.encode("utf-16le") + b"\0\0" for n in names)
        self.launcher.write_bytes(b"MZ" + text)
        for name in files:
            (self.folder / name).write_bytes(b"MZ")

    def test_starts_the_one_program_it_names(self):
        self.write("Launcher.exe", "Borderlands2.exe", "WillowGame.exe", "Borderlands 2")
        self.assertEqual(launcher2k.game(str(self.launcher), ["-x"]), (str(self.folder / "Borderlands2.exe"), ["-x"]))

    def test_ignores_case_as_windows_does(self):
        self.write("BORDERLANDS2.EXE")
        self.assertEqual(launcher2k.game(str(self.launcher), [])[0], str(self.folder / "Borderlands2.exe"))

    def test_needs_2k_launcher_files_beside_it(self):
        self.write("Borderlands2.exe")
        (self.folder / "Launcher.Content.dll").unlink()
        with self.assertRaises(ValueError):
            launcher2k.game(str(self.launcher), [])

    def test_refuses_none_or_several(self):
        self.write("WillowGame.exe")
        with self.assertRaises(ValueError):
            launcher2k.game(str(self.launcher), [])
        self.write("Borderlands2.exe", "Other.exe", files=("Borderlands2.exe", "Other.exe"))
        with self.assertRaises(ValueError):
            launcher2k.game(str(self.launcher), [])


class Shipped(unittest.TestCase):
    def test_files_are_formatted_alike(self):
        # Two-space indent, one item per line, a final newline: json.dumps(indent=2).
        for path in sorted(FIXES.glob("*.json")):
            with self.subTest(path.name):
                text = path.read_text(encoding="utf-8")
                self.assertEqual(text, json.dumps(json.loads(text), indent=2, ensure_ascii=False) + "\n")

    def test_compile_and_load(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp) / "game_fixes.json"
            subprocess.run([sys.executable, "-B", str(HOME / "compile.py"), str(FIXES), str(out)], check=True,
                           capture_output=True)
            fixes, problems = gf.load(out)
            self.assertEqual(problems, [])
            self.assertEqual(len(fixes), len(list(FIXES.glob("*.json"))))
            sts2 = FakeLaunch(facts={"game.steam_appid": "2868840", "program.name": "slaythespire2.exe",
                                     "device.gpu": "adreno-830"},
                              files=["slaythespire2.pck", "data_sts2_windows_x86_64/coreclr.dll"])
            self.assertEqual(statuses(fixes, sts2), {"dotnet-write-xor-execute": "applied",
                                                     "slay-the-spire-2-tabtip-off": "applied",
                                                     "slay-the-spire-2-vulkan": "applied"})
            sts2.facts["program.name"] = "crashpad_handler.exe"
            self.assertEqual(statuses(fixes, sts2), {"dotnet-write-xor-execute": "applied"})
            hades = FakeLaunch(facts={"game.steam_appid": "1145350", "program.name": "hades2.exe",
                                      "device.gpu": "adreno-830"}, files=["hades2.exe"])
            self.assertNotIn("hades-2-feature-level", statuses(fixes, hades))
            hades.facts["device.gpu"] = "adreno-740"
            self.assertEqual(statuses(fixes, hades)["hades-2-feature-level"], "applied")
            ac6 = FakeLaunch(facts={"game.steam_appid": "1888160", "program.name": "start_protected_game.exe"})
            self.assertEqual([f["id"] for f in fixes if gf._matches(f, ac6) and "skip_launcher" in f["change"]],
                             ["eac-launcher"])
            for appid in ("49520", "261640"):
                borderlands = FakeLaunch(facts={"game.steam_appid": appid, "program.name": "launcher.exe"},
                                         files=["binaries/win32/launcher.exe", "binaries/win32/launcher.content.dll"])
                self.assertEqual([f["id"] for f in fixes if gf._matches(f, borderlands) and "skip_launcher" in f["change"]],
                                 ["2k-launcher"])
            other = FakeLaunch(facts={"game.steam_appid": "1", "program.name": "launcher.exe"}, files=["launcher.exe"])
            self.assertEqual([f["id"] for f in fixes if gf._matches(f, other) and "skip_launcher" in f["change"]], [])
            frosty = FakeLaunch(facts={"game.steam_appid": "3256890", "program.name": "flexiblefrosty.exe"},
                                files=["x64/flexiblefrosty.exe", "x64/wv2extmanager.dll",
                                       "x64/scirra-gameinput-x64.ext.dll"])
            self.assertEqual(statuses(fixes, frosty), {"construct-webview2": "applied",
                                                       "construct-gameinput": "applied"})
            keyboard_only = FakeLaunch(facts={"game.steam_appid": "4798220", "program.name": "flexiblefrosty.exe"},
                                       files=["x64/flexiblefrosty.exe", "x64/wv2extmanager.dll"])
            self.assertEqual(statuses(fixes, keyboard_only), {"construct-webview2": "applied"})


if __name__ == "__main__":
    unittest.main()
