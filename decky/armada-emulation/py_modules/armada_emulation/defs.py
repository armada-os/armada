"""Emulator definitions and shared settings shipped in data/defs, and where
each emulator keeps its files under the user's home. An emulator's Emulation
home folders come from data/layers/<id>/layout.json, as its home block's folders."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from armada_apps.paths import plugin_dir, user_home


def data_dir() -> Path:
    return plugin_dir() / "data"


def user_path(path_value: str) -> Path:
    # Defs name paths relative to the user's home, sometimes as ~/...; Decky
    # runs as root, so ~ must never expand to root's home.
    text = path_value.strip()
    if text == "~":
        return user_home()
    if text.startswith("~/"):
        text = text[2:]
    candidate = Path(text)
    return candidate if candidate.is_absolute() else user_home() / candidate


def setting_parts(setting: dict[str, Any]) -> list[dict[str, Any]]:
    """The config keys a setting covers: its own, or one per entry in "properties"."""
    properties = setting.get("properties")
    if not isinstance(properties, list):
        return [setting]
    shared = {field: setting[field] for field in ("file", "section") if field in setting}
    return [{**shared, **part} for part in properties]


def setting_key(setting: dict[str, Any], index: int) -> str:
    first = setting_parts(setting)[0]
    parts = [value for value in (first.get(field) for field in ("file", "section", "property"))
             if isinstance(value, str) and value.strip()]
    return "::".join(parts) if parts else f"setting::{index}"


def _read_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _read_list(defs_root: Path, folder: str, names: Any) -> list[dict[str, Any]]:
    items = [_read_json(defs_root / folder / name, None) for name in names or [] if isinstance(name, str)]
    return [item for item in items if isinstance(item, dict)]


@lru_cache(maxsize=1)
def load_defs() -> dict[str, Any]:
    defs_root = data_dir() / "defs"
    manifest = _read_json(defs_root / "manifest.json", None)
    if not isinstance(manifest, dict):
        return {"emulators": [], "common": []}

    emulators = _read_list(defs_root, "emulators", manifest.get("emulators"))
    for emulator in emulators:
        for index, setting in enumerate(emulator.get("settings") or []):
            if isinstance(setting, dict):
                setting["key"] = setting_key(setting, index)
        folders = _read_json(data_dir() / "layers" / str(emulator.get("id")) / "layout.json", None)
        if isinstance(folders, list):
            emulator["home"] = {**(emulator.get("home") or {}), "folders": folders}

    name = manifest.get("common")
    common = _read_json(defs_root / name, []) if isinstance(name, str) and name else []
    return {"emulators": emulators, "common": common if isinstance(common, list) else []}


def emulators() -> list[dict[str, Any]]:
    return load_defs()["emulators"]


def find_emulator(name: str) -> dict[str, Any] | None:
    return next((emulator for emulator in emulators() if emulator.get("name") == name), None)


def settings_of(emulator: dict[str, Any]) -> list[dict[str, Any]]:
    return [setting for setting in emulator.get("settings") or [] if isinstance(setting, dict)]


def config_type(emulator: dict[str, Any], setting: dict[str, Any] | None = None) -> str:
    declared = (setting or {}).get("configType") or emulator.get("configType")
    return declared if isinstance(declared, str) else ""


def _usable(value: Any) -> bool:
    return isinstance(value, str) and bool(value) and "*" not in value


def emulator_variant(emulator: dict[str, Any]) -> tuple[str | None, dict[str, str]]:
    """The install variant in use (flatpak, appimage, ...) and its paths: the
    primary one, unless only another has a config on disk."""
    variants = [(name, variant) for name, variant in (emulator.get("paths") or {}).items() if isinstance(variant, dict)]
    if not variants:
        return None, {}

    def has_config(variant: dict[str, Any]) -> bool:
        return _usable(variant.get("config")) and user_path(variant["config"]).is_file()

    primary = next(((name, variant) for name, variant in variants if variant.get("primary") is True), None)
    existing = next(((name, variant) for name, variant in variants if has_config(variant)), None)
    if primary is not None and (existing is None or has_config(primary[1])):
        name, selected = primary
    else:
        name, selected = existing or variants[0]
    return name, {key: value for key, value in selected.items() if isinstance(value, str)}


def emulator_paths(emulator: dict[str, Any]) -> dict[str, str]:
    return emulator_variant(emulator)[1]


def find_file(paths: dict[str, str], name: str) -> Path | None:
    """The path named like name: the one on disk, else the first."""
    candidates = list(dict.fromkeys(user_path(value) for value in paths.values()
                                    if _usable(value) and Path(value).name == Path(name).name))
    return next((path for path in candidates if path.is_file()), candidates[0] if candidates else None)


def setting_file(emulator: dict[str, Any], setting: dict[str, Any]) -> Path | None:
    name = setting.get("file")
    return find_file(emulator_paths(emulator), name) if isinstance(name, str) and name else None


def config_file(emulator: dict[str, Any]) -> Path | None:
    config = emulator_paths(emulator).get("config")
    return user_path(config) if _usable(config) else None


def config_exists(emulator: dict[str, Any]) -> bool:
    path = config_file(emulator)
    return path is not None and path.is_file()
