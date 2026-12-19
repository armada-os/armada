"""Def versions. A def's version goes up with a change that would misread
configs written under the old one, and its migrations bring those configs
forward. Migrations are safe to rerun: a value remap only rewrites values the
current def no longer offers, and a move only writes a key that is absent."""

from __future__ import annotations

import json
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from armada_apps.paths import state_root

from . import defs, useros

VERSIONS_FILE = "config-versions.json"
LOG_FILE = "config-migrations.log"

_lock = threading.Lock()


def def_version(emulator: dict[str, Any]) -> int:
    version = emulator.get("version", 1)
    return version if isinstance(version, int) and version > 0 else 1


def current() -> dict[str, int]:
    return {emulator["id"]: def_version(emulator) for emulator in defs.emulators() if isinstance(emulator.get("id"), str)}


def recorded() -> dict[str, int]:
    try:
        stored = json.loads((state_root() / VERSIONS_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {key: value for key, value in stored.items() if isinstance(value, int)} if isinstance(stored, dict) else {}


def _save(versions: dict[str, int]) -> None:
    root = state_root()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = root / VERSIONS_FILE
    scratch = path.with_name(path.name + ".tmp")
    scratch.write_text(json.dumps(versions, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    scratch.replace(path)


def log(lines: list[str]) -> None:
    """To the journal and to a log kept with the plugin state."""
    if not lines:
        return
    stamp = datetime.now().isoformat(timespec="seconds")
    for line in lines:
        print(f"armada-emulation: {line}", flush=True)
    try:
        with (state_root() / LOG_FILE).open("a", encoding="utf-8") as out:
            out.writelines(f"{stamp} {line}\n" for line in lines)
    except OSError:
        pass


def run(*, rerun_all: bool = False) -> dict[str, Any]:
    """From the plugin: migrate what an older def wrote, then record the versions.
    A def seen for the first time is recorded as current: its config came from
    this plugin's templates or from the emulator itself. rerun_all is for a
    restore, which can bring back configs from any version."""
    with _lock:
        known, latest = recorded(), current()
        lines = [f"{app_id} config is from def version {known[app_id]}, newer than {version}; left as is"
                 for app_id, version in latest.items() if known.get(app_id, 0) > version]
        if rerun_all:
            start = dict.fromkeys(latest, 0)
        else:
            start = {app_id: known[app_id] for app_id in latest if app_id in known and known[app_id] < latest[app_id]}
        try:
            outcome = useros.call("migrate_configs", {"versions": start}) if start else {}
        except Exception as error:  # noqa: BLE001 - retried at the next start
            log(lines + [f"config migration failed: {error}"])
            return {}
        updated = {**{app_id: version for app_id, version in latest.items() if app_id not in known}, **known}
        for app_id in start:
            result = outcome.get(app_id)
            if result is None and not rerun_all:
                lines.append(f"{app_id} def version {known[app_id]} -> {latest[app_id]}: nothing to migrate")
            for change in (result or {}).get("applied") or []:
                lines.append(f"{app_id} {result['from']} -> {result['to']}: {change}")
            if result and result.get("error"):
                lines.append(f"{app_id} migration to {result['to']} failed: {result['error']}")
            else:
                updated[app_id] = max(latest[app_id], known.get(app_id, 0))
        if updated != known:
            _save(updated)
        log(lines)
        return outcome


def _apply(emulator: dict[str, Any], step: dict[str, Any]) -> list[str]:
    from . import formats, settings  # worker only: formats needs tomllib and xml.etree
    path = defs.find_file(defs.emulator_paths(emulator), step["file"])
    if path is None or not path.is_file():
        return []
    config_type = defs.config_type(emulator, step)
    text = path.read_text(encoding="utf-8", errors="ignore")
    value = formats.get(config_type, text, step)
    if value is None:
        return []
    remapped = (step.get("values") or {}).get(settings.text_value(value), value)
    where = f"{Path(step['file']).name} {step.get('section', '')} {step['property']}".replace("  ", " ")
    move = step.get("moveTo")
    if isinstance(move, dict):
        target = {**step, **{key: move[key] for key in ("section", "property") if key in move}}
        if formats.get(config_type, text, target) is not None:
            return []
        settings.write_setting(path, config_type, target, remapped, emulator.get("qtDefaults") is True)
        return [f"{where} moved to {target.get('section', '')} {target['property']} = {settings.text_value(remapped)}".replace("  ", " ")]
    if settings.text_value(remapped) == settings.text_value(value):
        return []
    settings.write_setting(path, config_type, step, remapped, emulator.get("qtDefaults") is True)
    return [f"{where}: {settings.text_value(value)} -> {settings.text_value(remapped)}"]


def migrate(versions: dict[str, int]) -> dict[str, Any]:
    """In the user's process: each emulator's steps above the version it is on."""
    results: dict[str, Any] = {}
    for emulator in defs.emulators():
        app_id = emulator.get("id")
        if app_id not in versions:
            continue
        target = def_version(emulator)
        steps = sorted((step for step in emulator.get("migrations") or []
                        if isinstance(step, dict) and versions[app_id] < step.get("version", 0) <= target),
                       key=lambda step: step["version"])
        if not steps:
            continue
        result: dict[str, Any] = {"from": versions[app_id], "to": target, "applied": []}
        try:
            for step in steps:
                result["applied"] += _apply(emulator, step)
        except Exception as error:  # noqa: BLE001 - reported per emulator; the rest still run
            result["error"] = str(error) or error.__class__.__name__
        results[app_id] = result
    return results
