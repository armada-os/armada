#!/usr/bin/env bash

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

python3 - "$ROOT" "$WORK" <<'PYEOF'
import importlib.machinery
import importlib.util
import os
import pathlib
import subprocess
import sys

root = pathlib.Path(sys.argv[1])
work = pathlib.Path(sys.argv[2])
lib = root / "system_files/usr/lib/armada"
sys.path.insert(0, str(lib))
import armada_perf  # noqa: F401
import armada_vibration

control_path = root / "system_files/usr/libexec/armada/armada-control"
loader = importlib.machinery.SourceFileLoader("armada_control", str(control_path))
spec = importlib.util.spec_from_loader("armada_control", loader)
control = importlib.util.module_from_spec(spec)
loader.exec_module(control)

control.SLEEP_CONFIG = work / "sleep.conf"
armada_vibration.CONFIG = work / "vibration.conf"
armada_vibration.BACKENDS = (work / "missing-vibration-level", work / "vibration_level")
control.NM_IGNORE_SLEEP = work / "ignore-sleep"
control.MEM_SLEEP_PATH = work / "mem_sleep"
control.MEM_SLEEP_PATH.write_text("[s2idle] deep\n")
control.BOTTOM_SCREEN_BRIGHTNESS_PATH = work / "bottom-screen-brightness"
control.BOTTOM_SCREEN_BRIGHTNESS_SYNC_PATH = work / "bottom-screen-brightness-sync"
control.BACKLIGHT_ROOT = work / "backlight"
control.is_gamescope_running = lambda: True
control.DRM_ROOT = work / "drm"
secondary_connector = control.DRM_ROOT / "card0-DSI-1"
secondary_connector.mkdir(parents=True)
(secondary_connector / "enabled").write_text("disabled\n")
secondary_backlight = control.BACKLIGHT_ROOT / "secondary"
secondary_backlight.mkdir(parents=True)
(secondary_backlight / "brightness").write_text("128\n")
(secondary_backlight / "max_brightness").write_text("255\n")


class Result:
    def __init__(self, returncode):
        self.returncode = returncode


unit_state = {"enabled": False}
bottom_starts = []
systemctl_calls = []


def fake_session_systemctl(*args, check=True, timeout=30):
    systemctl_calls.append(args)
    if args[:2] == ("is-enabled", "--quiet"):
        return Result(0 if unit_state["enabled"] else 1)
    if args[0] == "enable":
        unit_state["enabled"] = True
    elif args[0] == "disable":
        unit_state["enabled"] = False
    return Result(0)


control.session_systemctl = fake_session_systemctl
control.start_bottom_screen = lambda: bottom_starts.append(True)
control.device_env = lambda: {
    "ARMADA_SECONDARY_CONNECTOR": "DSI-1",
    "ARMADA_SECONDARY_BACKLIGHT": "secondary",
    "ARMADA_SECONDARY_TOUCHSCREEN": "bottom_touchscreen",
}
assert control.action_get_bottom_screen_enabled({}) == {"enabled": False}
assert control.action_set_bottom_screen_enabled({"enabled": True}) == {"enabled": True}
assert ("enable", control.BOTTOM_SCREEN_SERVICE) in systemctl_calls
assert bottom_starts == [True]
assert control.action_set_bottom_screen_enabled({"enabled": False}) == {"enabled": False}
assert ("disable", "--now", control.BOTTOM_SCREEN_SERVICE) in systemctl_calls

assert bottom_starts == [True]

control.device_env = lambda: {}
try:
    control.action_set_bottom_screen_enabled({"enabled": True})
except RuntimeError:
    pass
else:
    raise AssertionError("unsupported bottom screen was enabled")

try:
    control.action_set_bottom_screen_enabled({"enabled": "yes"})
except ValueError:
    pass
else:
    raise AssertionError("invalid bottom-screen state was accepted")

control.device_env = lambda: {
    "ARMADA_SECONDARY_BACKLIGHT": "secondary",
    "ARMADA_SECONDARY_CONNECTOR": "DSI-1",
}
assert control.action_get_bottom_screen_brightness({}) == {
    "supported": True,
    "brightness": 50,
    "active": False,
    "sync": True,
}
(secondary_connector / "enabled").write_text("enabled\n")
assert control.action_get_bottom_screen_brightness({})["active"] is True
(secondary_connector / "enabled").write_text("disabled\n")
assert control.action_set_bottom_screen_brightness({"brightness": 40}) == {"brightness": 40}
assert (secondary_backlight / "brightness").read_text() == "102\n"
assert control.BOTTOM_SCREEN_BRIGHTNESS_PATH.read_text() == "40\n"

# Sync defaults to on and leaves the panel to the Steam helper.
(secondary_backlight / "brightness").write_text("255\n")
control.restore_bottom_screen_brightness()
assert (secondary_backlight / "brightness").read_text() == "255\n"

helper_calls = []
control.run = lambda command, timeout=20: helper_calls.append(command)
control.session_user_command = lambda *command: list(command)
# Turning sync off restores the saved level; turning it on replays Steam's last request.
assert control.action_set_bottom_screen_brightness_sync({"enabled": False}) == {"enabled": False}
assert (secondary_backlight / "brightness").read_text() == "102\n"
assert helper_calls == []
(secondary_backlight / "brightness").write_text("255\n")
assert control.action_set_bottom_screen_brightness_sync({"enabled": True}) == {"enabled": True}
assert control.action_get_bottom_screen_brightness({})["brightness"] == 40
[replay] = helper_calls
control.is_gamescope_running = lambda: False
control.action_set_bottom_screen_brightness_sync({"enabled": True})
assert helper_calls == [replay]
control.is_gamescope_running = lambda: True
(work / "armada-backlight-request").write_text("ae94000.dsi.0 128\n")
script = replay[-1].replace(control.STEAM_BACKLIGHT_HELPER, "echo")
assert subprocess.check_output(["bash", "-c", script], text=True, env=dict(os.environ, XDG_RUNTIME_DIR=str(work))) == (
    "/sys/class/backlight/ae94000.dsi.0/brightness 128\n")
try:
    control.action_set_bottom_screen_brightness_sync({"enabled": 1})
except ValueError:
    pass
else:
    raise AssertionError("invalid brightness sync state was accepted")
control.action_set_bottom_screen_brightness_sync({"enabled": False})

# Driver and session changes can reset the backlight; the saved preference wins.
(secondary_backlight / "brightness").write_text("255\n")
control.restore_bottom_screen_brightness()
assert (secondary_backlight / "brightness").read_text() == "102\n"

# Missing and malformed preferences leave the hardware's current value alone.
control.BOTTOM_SCREEN_BRIGHTNESS_PATH.unlink()
(secondary_backlight / "brightness").write_text("128\n")
control.restore_bottom_screen_brightness()
assert (secondary_backlight / "brightness").read_text() == "128\n"
control.BOTTOM_SCREEN_BRIGHTNESS_PATH.write_text("invalid\n")
control.restore_bottom_screen_brightness()
assert (secondary_backlight / "brightness").read_text() == "128\n"

secondary_backlight_4096 = control.BACKLIGHT_ROOT / "secondary-4096"
secondary_backlight_4096.mkdir()
(secondary_backlight_4096 / "brightness").write_text("4096\n")
(secondary_backlight_4096 / "max_brightness").write_text("4096\n")
control.device_env = lambda: {"ARMADA_SECONDARY_BACKLIGHT": "secondary-4096"}
assert control.action_set_bottom_screen_brightness({"brightness": 25}) == {"brightness": 25}
assert (secondary_backlight_4096 / "brightness").read_text() == "1024\n"
assert control.BOTTOM_SCREEN_BRIGHTNESS_PATH.read_text() == "25\n"

for invalid in (True, "40", -1, 101):
    try:
        control.action_set_bottom_screen_brightness({"brightness": invalid})
    except ValueError:
        pass
    else:
        raise AssertionError("invalid bottom-screen brightness was accepted")

control.device_env = lambda: {}
assert control.action_get_bottom_screen_brightness({}) == {
    "supported": False,
    "brightness": 0,
    "active": False,
    "sync": False,
}
try:
    control.action_set_bottom_screen_brightness({"brightness": 50})
except RuntimeError:
    pass
else:
    raise AssertionError("unsupported bottom-screen brightness was changed")

# Vibration level persists and applies to the haptics class node.
assert control.action_get_vibration_level({}) == {"supported": False, "level": "medium"}
try:
    control.action_set_vibration_level({"level": "strong"})
except RuntimeError:
    pass
else:
    raise AssertionError("vibration level was set without hardware support")
assert not armada_vibration.CONFIG.exists()
(work / "vibration_level").write_text("medium\n")
assert control.action_get_vibration_level({}) == {"supported": True, "level": "medium"}
assert control.action_set_vibration_level({"level": "strong"}) == {"supported": True, "level": "strong"}
assert (work / "vibration_level").read_text() == "strong\n"
assert armada_vibration.CONFIG.read_text() == "vibration_level=strong\n"
# A saved level is restored when the backend appears with the driver default.
(work / "vibration_level").write_text("low\n")
assert control.action_get_vibration_level({}) == {"supported": True, "level": "strong"}
assert (work / "vibration_level").read_text() == "strong\n"
# A rejected live write leaves the saved preference unchanged.
live_backend = armada_vibration.backend
class FailingBackend:
    def is_file(self):
        return True
    def read_text(self, *args, **kwargs):
        return "strong\n"
    def write_text(self, *args, **kwargs):
        raise OSError("denied")
armada_vibration.backend = lambda: FailingBackend()
try:
    try:
        control.action_set_vibration_level({"level": "low"})
    except RuntimeError:
        pass
    else:
        raise AssertionError("failed live vibration write was accepted")
finally:
    armada_vibration.backend = live_backend
assert armada_vibration.CONFIG.read_text() == "vibration_level=strong\n"
# A failed save restores the previous live value.
def fail_write_config(text):
    raise OSError("disk full")
saved_write_config = armada_vibration._write_config
armada_vibration._write_config = fail_write_config
try:
    try:
        control.action_set_vibration_level({"level": "low"})
    except RuntimeError:
        pass
    else:
        raise AssertionError("failed vibration config save was accepted")
finally:
    armada_vibration._write_config = saved_write_config
assert (work / "vibration_level").read_text() == "strong\n"
assert armada_vibration.CONFIG.read_text() == "vibration_level=strong\n"
for invalid in ("hight", "max", None):
    try:
        control.action_set_vibration_level({"level": invalid})
    except ValueError:
        pass
    else:
        raise AssertionError("invalid vibration level was accepted")
    assert armada_vibration.CONFIG.read_text() == "vibration_level=strong\n"

plugin_lib = root / "decky/armada-control/py_modules"
sys.path.insert(0, str(plugin_lib))
from armada_control import system as plugin_system

def fake_plugin_call(action, **payload):
    if action == "get_bottom_screen_brightness":
        return {"supported": True, "brightness": 50, "active": True}
    if action == "set_bottom_screen_brightness":
        return {"brightness": int(payload["brightness"])}
    if action == "get_vibration_level":
        return {"supported": True, "level": "medium"}
    if action == "set_vibration_level":
        return {"supported": True, "level": payload["level"]}
    return {"enabled": action == "get_bottom_screen_enabled" or bool(payload.get("enabled"))}


plugin_system.call = fake_plugin_call
assert plugin_system.bottom_screen_enabled()
assert plugin_system.set_bottom_screen_enabled(True)
assert plugin_system.bottom_screen_brightness() == 50
assert plugin_system.bottom_screen_active()
assert plugin_system.set_bottom_screen_brightness(40) == 40
assert plugin_system.set_bottom_screen_brightness_sync(True)
assert plugin_system.vibration_state() == {"supported": True, "level": "medium"}
assert plugin_system.set_vibration_level("strong") == "strong"
try:
    plugin_system.set_vibration_level("max")
except ValueError:
    pass
else:
    raise AssertionError("invalid vibration level reached the daemon")

plugin_system.MEM_SLEEP_PATH = control.MEM_SLEEP_PATH
assert plugin_system.sleep_modes() == [
    {"data": "s2idle", "label": "Native"},
    {"data": "fake", "label": "Fake"},
]

control.SLEEP_CONFIG.write_text("future_sleep_setting=keep\n")
control.NM_IGNORE_SLEEP.touch()
assert control.action_set_sleep_mode({"value": "s2idle"}) == {"value": "s2idle"}
assert control.MEM_SLEEP_PATH.read_text() == "s2idle\n"
assert control.SLEEP_CONFIG.read_text() == (
    "future_sleep_setting=keep\nsuspend_mode=s2idle\n"
)
assert not control.NM_IGNORE_SLEEP.exists()

assert control.action_set_sleep_mode({"value": "fake"}) == {"value": "fake"}
assert control.SLEEP_CONFIG.read_text() == (
    "future_sleep_setting=keep\nsuspend_mode=fake\n"
)
assert control.NM_IGNORE_SLEEP.exists()

control.MEM_SLEEP_PATH.write_text("[s2idle] deep\n")
try:
    control.action_set_sleep_mode({"value": "deep"})
except RuntimeError:
    pass
else:
    raise AssertionError("retired deep sleep setting was accepted")

control.MEM_SLEEP_PATH.write_text("[deep]\n")
assert plugin_system.sleep_modes() == [{"data": "fake", "label": "Fake"}]
try:
    control.action_set_sleep_mode({"value": "s2idle"})
except RuntimeError:
    pass
else:
    raise AssertionError("unavailable s2idle sleep setting was accepted")
PYEOF

grep -Fq 'After=armada-device-quirks.service inputplumber.service armada-powerd.service' \
    "$ROOT/system_files/usr/lib/systemd/system/armada-control.service"

DEVICE_ENV="$ROOT/system_files/usr/libexec/armada/device-env"
DEVICE_QUIRKS="$ROOT/system_files/usr/libexec/armada/device-quirks"
DISPATCH="$ROOT/system_files/usr/libexec/armada/suspend-dispatch"

device_env() {
    env ARMADA_DEVICE_DIR="$ROOT/system_files/usr/lib/armada/devices" \
        ARMADA_MODEL="$1" ARMADA_SLEEP_CONFIG="$WORK/sleep.conf" \
        ARMADA_MEM_SLEEP_PATH="$WORK/mem_sleep" \
        "$DEVICE_ENV" | grep -x "ARMADA_SUSPEND_MODE=$2" >/dev/null
}

env ARMADA_DEVICE_DIR="$ROOT/system_files/usr/lib/armada/devices" \
    ARMADA_MODEL="AYN Thor" ARMADA_SLEEP_CONFIG="$WORK/sleep.conf" \
    ARMADA_MEM_SLEEP_PATH="$WORK/mem_sleep" \
    "$ROOT/system_files/usr/libexec/armada/device-env" |
    grep -Fx 'ARMADA_SECONDARY_BACKLIGHT=ae94000.dsi.0' >/dev/null
env ARMADA_DEVICE_DIR="$ROOT/system_files/usr/lib/armada/devices" \
    ARMADA_MODEL="AYANEO Pocket DS" ARMADA_SLEEP_CONFIG="$WORK/sleep.conf" \
    ARMADA_MEM_SLEEP_PATH="$WORK/mem_sleep" \
    "$ROOT/system_files/usr/libexec/armada/device-env" |
    grep -Fx 'ARMADA_SECONDARY_BACKLIGHT=sy7758-backlight' >/dev/null

printf '[s2idle] deep\n' >"$WORK/mem_sleep"
printf 'suspend_mode=s2idle\n' >"$WORK/sleep.conf"
device_env "AYN Odin 2" s2idle

printf 'suspend_mode=deep\n' >"$WORK/sleep.conf"
device_env "AYN Odin 2" s2idle

printf 'suspend_mode = s2idle\nsuspend_mode = fake\n' >"$WORK/sleep.conf"
device_env "AYN Odin 2" fake

printf 'suspend_mode = fake' >"$WORK/sleep.conf"
device_env "AYN Odin 2" fake

rm -f "$WORK/sleep.conf"
device_env "AYN Odin 2" s2idle
device_env "Retroid Pocket 5" s2idle
device_env "AYN Odin 3" s2idle

printf '[deep]\n' >"$WORK/mem_sleep"
printf 'suspend_mode=s2idle\n' >"$WORK/sleep.conf"
device_env "Retroid Pocket 5" fake

printf 'suspend_mode=deep\n' >"$WORK/sleep.conf"
device_env "AYN Odin 2" fake

: >"$WORK/mem_sleep"
rm -f "$WORK/sleep.conf"
device_env "Retroid Pocket 5" fake

# Boot-time quirks reapply the saved mode and NetworkManager policy.
printf '[s2idle] deep\n' >"$WORK/mem_sleep"
printf 'future_sleep_setting=keep\nsuspend_mode=deep\n' >"$WORK/sleep.conf"
touch "$WORK/ignore-sleep"
env ARMADA_DEVICE_ENV="$DEVICE_ENV" \
    ARMADA_DEVICE_DIR="$ROOT/system_files/usr/lib/armada/devices" \
    ARMADA_MODEL="AYN Odin 2" ARMADA_SLEEP_CONFIG="$WORK/sleep.conf" \
    ARMADA_MEM_SLEEP_PATH="$WORK/mem_sleep" \
    ARMADA_NM_IGNORE_SLEEP="$WORK/ignore-sleep" \
    "$DEVICE_QUIRKS" >/dev/null
grep -x 's2idle' "$WORK/mem_sleep" >/dev/null
[[ "$(cat "$WORK/sleep.conf")" == "future_sleep_setting=keep
suspend_mode=s2idle" ]]
[[ ! -e "$WORK/ignore-sleep" ]]

printf '[s2idle] deep\n' >"$WORK/mem_sleep"
printf 'suspend_mode=fake\n' >"$WORK/sleep.conf"
env ARMADA_DEVICE_ENV="$DEVICE_ENV" \
    ARMADA_DEVICE_DIR="$ROOT/system_files/usr/lib/armada/devices" \
    ARMADA_MODEL="AYN Odin 2" ARMADA_SLEEP_CONFIG="$WORK/sleep.conf" \
    ARMADA_MEM_SLEEP_PATH="$WORK/mem_sleep" \
    ARMADA_NM_IGNORE_SLEEP="$WORK/ignore-sleep" \
    "$DEVICE_QUIRKS" >/dev/null
grep -Fx '[s2idle] deep' "$WORK/mem_sleep" >/dev/null
[[ -e "$WORK/ignore-sleep" ]]

printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "ARMADA_SUSPEND_MODE=%s\\n" "$TEST_SLEEP_MODE"' \
    >"$WORK/device-env"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "%s\\n" "$*" >"$TEST_SLEEP_CALL"' \
    >"$WORK/systemd-sleep"
printf '%s\n' \
    '#!/usr/bin/env bash' \
    'printf "%s\\n" "$*" >"$TEST_FAKE_SLEEP_CALL"' \
    >"$WORK/fake-suspend"
chmod +x "$WORK/device-env" "$WORK/systemd-sleep" "$WORK/fake-suspend"

dispatch() {
    rm -f "$WORK/sleep-call" "$WORK/fake-sleep-call"
    env TEST_SLEEP_MODE="$1" TEST_SLEEP_CALL="$WORK/sleep-call" \
        TEST_FAKE_SLEEP_CALL="$WORK/fake-sleep-call" \
        ARMADA_DEVICE_ENV="$WORK/device-env" \
        ARMADA_FAKE_SUSPEND="$WORK/fake-suspend" \
        ARMADA_MEM_SLEEP_PATH="$WORK/mem_sleep" \
        ARMADA_SYSTEMD_SLEEP="$WORK/systemd-sleep" \
        "$DISPATCH" 2>/dev/null
}

printf '[s2idle] deep\n' >"$WORK/mem_sleep"
dispatch s2idle
grep -x 's2idle' "$WORK/mem_sleep" >/dev/null
grep -x 'suspend' "$WORK/sleep-call" >/dev/null

printf '[s2idle] deep\n' >"$WORK/mem_sleep"
dispatch deep
grep -x 'sleep' "$WORK/fake-sleep-call" >/dev/null
[[ ! -e "$WORK/sleep-call" ]]

printf '[deep]\n' >"$WORK/mem_sleep"
dispatch s2idle
grep -x 'sleep' "$WORK/fake-sleep-call" >/dev/null
[[ ! -e "$WORK/sleep-call" ]]

# A device-env that resolves nothing must not reach real suspend.
printf '%s\n' '#!/usr/bin/env bash' 'exit 1' >"$WORK/device-env"
chmod +x "$WORK/device-env"
printf '[s2idle] deep\n' >"$WORK/mem_sleep"
dispatch s2idle
grep -x 'sleep' "$WORK/fake-sleep-call" >/dev/null
[[ ! -e "$WORK/sleep-call" ]]

echo "Armada Control settings tests passed"
