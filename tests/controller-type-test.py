#!/usr/bin/env python3
"""controller-type sends a fixed target set instead of reading the live targets back."""

import importlib.machinery
import importlib.util
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "system_files/usr/libexec/armada/controller-type"

loader = importlib.machinery.SourceFileLoader("controller_type", str(SCRIPT))
spec = importlib.util.spec_from_loader("controller_type", loader)
ct = importlib.util.module_from_spec(spec)
loader.exec_module(ct)

assert ct.target_devices("deck-uhid") == ["deck-uhid", "keyboard", "mouse"]
assert ct.target_devices("ds5") == ["ds5", "keyboard", "mouse"]
assert ct.target_devices("xbox-series") == ["xbox-series", "keyboard", "mouse", "touchpad"]
assert ct.target_devices("xb360") == ["xb360", "keyboard", "mouse", "touchpad"]

import subprocess

calls = []
# What fake_run simulates: the loaded rsinput's parameters (None while unloaded), whether
# InputPlumber is masked, and commands that fail once.
sim = {"params": {}, "masked": False, "fail": set(), "calibration_rc": 0}


def module_options():
    """The options modprobe would pass, from the direct-mode file."""
    options = {}
    if ct.DIRECT_MODPROBE.exists():
        for word in ct.DIRECT_MODPROBE.read_text(encoding="utf-8").split()[2:]:
            name, _, value = word.partition("=")
            options[name] = value
    return options


def fake_run(command, **kwargs):
    calls.append(command)
    key = " ".join(command)
    if key in sim["fail"]:
        sim["fail"].discard(key)
        raise subprocess.CalledProcessError(1, command)
    stdout = ""
    if command[:2] == ["modprobe", "-r"]:
        sim["params"] = None
    elif command[0] == "modprobe":
        sim["params"] = {name: {"1": "Y", "0": "N"}.get(value, value) if name not in ("paddle_left", "paddle_right") else value
                         for name, value in {**ct.DIRECT_OFF, **module_options()}.items()}
    elif command[:2] == ["systemctl", "mask"]:
        sim["masked"] = True
    elif command[:2] == ["systemctl", "unmask"]:
        sim["masked"] = False
    elif command[:2] == ["systemctl", "is-enabled"]:
        stdout = "masked\n" if sim["masked"] else "enabled\n"
    elif command == [ct.CALIBRATION]:
        return subprocess.CompletedProcess(command, sim["calibration_rc"], "", "")
    if sim["params"] is not None and RSINPUT_DIR is not None:
        RSINPUT_DIR.mkdir(parents=True, exist_ok=True)
        for f in RSINPUT_DIR.iterdir():
            f.unlink()
        for name, value in sim["params"].items():
            (RSINPUT_DIR / name).write_text(value + "\n", encoding="utf-8")
    elif RSINPUT_DIR is not None and RSINPUT_DIR.exists():
        for f in RSINPUT_DIR.iterdir():
            f.unlink()
        RSINPUT_DIR.rmdir()
    return subprocess.CompletedProcess(command, 0, stdout, "")


RSINPUT_DIR = None


ct.composite_paths = lambda: ["/org/shadowblip/InputPlumber/CompositeDevice0"]
ct.subprocess.run = fake_run
assert ct.apply_type("deck-uhid")
assert calls == [[
    "busctl", "--system", "call", ct.SERVICE, "/org/shadowblip/InputPlumber/CompositeDevice0",
    ct.IFACE, "SetTargetDevices", "as", "3", "deck-uhid", "keyboard", "mouse",
]], calls

# Direct mode masks InputPlumber, starts the motion service and skips the D-Bus apply.
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    ct.DIRECT_FLAG = tmp / "direct-input"
    ct.DIRECT_PENDING = tmp / "direct-input.pending"
    ct.DIRECT_MODPROBE = tmp / "modprobe.d" / "armada-direct.conf"
    ct.PADDLES_CONFIG = tmp / "direct-paddles.conf"
    ct.PADDLES_NODE = tmp / "gpio-keys-paddles"
    ct.device_env_value = lambda name: "0,-1,0,1,0,0,0,0,1" if name == "ARMADA_DIRECT_IMU_MATRIX" else ""
    ct.CONFIG = tmp / "controller.conf"
    RSINPUT_DIR = ct.RSINPUT_PARAMETERS = tmp / "rsinput-parameters"
    sim.update(params=dict(ct.DIRECT_OFF), masked=False)
    fake_run(["true"])
    calls.clear()
    ct.INPUTPLUMBER_RULES = tmp / "rules.d"
    ct.INPUTPLUMBER_RULES.mkdir()
    stale = ct.INPUTPLUMBER_RULES / "50-inputplumber-hide-event5-early.rules"
    stale.write_text("", encoding="utf-8")
    ct.available_types = lambda: ["deck-uhid", "xbox-series", "xb360", "ds5", "direct"]
    ct.direct_nodes = lambda: ["/sys/class/input/event5"]
    calls.clear()
    assert ct.main(["controller-type", "set", "direct"]) == 0
    assert ct.DIRECT_FLAG.exists()
    assert not stale.exists()
    assert ["systemctl", "mask", "--now", "inputplumber.service"] in calls, calls
    assert ["udevadm", "trigger", "--action=add", "/sys/class/input/event5"] in calls, calls
    assert ct.DIRECT_MODPROBE.read_text(encoding="utf-8") == "options rsinput xbox_face_codes=1 forward_paddles=1 qam_chord=1 paddle_left=304 paddle_right=305 motion_sensors=1\n"
    # rsinput reloads with the motion node before udev re-adds the gamepad.
    assert calls.index(["modprobe", "-r", "rsinput"]) < calls.index(["modprobe", "rsinput"]) \
        < calls.index(["udevadm", "trigger", "--action=add", "/sys/class/input/event5"]), calls
    assert calls[-1] == ["systemctl", "restart", "armada-direct-motion.service"], calls
    assert not any(c[0] == "busctl" for c in calls), calls
    assert ct.load_type(ct.available_types()) == "direct"

    # At boot an intact direct mode is only checked, nothing is changed.
    calls.clear()
    assert ct.main(["controller-type", "apply"]) == 0
    assert calls == [["systemctl", "is-enabled", "inputplumber.service"]], calls

    # Rebinding the paddles in direct mode rewrites the options and reloads rsinput once.
    calls.clear()
    assert ct.main(["controller-type", "paddles", "lb", "rb"]) == 0
    assert ct.PADDLES_CONFIG.read_text(encoding="utf-8") == "left=lb\nright=rb\n"
    assert "paddle_left=310 paddle_right=311" in ct.DIRECT_MODPROBE.read_text(encoding="utf-8")
    assert calls.count(["modprobe", "rsinput"]) == 1, calls
    assert ct.main(["controller-type", "paddles", "lb", "nope"]) == 2
    assert ct.main(["controller-type", "paddles", "a", "b"]) == 0

    # Steam Input needs the Xbox Elite id to remap back paddles, so only devices that have them use it.
    ct.PADDLES_NODE.touch()
    assert ct.main(["controller-type", "apply"]) == 0
    assert "paddle_left=304 paddle_right=305 xbox_elite=1" in ct.DIRECT_MODPROBE.read_text(encoding="utf-8")
    assert ct.rsinput_runs_with({"xbox_elite": "1"})

    calls.clear()
    assert ct.main(["controller-type", "set", "deck-uhid"]) == 0
    assert not ct.DIRECT_FLAG.exists()
    assert not ct.DIRECT_MODPROBE.exists()
    assert ["modprobe", "rsinput"] in calls, calls
    assert calls.index(["systemctl", "stop", "armada-direct-motion.service"]) \
        < calls.index(["systemctl", "unmask", "inputplumber.service"]) \
        < calls.index(["systemctl", "start", "inputplumber.service"]), calls
    assert calls[-1][0] == "busctl", calls
    assert ct.load_type(ct.available_types()) == "deck-uhid"

    # A reload is checked against the loaded module, not the options file: rsinput comes back
    # without the options (modprobe fails after the removal), so the next set reloads again.
    sim["fail"].add("modprobe rsinput")
    try:
        ct.main(["controller-type", "set", "direct"])
        raise AssertionError("set direct succeeded with rsinput not loaded")
    except subprocess.CalledProcessError:
        pass
    assert ct.DIRECT_MODPROBE.exists() and sim["params"] is None
    calls.clear()
    assert ct.main(["controller-type", "set", "direct"]) == 0
    assert ["modprobe", "rsinput"] in calls, calls
    assert ct.rsinput_runs_with(ct.direct_options())

    # Every reload puts the saved calibration back; one that fails does not stop the switch.
    assert calls.index(["modprobe", "rsinput"]) < calls.index([ct.CALIBRATION]), calls
    sim["calibration_rc"] = 1
    calls.clear()
    assert ct.main(["controller-type", "paddles", "x", "y"]) == 0
    assert [ct.CALIBRATION] in calls and ct.rsinput_runs_with({"paddle_left": "307"}), calls
    sim["calibration_rc"] = 0
    # Nothing changed: no reload.
    calls.clear()
    assert ct.main(["controller-type", "paddles", "x", "y"]) == 0
    assert ["modprobe", "rsinput"] not in calls, calls

    # A teardown cut short after the flag went: the next selection finishes it.
    sim["fail"].add("udevadm control --reload")
    try:
        ct.main(["controller-type", "set", "deck-uhid"])
        raise AssertionError("set deck-uhid succeeded although the teardown failed")
    except subprocess.CalledProcessError:
        pass
    assert not ct.DIRECT_FLAG.exists() and sim["masked"]
    calls.clear()
    assert ct.main(["controller-type", "set", "xb360"]) == 0
    assert not sim["masked"] and ["systemctl", "start", "inputplumber.service"] in calls, calls
    assert ct.load_type(ct.available_types()) == "xb360"

    # The same at boot: the choice was saved before the teardown failed, so apply finishes it.
    assert ct.main(["controller-type", "set", "direct"]) == 0
    sim["fail"].add("udevadm control --reload")
    try:
        ct.main(["controller-type", "set", "ds5"])
    except subprocess.CalledProcessError:
        pass
    assert ct.load_type(ct.available_types()) == "ds5"
    calls.clear()
    assert ct.main(["controller-type", "apply"]) == 0
    assert not sim["masked"] and ["systemctl", "start", "inputplumber.service"] in calls, calls

    # A teardown whose rsinput reload fails after the removal: the next selection loads it again.
    assert ct.main(["controller-type", "set", "direct"]) == 0
    sim["fail"].add("modprobe rsinput")
    try:
        ct.main(["controller-type", "set", "xb360"])
    except subprocess.CalledProcessError:
        pass
    assert sim["params"] is None and sim["masked"]
    calls.clear()
    assert ct.main(["controller-type", "set", "xb360"]) == 0
    assert ["modprobe", "rsinput"] in calls and ct.rsinput_runs_with(ct.DIRECT_OFF), calls
    assert not sim["masked"]

    # A failed switch between InputPlumber targets keeps the previous choice.
    assert ct.main(["controller-type", "set", "xb360"]) == 0
    composite_paths, sleep = ct.composite_paths, ct.time.sleep
    ct.composite_paths, ct.time.sleep = (lambda: []), (lambda seconds: None)
    assert ct.main(["controller-type", "set", "ds5"]) == 1
    ct.composite_paths, ct.time.sleep = composite_paths, sleep
    assert ct.load_type(ct.available_types()) == "xb360"

    # Direct saved but not in place (its rsinput reload failed): boot puts it in place.
    sim["fail"].add("modprobe rsinput")
    try:
        ct.main(["controller-type", "set", "direct"])
    except subprocess.CalledProcessError:
        pass
    assert ct.load_type(ct.available_types()) == "direct" and not ct.direct_intact()
    calls.clear()
    assert ct.main(["controller-type", "apply"]) == 0
    assert ct.direct_intact(), calls
    # A switch to direct cut short after rsinput reloaded (udev failed): everything else is in place,
    # but it is not taken as complete, and boot finishes it.
    assert ct.main(["controller-type", "set", "deck-uhid"]) == 0
    sim["fail"].add("udevadm control --reload")
    try:
        ct.main(["controller-type", "set", "direct"])
    except subprocess.CalledProcessError:
        pass
    assert ct.DIRECT_FLAG.exists() and sim["masked"] and ct.rsinput_runs_with(ct.direct_options()) and not ct.direct_intact()
    calls.clear()
    assert ct.main(["controller-type", "apply"]) == 0
    assert ["systemctl", "restart", "armada-direct-motion.service"] in calls and ct.direct_intact(), calls
    # and an intact direct mode is left alone at boot
    calls.clear()
    assert ct.main(["controller-type", "apply"]) == 0
    assert not any(c[0] in ("modprobe", "udevadm") or c[:2] == ["systemctl", "restart"] for c in calls), calls
    assert ct.main(["controller-type", "set", "deck-uhid"]) == 0

    # Nothing of direct mode left: no teardown steps.
    calls.clear()
    assert ct.main(["controller-type", "set", "deck-uhid"]) == 0
    assert not any(c[:2] in (["systemctl", "stop"], ["systemctl", "unmask"]) for c in calls), calls

# A device without ARMADA_DIRECT_IMU_MATRIX gets the face codes and paddles but no motion node.
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    ct.DIRECT_FLAG = tmp / "direct-input"
    ct.DIRECT_PENDING = tmp / "direct-input.pending"
    ct.CONFIG = tmp / "controller.conf"
    ct.INPUTPLUMBER_RULES = tmp / "rules.d"
    ct.INPUTPLUMBER_RULES.mkdir()
    ct.DIRECT_MODPROBE = tmp / "modprobe.d" / "armada-direct.conf"
    ct.PADDLES_CONFIG = tmp / "direct-paddles.conf"
    ct.PADDLES_NODE = tmp / "gpio-keys-paddles"
    ct.device_env_value = lambda name: ""
    RSINPUT_DIR = ct.RSINPUT_PARAMETERS = tmp / "rsinput-parameters"
    sim.update(params=dict(ct.DIRECT_OFF), masked=False)
    fake_run(["true"])
    calls.clear()
    assert ct.main(["controller-type", "set", "direct"]) == 0
    assert ct.DIRECT_MODPROBE.read_text(encoding="utf-8") == "options rsinput xbox_face_codes=1 forward_paddles=1 qam_chord=1 paddle_left=304 paddle_right=305\n"
    assert ["modprobe", "rsinput"] in calls, calls
    calls.clear()
    assert ct.main(["controller-type", "set", "deck-uhid"]) == 0
    assert not ct.DIRECT_MODPROBE.exists()
    assert ["modprobe", "rsinput"] in calls, calls

print("controller-type tests passed")
