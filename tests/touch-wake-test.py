#!/usr/bin/env python3
import importlib.machinery
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "system_files/usr/libexec/armada/touch-wake"
sys.path.insert(0, str(ROOT / "system_files/usr/lib/armada"))
loader = importlib.machinery.SourceFileLoader(
    "touch_wake_control", str(ROOT / "system_files/usr/libexec/armada/armada-control"),
)
spec = importlib.util.spec_from_loader(loader.name, loader)
control = importlib.util.module_from_spec(spec)
loader.exec_module(control)


class TouchWakeTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.config = root / "touch-wake.conf"
        self.devices = root / "edt_ft5x06"
        self.env = {
            **os.environ,
            "ARMADA_TOUCH_WAKE_CONFIG": str(self.config),
            "ARMADA_TOUCH_WAKE_DEVICES": str(self.devices),
        }
        for target, replacement in (
            ("TOUCH_WAKE_CONFIG", self.config),
            ("TOUCH_WAKE_DEVICES", self.devices),
            ("run", lambda command, timeout=20: self.apply()),
        ):
            mock = patch.object(control, target, replacement)
            mock.start()
            self.addCleanup(mock.stop)

    def device(self, name, state):
        attr = self.devices / name / "power/wakeup"
        attr.parent.mkdir(parents=True)
        attr.write_text(state, encoding="utf-8")
        return attr

    def apply(self):
        subprocess.run([str(TOOL)], env=self.env, check=True)

    def test_a_touchscreen_that_cannot_wake_is_not_supported(self):
        (self.devices / "4-0038/power").mkdir(parents=True)
        self.assertEqual(control.action_get_touch_wake({}), {"supported": False, "enabled": False})
        with self.assertRaises(RuntimeError):
            control.action_set_touch_wake_enabled({"enabled": True})
        self.assertFalse(self.config.exists())
        self.config.write_text("enabled=1\n", encoding="utf-8")
        self.apply()
        self.assertFalse((self.devices / "4-0038/power/wakeup").exists())

    def test_off_until_enabled(self):
        attr = self.device("4-0038", "enabled\n")
        self.apply()
        self.assertEqual(attr.read_text(encoding="utf-8"), "disabled\n")
        self.assertEqual(control.action_get_touch_wake({}), {"supported": True, "enabled": False})

    def test_the_switch_is_kept_and_applied(self):
        attr = self.device("4-0038", "disabled\n")
        for enabled in (True, False, True):
            self.assertEqual(
                control.action_set_touch_wake_enabled({"enabled": enabled}),
                {"supported": True, "enabled": enabled},
            )
            self.assertEqual(attr.read_text(encoding="utf-8"), ("enabled" if enabled else "disabled") + "\n")
            self.assertEqual(self.config.read_text(encoding="utf-8"), f"enabled={int(enabled)}\n")
        attr.write_text("enabled\n", encoding="utf-8")
        self.config.write_text("enabled=0\n", encoding="utf-8")
        self.apply()
        self.assertEqual(attr.read_text(encoding="utf-8"), "disabled\n")

    def test_only_a_boolean_is_accepted(self):
        self.device("4-0038", "disabled\n")
        for value in (None, 1, "1"):
            with self.assertRaises(ValueError):
                control.action_set_touch_wake_enabled({"enabled": value})

    def test_without_a_touchscreen_nothing_happens(self):
        self.apply()
        self.assertEqual(control.action_get_touch_wake({}), {"supported": False, "enabled": False})


if __name__ == "__main__":
    unittest.main()
