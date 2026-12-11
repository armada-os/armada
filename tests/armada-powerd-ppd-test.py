import importlib.machinery
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    import gi

    gi.require_version("Gio", "2.0")
    from gi.repository import Gio, GLib
except (ImportError, ValueError):
    Gio = GLib = None


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "system_files/usr/lib/armada"))

loader = importlib.machinery.SourceFileLoader(
    "armada_powerd", str(ROOT / "system_files/usr/libexec/armada/armada-powerd")
)
spec = importlib.util.spec_from_loader(loader.name, loader)
powerd = importlib.util.module_from_spec(spec)
loader.exec_module(powerd)
powerd.GLib = GLib
powerd.Gio = Gio


class FakeConnection:
    def __init__(self):
        self.signals = []

    def emit_signal(self, _dest, path, iface, name, params):
        self.signals.append((path, iface, name, params.unpack()))

    def ppd_changes(self, prop):
        return [
            args[1][prop]
            for path, _iface, name, args in self.signals
            if path == powerd.PPD_PATH and name == "PropertiesChanged" and prop in args[1]
        ]

    def released(self):
        return [args[0] for _path, _iface, name, args in self.signals if name == "ProfileReleased"]


@unittest.skipUnless(GLib, "needs PyGObject (python3-gobject)")
class PowerProfilesTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.state = Path(work.name) / "powerd.state"
        self.enterContext(patch.object(powerd, "STATE_FILE", self.state))
        self.watches = []
        self.unwatched = []
        self.enterContext(patch.object(Gio, "bus_watch_name_on_connection", self.watch))
        self.enterContext(patch.object(Gio, "bus_unwatch_name", self.unwatched.append))
        daemon = powerd.ArmadaPower.__new__(powerd.ArmadaPower)
        daemon.profile = "balanced"
        daemon.default_profile = "balanced"
        daemon.profile_labels = {"eco": "Battery Saver", "balanced": "Balanced", "performance": "Max"}
        daemon.gpu_level = "auto"
        daemon.manual_gpu_clock = 0
        daemon.mode = "game"
        daemon.mode_profiles = {"game": "balanced", "desktop": "balanced"}
        daemon.holds = {}
        daemon.next_cookie = 1
        daemon.hold_watches = {}
        daemon.connection = FakeConnection()
        self.applied = []
        daemon.apply_profile = lambda: self.applied.append(daemon.profile)
        self.daemon = daemon

    def watch(self, _connection, name, _flags, _appeared, vanished):
        self.watches.append((name, vanished))
        return len(self.watches)

    def saved(self):
        return dict(line.split("=", 1) for line in self.state.read_text().splitlines())

    def saved_profile(self):
        return self.saved()["profile"]

    def enter(self, mode):
        self.daemon.session_mode = lambda: mode
        self.daemon.refresh_mode()

    def test_profiles_use_power_profiles_daemon_names(self):
        profiles = self.daemon.ppd_get_property("Profiles").unpack()
        self.assertEqual([p["Profile"] for p in profiles], ["power-saver", "balanced", "performance"])
        self.assertTrue(all(p["Driver"] != "placeholder" for p in profiles))
        self.assertEqual(self.daemon.ppd_get_property("ActiveProfile").unpack(), "balanced")
        self.assertEqual(self.daemon.ppd_get_property("PerformanceDegraded").unpack(), "")
        self.daemon.profile = "eco"
        self.assertEqual(self.daemon.ppd_get_property("ActiveProfile").unpack(), "power-saver")

    def test_plasma_switch_applies_the_armada_profile_and_notifies_every_interface(self):
        ok = self.daemon.handle_ppd_set_property(None, ":1.5", powerd.PPD_PATH, powerd.PPD_NAME,
                                                 "ActiveProfile", GLib.Variant("s", "power-saver"))
        self.assertTrue(ok)
        self.assertEqual((self.daemon.profile, self.applied, self.saved_profile()), ("eco", ["eco"], "eco"))
        self.assertEqual(self.daemon.connection.ppd_changes("ActiveProfile"), ["power-saver"])
        steam = [args[1] for path, _i, _n, args in self.daemon.connection.signals
                 if path == powerd.OBJECT_PATH and args[0] == powerd.IFACE_PROFILE]
        self.assertEqual(steam, [{"PerformanceProfile": "Battery Saver"}])

    def test_plasma_switch_does_not_depend_on_profile_labels(self):
        self.daemon.profile_labels = {"eco": "Same", "balanced": "Same", "performance": "Same"}
        self.daemon.handle_ppd_set_property(None, ":1.5", powerd.PPD_PATH, powerd.PPD_NAME,
                                            "ActiveProfile", GLib.Variant("s", "performance"))
        self.assertEqual((self.daemon.profile, self.saved_profile()), ("performance", "performance"))

    def test_unknown_plasma_profile_is_rejected(self):
        ok = self.daemon.handle_ppd_set_property(None, ":1.5", powerd.PPD_PATH, powerd.PPD_NAME,
                                                 "ActiveProfile", GLib.Variant("s", "eco"))
        self.assertFalse(ok)
        self.assertEqual((self.daemon.profile, self.applied), ("balanced", []))

    def test_steam_switch_reaches_plasma(self):
        self.daemon.set_property("Profile", GLib.Variant("s", "Max"))
        self.assertEqual(self.daemon.connection.ppd_changes("ActiveProfile"), ["performance"])

    def test_holds_apply_restore_and_are_not_saved(self):
        first = self.daemon.hold_profile("performance", "game", "app", ":1.9")
        self.assertEqual((self.daemon.profile, self.saved_profile()), ("performance", "balanced"))
        second = self.daemon.hold_profile("power-saver", "battery", "app", ":1.9")
        self.assertEqual(self.daemon.profile, "eco")
        self.assertEqual(len(self.watches), 1)
        self.daemon.release_hold(second)
        self.assertEqual(self.daemon.profile, "performance")
        self.daemon.release_hold(first)
        self.assertEqual((self.daemon.profile, self.saved_profile()), ("balanced", "balanced"))
        self.assertEqual(self.daemon.connection.released(), [second, first])
        self.assertEqual(self.unwatched, [1])
        self.assertEqual(self.daemon.connection.ppd_changes("ActiveProfileHolds")[-1], [])
        with self.assertRaises(ValueError):
            self.daemon.hold_profile("balanced", "", "", ":1.9")
        with self.assertRaises(KeyError):
            self.daemon.release_hold(first)

    def test_user_switch_drops_holds(self):
        cookie = self.daemon.hold_profile("performance", "game", "app", ":1.9")
        self.daemon.set_property("Profile", GLib.Variant("s", "Battery Saver"))
        self.assertEqual((self.daemon.profile, self.daemon.holds), ("eco", {}))
        self.assertEqual(self.daemon.connection.released(), [cookie])
        self.assertEqual(self.saved_profile(), "eco")
        self.assertEqual(self.unwatched, [1])

    def test_holder_leaving_the_bus_releases_its_holds(self):
        self.daemon.hold_profile("performance", "game", "app", ":1.9")
        other = self.daemon.hold_profile("performance", "game", "other", ":1.10")
        name, vanished = self.watches[0]
        vanished(None, name)
        self.assertEqual(list(self.daemon.holds), [other])
        self.assertEqual(self.daemon.profile, "performance")

    def test_desktop_and_game_mode_keep_their_own_selection(self):
        self.enter("desktop")
        self.assertEqual(self.applied, [])
        self.daemon.handle_ppd_set_property(None, ":1.5", powerd.PPD_PATH, powerd.PPD_NAME,
                                            "ActiveProfile", GLib.Variant("s", "performance"))
        self.assertEqual(self.saved(), {"profile": "balanced", "desktop_profile": "performance",
                                        "gpu_level": "auto", "manual_gpu_clock": "0"})
        self.enter("game")
        self.assertEqual((self.daemon.profile, self.applied), ("balanced", ["performance", "balanced"]))
        self.assertEqual(self.daemon.connection.ppd_changes("ActiveProfile"), ["performance", "balanced"])
        self.daemon.set_property("Profile", GLib.Variant("s", "Battery Saver"))
        self.enter("desktop")
        self.assertEqual(self.daemon.profile, "performance")
        self.assertEqual(self.daemon.mode_profiles, {"game": "eco", "desktop": "performance"})

    def test_unknown_session_keeps_the_current_mode(self):
        self.enter("desktop")
        self.enter(None)
        self.assertEqual(self.daemon.mode, "desktop")

    def test_mode_change_drops_holds_and_state_loads_both_profiles(self):
        cookie = self.daemon.hold_profile("performance", "game", "app", ":1.9")
        self.enter("desktop")
        self.assertEqual((self.daemon.holds, self.daemon.profile), ({}, "balanced"))
        self.assertIn(cookie, self.daemon.connection.released())
        self.state.write_text("profile=eco\ndesktop_profile=performance\n")
        self.daemon.load_state()
        self.assertEqual(self.daemon.mode_profiles, {"game": "eco", "desktop": "performance"})

    def test_session_desktop_decides_the_mode(self):
        session = "/org/freedesktop/login1/session/_376"
        answers = {
            (powerd.LOGIN1_SEAT_PATH, "ActiveSession"): ("76", session),
            (session, "Class"): "user",
            (session, "Type"): "wayland",
            (session, "Desktop"): "gamescope",
        }
        self.daemon.login1_property = lambda path, _iface, prop: answers[(path, prop)]
        self.assertEqual(self.daemon.session_mode(), "game")
        # Armada's Plasma session file names no desktop.
        answers[(session, "Desktop")] = ""
        self.assertEqual(self.daemon.session_mode(), "desktop")
        answers[(session, "Desktop")] = "KDE"
        self.assertEqual(self.daemon.session_mode(), "desktop")
        answers[(session, "Class")] = "greeter"
        self.assertIsNone(self.daemon.session_mode())
        answers[(session, "Class")] = "user"
        answers[(session, "Type")] = "tty"
        self.assertIsNone(self.daemon.session_mode())
        answers[(powerd.LOGIN1_SEAT_PATH, "ActiveSession")] = ("", "/")
        self.assertIsNone(self.daemon.session_mode())


if __name__ == "__main__":
    unittest.main()
