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


if __name__ == "__main__":
    unittest.main()
