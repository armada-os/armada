import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml
from evdev import ecodes

USR = Path(__file__).resolve().parents[1] / "system_files/usr"
sys.path[:0] = [str(USR / "lib/armada"), str(USR.parents[1] / "build_files")]
import controller_index
import armada_controller as controller
import armada_controller_remap as remap

NAME = "AYANEO Pocket MICRO 2"
XBOX, DECK = "xb360", "deck-uhid"
A, L4, TOP, QAM, HOME, QAM2, SHOT, UP, DOWN, L3, R3 = map("Gamepad:Button:{}".format, (
    "South", "LeftPaddle1", "LeftTop", "QuickAccess", "Guide", "QuickAccess2",
    "Screenshot", "DPadUp", "DPadDown", "LeftStick", "RightStick",
))
LEFT, RIGHT = remap.LEFT_STICK, remap.RIGHT_STICK
TRIGGER = "Gamepad:Trigger:LeftTrigger"


class MappingRules(unittest.TestCase):
    def test_system_labels(self):
        for key, name, expected in [("BTN_BACK", "Back Button", "back"), ("KEY_F24", "AYN Key", "AYN"),
                                    ("BTN_MODE", "Guide (Steam button, redundant)", None)]:
            self.assertEqual(controller_index.system_label(QAM, key, name), expected)
        self.assertIsNone(controller_index.system_label(L4, "BTN_Z", "LC"))

    def test_stick_swap_and_cardinal_directions(self):
        controls = {A, UP, DOWN, L3, R3, LEFT, RIGHT}
        device = remap.layout(NAME, controls, controls, {}, XBOX)
        east = RIGHT + ":right"
        self.assertIn(east, device["outputs"])
        for bad in ({LEFT: RIGHT}, {L3: LEFT}, {RIGHT: "None"}, {A: east}, {UP: east, DOWN: east}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                remap.validate(bad, device, {})
        bindings = {**remap.STICK_SWAP, UP: east, DOWN: RIGHT + ":down", L3: R3, R3: L3}
        remap.validate(bindings, device, {})
        with patch.object(remap, "stock_profile", return_value={"mapping": []}):
            rows = remap.profile(NAME, bindings)["mapping"]
        self.assertEqual({r["name"]: remap.control(r["target_events"][0]) for r in rows}, bindings)
        partial = remap.layout(NAME, controls - {LEFT}, controls, {}, XBOX)
        active = remap.resolve(partial, bindings, saving=False)
        self.assertEqual(active, {k: v for k, v in bindings.items() if k not in remap.STICK_SWAP})

    def test_stock_shortcuts_and_claimed_outputs(self):
        allowed = {QAM, HOME, QAM2, TOP, L4, TRIGGER}
        self.assertEqual(remap.controls(allowed | {"Gamepad:Button:Start", "Gamepad:Button:LeftStickTouch"}), allowed)
        stock = {"source_event": remap.event(TOP), "target_events": [remap.event(L4), remap.event(QAM)]}
        with patch.object(remap, "stock_profile", return_value={"mapping": [stock]}):
            rows = remap.profile(NAME, {A: L4, UP: TRIGGER})["mapping"]
        self.assertIn({**stock, "target_events": [remap.event(QAM)]}, rows)
        self.assertIn({"name": "Disable " + TRIGGER, "source_event": remap.event(TRIGGER), "target_events": []}, rows)


class ControllerProfiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = controller_index.integrated_controllers(USR / "share/inputplumber/devices", {
            "raw": {f"KEY:{ecodes.BTN_EAST}": ["Gamepad:Button:East"]},
            "targets": {XBOX: [A, HOME, QAM, TRIGGER], DECK: [A, HOME, QAM, L4, SHOT, LEFT, RIGHT]},
        })

    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        stock = folder / "default"
        stock.write_text(yaml.safe_dump({"mapping": [
            {"source_event": remap.event(QAM2), "target_events": [remap.event(SHOT)]}]}))
        self.enterContext(patch.multiple(controller, CONFIG=folder / "controller.conf",
            device_env=lambda: {"ARMADA_IP_TARGETS": f"{XBOX},{DECK}"}, objects=lambda: self.devices, call=self.call))
        self.enterContext(patch.multiple(remap, DEFAULT=str(stock), integrated=lambda: self.index))
        controller.save_mode("custom", XBOX)
        self.keys = [ecodes.BTN_EAST, ecodes.BTN_Z]
        pad = dict(DevicePath="/dev/input/event1", Name="AYANEO Controller", IdVendor="4001",
                   IdProduct="0428", SupportedKeys=self.keys)
        keys = dict(DevicePath="/dev/input/event2", Name="aya-keys", SupportedKeys=[ecodes.KEY_PROG3])
        self.props = dict(Name=NAME, SourceDevicePaths=[pad["DevicePath"], keys["DevicePath"]],
                          ProfilePath=remap.DEFAULT, Capabilities=["Gamepad:Button:East", QAM])
        self.devices = {"/pad": {controller.COMPOSITE: self.props}, "/keys": {remap.SOURCE: keys},
                        "/source": {remap.SOURCE: pad}}
        self.loaded = None
        self.call("/pad", controller.COMPOSITE, "SetTargetDevices", controller.emulation_modes()[XBOX])

    def call(self, path, interface, method, arg=None):
        self.assertEqual((path, interface), ("/pad", controller.COMPOSITE))
        if method == "SetTargetDevices":
            self.devices.update({key: {controller.TARGET: {"DeviceType": key}} for key in arg})
            self.props.update(TargetDevices=arg, TargetCapabilities=self.index["targets"][arg[0]])
        elif method == "GetProfileYaml":
            return (self.loaded,)
        elif method == "LoadProfileFromYaml":
            self.loaded = arg
            self.props.update(ProfilePath="", ProfileName=yaml.safe_load(arg)["name"])
        else:
            self.assertEqual((method, arg), ("LoadProfilePath", remap.DEFAULT))
            self.loaded = None
            self.props.update(ProfilePath=arg)

    def save(self, bindings, base=XBOX, previous=None):
        remap.controller_remapping({"change": dict(name=NAME, base=base, previous=previous or base, bindings=bindings)})

    def test_preview_and_live_validation(self):
        self.devices["/external"] = {controller.COMPOSITE: {**self.props, "Name": "External"}}
        click = "Gamepad:Button:LeftTrigger"
        self.props["Capabilities"].extend([LEFT, RIGHT])
        self.props["TargetCapabilities"] = []

        def attach(_):
            self.props.update(TargetCapabilities=[A, click, TRIGGER])

        with patch.object(remap.time, "sleep", side_effect=attach):
            state = remap.controller_remapping({})
        xbox, = state["profiles"][XBOX]
        self.assertEqual(state["defaultBase"], XBOX)
        self.assertEqual(set(xbox["inputs"]), {A, L4, TOP, QAM})
        self.assertEqual(set(xbox["outputs"]), {A, TRIGGER})
        deck, = state["profiles"][DECK]
        self.assertTrue({HOME, QAM, SHOT, L4} <= set(deck["outputs"]))
        self.assertIn(LEFT, deck["inputs"])
        self.assertEqual(self.props["TargetDevices"][0], XBOX)
        self.props["TargetCapabilities"] = [A]
        for output in (click, TRIGGER, L4):
            with self.assertRaises(ValueError):
                self.save({A: output})

    def test_startup_waits_for_hardware(self):
        self.save({TOP: A})
        saved, keys = self.loaded, self.devices.pop("/keys")
        self.loaded = None
        self.props.update(ProfilePath=remap.DEFAULT)
        with patch.object(remap.time, "sleep", side_effect=lambda _: self.devices.update({"/keys": keys})):
            controller.apply_mode(startup=True)
        self.assertEqual(self.loaded, saved)

    def test_missing_input_restore_and_reconnect(self):
        for base, bindings in [(XBOX, {L4: A}), (DECK, {L4: QAM, QAM: L4})]:
            self.save(bindings, base, XBOX)
            self.keys.remove(ecodes.BTN_Z)
            with patch.object(remap, "time") as clock:
                clock.monotonic.return_value = float("inf")
                controller.apply_mode(startup=True)
            self.assertIsNone(self.loaded)
            self.assertEqual(remap.read_mappings(base)[NAME], bindings)
            self.keys.append(ecodes.BTN_Z)
            controller.apply_mode("custom")
            self.assertIsNotNone(self.loaded)

    def test_deck_requires_live_qam(self):
        with self.assertRaisesRegex(ValueError, "remapping.qamRequired"):
            self.save({QAM: "None"}, DECK, XBOX)
        self.props["Capabilities"].remove(QAM)
        with self.assertRaisesRegex(ValueError, "remapping.qamRequired"):
            self.save({}, DECK, XBOX)
        self.assertEqual(self.props["TargetDevices"][0], XBOX)
        self.save({L4: QAM}, DECK, XBOX)
        self.keys.remove(ecodes.BTN_Z)
        with self.assertRaisesRegex(ValueError, "remapping.qamRequired"):
            self.save({L4: QAM, TOP: A}, DECK)

    def test_failed_switch_rolls_back_profile_target_and_disk(self):
        self.save({L4: A})
        previous = self.loaded
        with patch.object(remap, "DEFAULT", "missing"), self.assertRaises(OSError):
            self.save({}, DECK, XBOX)
        with patch.object(controller, "save_mode", side_effect=OSError), self.assertRaises(OSError):
            self.save({A: L4}, DECK, XBOX)
        self.assertEqual(controller.settings(), ("custom", XBOX))
        self.assertEqual(self.props["TargetDevices"][0], XBOX)
        self.assertEqual(self.loaded, previous)
        self.assertEqual(remap.read_mappings(DECK), {})
        self.save({}, DECK, XBOX)
        with self.assertRaises(ValueError):
            self.save({})
        self.save({}, XBOX, DECK)
        self.assertEqual(remap.read_mappings(XBOX), {})

    def test_damaged_base_is_only_replaced_on_save(self):
        path = remap.mappings_path(DECK)
        for bad in ("{", '{"Pad": []}', '{"Pad": {"Gamepad:Button:South": "bad"}}'):
            path.write_text(bad)
            profiles = remap.controller_remapping({})["profiles"]
            self.assertFalse(profiles[XBOX][0]["damaged"])
            self.assertTrue(profiles[DECK][0]["damaged"])
            self.assertEqual(path.read_text(), bad)
        self.save({}, DECK, XBOX)
        self.assertEqual(remap.read_mappings(DECK), {})
        self.assertEqual(next(path.parent.glob("*.bak")).read_text(), bad)

    def test_standard_mode_is_independent(self):
        self.save({L4: A})
        with patch.object(remap, "integrated", side_effect=FileNotFoundError):
            controller.apply_mode(DECK)
            self.assertIsNone(self.loaded)
            with self.assertRaises(FileNotFoundError):
                controller.apply_mode("custom")
        controller.apply_mode("custom")
        self.assertIsNotNone(self.loaded)
        self.props.update(ProfilePath="", ProfileName="Other")
        with self.assertRaisesRegex(ValueError, "remapping.otherProfile"):
            self.save({})
        controller.apply_mode(XBOX)
        self.assertEqual(self.props["ProfileName"], "Other")


if __name__ == "__main__":
    unittest.main()
