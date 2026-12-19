"""RetroArch's per-core overrides and shader presets, from the profiles in its
cores.json layer, and the core options it lists over each core's stock ones."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterator

from . import defs

DRM = Path("/sys/class/drm")
INTERNAL = ("DSI", "eDP")
# The profile without a built-in screen.
DEFAULT_SCREEN = "1920x1080"


def _screen() -> tuple[int, int]:
    """The largest built-in screen, or (0, 0). Panels can be mounted rotated."""
    sizes = [(0, 0)]
    for connector in DRM.glob("card*-*"):
        if connector.name.split("-")[1] not in INTERNAL:
            continue
        try:
            width, height = (connector / "modes").read_text(encoding="ascii").split("\n", 1)[0].split("x")
            sizes.append((int(width), int(height)))
        except (OSError, ValueError):
            continue
    return max(sizes, key=lambda size: size[0] * size[1])


def table(app_id: str) -> dict[str, Any]:
    path = defs.data_dir() / "layers" / app_id / "cores.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def _choices(app_id: str) -> Iterator[tuple[str, dict[str, str], dict[str, str] | None]]:
    """(file without its extension, override keys, shader)"""
    from . import optimize  # optimize imports this module
    found = table(app_id)
    screen, chip = optimize.screen() or DEFAULT_SCREEN, optimize.soc()
    for core, choice in (found.get("cores") or {}).items():
        core_shader = None
        for name, entry in ((core, choice), *(choice.get("folders") or {}).items()):
            named = optimize.resolve(entry.get("profile"), screen, chip)
            profile = (found["profiles"].get(named) if isinstance(named, str) else None) or {}
            shader = optimize.resolve(entry["shader"], screen, chip) if "shader" in entry else profile.get("shader")
            keys = {**(profile.get("keys") or {}), **(entry.get("keys") or {})}
            # A folder inherits its core's.
            if shader and (name == core or not core_shader):
                keys["video_shader_enable"] = "true"
            if name == core:
                core_shader = shader
            yield f"config/{core}/{name}", keys, found["shaders"][shader] if shader else None


def patches(app_id: str) -> dict[str, dict[str, dict[str, str]]]:
    """The overrides (.cfg) and the core options (.opt, by core or content folder)."""
    found = {name + ".cfg": {"": keys} for name, keys, _ in _choices(app_id) if keys}
    found.update(table(app_id).get("options") or {})
    return found


def owns(app_id: str, name: str) -> bool:
    """A per-core file (config/<core>/...), whichever layer has keys in it."""
    return name.startswith("config/") and bool(table(app_id))


def presets(app_id: str) -> dict[str, str]:
    found = {}
    for name, _, shader in _choices(app_id):
        if shader:
            # Without a reference, the entry is a whole preset, such as a chain of two.
            values = "".join(f'{key} = "{value}"\n' for key, value in shader.items() if key != "reference")
            found[name + ".slangp"] = (f'#reference "{shader["reference"]}"\n' if "reference" in shader else "") + values
    return found
