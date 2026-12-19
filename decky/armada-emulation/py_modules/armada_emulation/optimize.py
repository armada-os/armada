"""What the Optimize switches (resolution, quality, latency) write: each
emulator's data/layers/<id>/optimize.json names its values per screen class and
SoC.

The screen class is the largest built-in screen by its landscape resolution;
the SoC is the device profile's. A value is plain, per screen, per SoC, or per
screen and SoC; a SoC takes the value of the nearest one at or below it in that
table. The other layers' values may be keyed the same way (keyed, resolve)."""

from __future__ import annotations

import json
import math
import shlex
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Any

from . import cores, defs

SWITCHES = ("resolution", "quality", "latency")
SCREENS = {"1240x1080": (1240, 1080), "1280x960": (1280, 960), "1920x1080": (1920, 1080), "2560x1440": (2560, 1440)}
# By GPU, weakest first. The Duo's SM7750 is about an overclocked SM8250.
SOCS = ("SM8250", "SM7750", "SM8550", "SM8650", "SM8750")
DEVICE_ENV = Path("/usr/libexec/armada/device-env")
FILE = "optimize.json"
# A value that does not apply on this screen: the key is left alone.
SKIP = object()


def screen() -> str | None:
    """The class of the largest built-in screen, or None without one. A panel
    matching none goes to the nearest in shape, then height."""
    width, height = sorted(cores._screen(), reverse=True)
    if not height:
        return None
    for name, size in SCREENS.items():
        if size == (width, height):
            return name
    return min(SCREENS, key=lambda name: (round(abs(math.log((width / height) / (SCREENS[name][0] / SCREENS[name][1]))), 3),
                                          abs(height - SCREENS[name][1])))


@lru_cache(maxsize=1)
def device() -> dict[str, str]:
    """The device profile, or nothing off Armada."""
    try:
        output = subprocess.run([str(DEVICE_ENV)], capture_output=True, text=True, timeout=10, check=False).stdout
    except (OSError, subprocess.SubprocessError):
        return {}
    found = {}
    for line in output.splitlines():
        key, _, value = line.partition("=")
        try:
            found[key] = " ".join(shlex.split(value))
        except ValueError:
            continue
    return found


def soc() -> str | None:
    """ARMADA_SOC_CLASS, or None off Armada."""
    return device().get("ARMADA_SOC_CLASS") or None


def dual_screen() -> bool:
    """A second built-in screen. In Game mode an emulator still gets only the first."""
    return bool(device().get("ARMADA_SECONDARY_CONNECTOR"))


def _by_soc(values: dict[str, Any], chip: str | None) -> Any:
    listed = sorted(values, key=SOCS.index)
    rank = SOCS.index(chip) if chip in SOCS else -1
    below = [name for name in listed if SOCS.index(name) <= rank]
    return values[below[-1] if below else listed[0]]


def per_soc(value: dict[str, Any]) -> bool:
    """Keyed by SoC alone: the same on every screen."""
    return bool(value) and all(name in SOCS for name in value)


def keyed(value: Any) -> bool:
    """Per screen or per SoC. Any other dict is a config value of its own."""
    return isinstance(value, dict) and bool(value) and (per_soc(value) or all(name in SCREENS for name in value))


def resolve(value: Any, display: str | None, chip: str | None) -> Any:
    """The value for this screen and SoC, or SKIP."""
    if not isinstance(value, dict):
        return value
    if per_soc(value):
        return _by_soc(value, chip)
    if display not in value:
        return SKIP
    found = value[display]
    return _by_soc(found, chip) if isinstance(found, dict) else found


def chosen(app_id: str, settings: dict[str, Any]) -> list[str]:
    """The switches these settings turn on."""
    from . import prefs
    return [switch for switch in SWITCHES if settings[prefs.SWITCH_KEYS[switch]]]


def switches_on(app_id: str) -> list[str]:
    """The plugin's side (prefs are root's): none while the plugin does not set
    up configs."""
    from . import prefs
    settings = prefs.get()
    return chosen(app_id, settings) if settings["autoApplyConfigs"] else []


def context(emulators: list[str], switches: dict[str, list[str]] | None = None) -> dict[str, Any]:
    """What the worker needs to write the switches: the screen and SoC are found
    here, where the device profile can be read."""
    return {"screen": screen(), "soc": soc(),
            "switches": {app_id: list((switches or {}).get(app_id, switches_on(app_id) if switches is None else [])) for app_id in emulators}}


def keys(app_id: str) -> dict[str, dict[str, dict[str, Any]]]:
    """Every key of every switch, values as listed: which files and keys there are."""
    found: dict[str, dict[str, dict[str, Any]]] = {}
    for group in table(app_id).values():
        for name, sections in group.items():
            for section, values in sections.items():
                found.setdefault(name, {}).setdefault(section, {}).update(values)
    return found


def table(app_id: str) -> dict[str, Any]:
    path = defs.data_dir() / "layers" / app_id / FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def patches(app_id: str, switches: list[str] | tuple[str, ...], display: str | None = None, chip: str | None = None
            ) -> dict[str, dict[str, dict[str, Any]]]:
    """{config file: {section: {key: value}}} for these switches, on this screen and SoC (detected when not given)."""
    display = screen() if display is None else display
    chip = soc() if chip is None else chip
    found: dict[str, dict[str, dict[str, Any]]] = {}
    groups = table(app_id)
    for switch in SWITCHES:
        if switch not in switches:
            continue
        for name, sections in (groups.get(switch) or {}).items():
            for section, keys in sections.items():
                for key, value in keys.items():
                    chosen = resolve(value, display, chip)
                    if chosen is not SKIP:
                        found.setdefault(name, {}).setdefault(section, {})[key] = chosen
    return found
