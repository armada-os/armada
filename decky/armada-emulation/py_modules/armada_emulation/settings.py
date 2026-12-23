"""Emulator settings the defs describe: reading and writing them in the user's
config files, and the General page's settings shared across emulators.

Reads and writes run in the user worker (see useros): the files are the
user's. formats is imported only inside them, because the plugin process runs
in Decky's frozen Python, which has no tomllib or xml.etree."""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Any, Container

from armada_apps import catalog, records
from armada_apps.paths import apps_dir

from . import defs, stock, useros

# What a setting with several keys reads as when no option matches them.
CUSTOM = "custom"


def _read_text(path: Path | None) -> str | None:
    try:
        return path.read_text(encoding="utf-8", errors="ignore") if path is not None and path.is_file() else None
    except OSError:
        return None


def _value(config_type: str, setting: dict[str, Any], text: str | None) -> Any:
    if text is None:
        return None
    from . import formats  # not at the top: see the module docstring
    try:
        return formats.get(config_type, text, setting)
    except Exception:  # noqa: BLE001 - a config its parser rejects reads as unset
        return None


def text_value(value: Any) -> str:
    """A value as the defs spell it: parsed booleans are Python's."""
    return str(value).lower() if isinstance(value, bool) else str(value)


def _setting_value(config_type: str, setting: dict[str, Any], text: str | None) -> Any:
    """The value in the file. With several keys, the option they match, else CUSTOM."""
    values = []
    for part in defs.setting_parts(setting):
        value = _value(config_type, part, text)
        values.append(part.get("defaultValue") if value is None else value)
    if "properties" not in setting:
        return values[0]
    if all(value is None for value in values):
        return None
    for option in setting.get("options") or []:
        wanted = option["values"]
        if all(want is None or (value is not None and text_value(value) == want) for want, value in zip(wanted, values)):
            return option["value"]
    return CUSTOM


def _changes(setting: dict[str, Any], value: Any) -> list[tuple[dict[str, Any], Any]]:
    """The keys to write for a value; an option's null leaves that key as it is."""
    if "properties" not in setting:
        return [(setting, value)]
    option = next((option for option in setting.get("options") or [] if option.get("value") == value), None)
    if option is None:
        raise ValueError(f"'{setting.get('label')}' has no option '{value}'")
    return [(part, want) for part, want in zip(defs.setting_parts(setting), option["values"]) if want is not None]


def write_setting(path: Path, config_type: str, setting: dict[str, Any], value: Any, clear_qt_default: bool = False) -> None:
    write_settings(path, config_type, [(setting, value)], clear_qt_default)


def write_settings(path: Path, config_type: str, changes: list[tuple[dict[str, Any], Any]],
                   clear_qt_default: bool = False, start: str | None = None) -> None:
    """Every change in one write: the file is replaced whole or not at all. start
    is what a missing one begins as."""
    target = path.resolve() if path.is_symlink() else path
    from . import formats  # not at the top: see the module docstring
    text = target.read_text(encoding="utf-8", errors="ignore") if target.is_file() else start
    updated = text
    for setting, value in changes:
        updated = formats.set(config_type, updated, setting, value, clear_qt_default)
    replace_text(target, updated)


def replace_text(target: Path, text: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    scratch = target.with_name(f".{target.name}.armada-{os.getpid()}")
    try:
        scratch.write_text(text, encoding="utf-8")
        if target.is_file():
            shutil.copymode(target, scratch)
        os.replace(scratch, target)
    finally:
        scratch.unlink(missing_ok=True)


def read_emulator_settings(emulator_name: str) -> dict[str, Any]:
    """A missing file reads as the stock one."""
    emulator = defs.find_emulator(emulator_name)
    if not emulator:
        return {}
    texts: dict[Path | None, str | None] = {}  # each file read once
    values: dict[str, Any] = {}
    for setting in defs.settings_of(emulator):
        path = defs.setting_file(emulator, setting)
        if path not in texts:
            on_disk = _read_text(path)
            texts[path] = stock.text(emulator, path.name) if on_disk is None and path is not None else on_disk
        value = _setting_value(defs.config_type(emulator, setting), setting, texts[path])
        if value is not None:
            values[setting["key"]] = value
    return values


def _editable(emulator: dict[str, Any], installed: Container[str]) -> bool:
    return emulator.get("id") in installed


def read_all_settings(installed: Container[str] = ()) -> dict[str, dict[str, Any]]:
    """Every emulator installed, by name: what the settings page shows."""
    return {emulator["name"]: read_emulator_settings(emulator["name"])
            for emulator in defs.emulators() if _editable(emulator, installed)}


def write_emulator_setting(emulator_name: str, key: str, value: Any) -> dict[str, Any]:
    emulator = defs.find_emulator(emulator_name)
    if not emulator:
        raise ValueError(f"Unknown emulator '{emulator_name}'")
    setting = next((setting for setting in defs.settings_of(emulator) if setting.get("key") == key), None)
    if setting is None:
        raise ValueError(f"Unknown setting '{key}' for emulator '{emulator_name}'")
    path = defs.setting_file(emulator, setting)
    if path is None:
        raise ValueError(f"This setting is not available for this install of {emulator_name}.")
    write_settings(path, defs.config_type(emulator, setting), _changes(setting, value), emulator.get("qtDefaults") is True,
                   stock.text(emulator, path.name))
    return {key: value}


def _appimage_files(app_ids: set[str]) -> dict[str, str]:
    """The installed AppImage of each, by the Store's record, else the catalog's file name."""
    state = records.load_state()
    recorded = state.get("appimages") or {}
    files = {}
    for app in catalog.all_apps(None, state):
        install = app.get("install") or {}
        if app.get("id") in app_ids and install.get("type") == "appimage":
            filename = (recorded.get(app["id"]) or {}).get("filename") or install.get("filename")
            if filename:
                files[app["id"]] = str(apps_dir() / filename)
    return files


def _versions(emulators: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The version and date the Store shows, from the first of the emulator's
    apps installed with one; without one, the version inside its AppImage."""
    try:
        installed = catalog.installed_map()
    except Exception:  # noqa: BLE001 - versions are a nicety; the page works without them
        return [{}] * len(emulators)
    found, unknown = [], {}
    for emulator in emulators:
        ids = [app_id for app_id in defs.app_ids(emulator) if (installed.get(app_id) or {}).get("installed")]
        info = next((installed[app_id] for app_id in ids if installed[app_id].get("version")), {})
        found.append({"version": info.get("version"), "date": info.get("date")})
        if not info:
            unknown[emulator["id"]] = ids
    if unknown:
        try:
            files = _appimage_files({app_id for ids in unknown.values() for app_id in ids})
            embedded = useros.call("appimage_versions", {"paths": files}) if files else {}
        except Exception:  # noqa: BLE001 - as above
            embedded = {}
        for entry, emulator in zip(found, emulators):
            entry["version"] = entry["version"] or next(
                (embedded[app_id] for app_id in unknown.get(emulator["id"], []) if embedded.get(app_id)), None)
    return found


def _installed() -> set[str]:
    """Installed apps, by app id and by the emulator each sets up."""
    try:
        found = {app_id for app_id, info in catalog.installed_map().items() if info.get("installed")}
        return found | {emulator for app_id in found if (emulator := defs.emulator_of(app_id))}
    except Exception:  # noqa: BLE001 - the page works without it
        return set()


def emulator_catalog() -> dict[str, Any]:
    """The emulator defs, each with whether its config exists, the install variant
    in use and its installed version, and the common settings."""
    emulators = defs.emulators()
    installed = _installed()
    from . import optimize
    emulators = [{**{key: value for key, value in emulator.items() if key not in defs.INTERNAL},
                  "settings": defs.offered_settings(emulator, installed), "configFound": defs.config_exists(emulator), "installed": emulator.get("id") in installed, "installType": defs.emulator_variant(emulator)[0],
                  "optimize": [switch for switch in optimize.SWITCHES if switch in optimize.table(emulator["id"])],
                  **version} for emulator, version in zip(emulators, _versions(emulators))]
    return {"emulators": emulators, "common": defs.load_defs()["common"]}


def emulator_shortcuts() -> dict[str, str]:
    """Steam appid of each shortcut the Store added for an emulator -> its def id."""
    return {str(appid): emulator for app_id, appid in records.shortcuts().items() if (emulator := defs.emulator_of(app_id))}


def _common_values(option: dict[str, Any]) -> list[Any]:
    value = option.get("common")
    return value if isinstance(value, list) else [value]


def common_settings_plan(choices: dict[str, Any], installed: Container[str] = ()) -> list[dict[str, Any]]:
    """What the General page's choices would change, per emulator installed."""
    plan: list[dict[str, Any]] = []
    for emulator in defs.emulators():
        if not _editable(emulator, installed):
            continue
        changes = []
        for setting in defs.settings_of(emulator):
            wanted = choices.get(setting.get("common"))
            option = next((option for option in setting.get("options") or []
                           if isinstance(option, dict) and wanted in _common_values(option)), None)
            if wanted is not None and option:
                changes.append({"key": setting["key"], "setting": setting.get("label"),
                                "option": option.get("label"), "value": option.get("value")})
        if changes:
            plan.append({"emulator": emulator["name"], "changes": changes})
    return plan


def apply_common_settings(choices: dict[str, Any], installed: Container[str] = (), opened: Container[str] = ()) -> dict[str, Any]:
    """One emulator failing, or open, does not stop the rest."""
    applied: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    for entry in common_settings_plan(choices, installed):
        emulator = defs.find_emulator(entry["emulator"]) or {}
        for change in entry["changes"]:
            try:
                if emulator.get("id") in opened:
                    raise RuntimeError("Close first: " + entry["emulator"])
                write_emulator_setting(entry["emulator"], change["key"], change["value"])
                applied.append({"emulator": entry["emulator"], "setting": change["setting"], "option": change["option"]})
            except Exception as error:  # noqa: BLE001 - reported per setting
                failed.append({"emulator": entry["emulator"], "setting": change["setting"], "error": str(error)})
    return {"applied": applied, "failed": failed}
