"""Armada Emulation's own settings, kept with the rest of its state."""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from armada_apps.paths import state_root

PREFS_FILE = "prefs.json"

DEFAULTS: dict[str, Any] = {
    "autoApplyConfigs": False,
    "backupDir": "",
    "addToCollection": False,
    "collectionName": "Emulation",
    # Whether emulators use the Emulation home. Unset, it is on where one was set up or links to a card.
    "emulationHome": False,
    "listBy": "name",
    # The guided setup was finished once.
    "onboarded": False,
    # The Optimize switches.
    "optimizeResolution": False,
    "optimizeQuality": False,
    "optimizeLatency": False,
    # Where the Syncthing ignore files go: sync.MODES.
    "syncIgnore": "off",
}
SWITCH_KEYS = {"resolution": "optimizeResolution", "quality": "optimizeQuality", "latency": "optimizeLatency"}

_lock = threading.Lock()


def _read() -> dict[str, Any]:
    try:
        stored = json.loads((state_root() / PREFS_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return stored if isinstance(stored, dict) else {}


def _check(key: str, value: Any, *, saving: bool = False) -> Any:
    if key in ("autoApplyConfigs", "addToCollection", "emulationHome", "onboarded", *SWITCH_KEYS.values()):
        if not isinstance(value, bool):
            raise ValueError(f"{key} must be true or false")
    elif key == "backupDir":
        if not isinstance(value, str) or (value and not Path(value).is_absolute()):
            raise ValueError("backupDir must be an absolute path")
        if value and saving:
            if not Path(value).is_dir():
                raise ValueError(f"Not a folder: {value}")
            # Resolved: a folder under the Emulation link must not follow it when storage changes.
            value = os.path.realpath(value)
    elif key == "collectionName":
        if not isinstance(value, str) or not value.strip():
            raise ValueError("The collection needs a name")
        value = value.strip()
    elif key == "syncIgnore":
        if value not in ("off", "data", "emulator"):
            raise ValueError("syncIgnore must be off, data or emulator")
    elif key == "listBy":
        if value not in ("name", "system"):
            raise ValueError("listBy must be name or system")
    else:
        raise ValueError(f"Unknown setting: {key}")
    return value


def get() -> dict[str, Any]:
    stored = _read()
    prefs = dict(DEFAULTS)
    if "emulationHome" not in stored:
        from . import home
        prefs["emulationHome"] = home.is_set_up() or home.default_home().is_symlink()
    for key, value in stored.items():
        if key in DEFAULTS:
            try:
                prefs[key] = _check(key, value)
            except ValueError:
                pass
    return prefs


def update(changes: Any) -> dict[str, Any]:
    if not isinstance(changes, dict):
        raise TypeError("Settings take an object")
    with _lock:
        stored = {key: value for key, value in _read().items() if key in DEFAULTS}
        for key, value in changes.items():
            stored[key] = _check(key, value, saving=True)
        root = state_root()
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = root / PREFS_FILE
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(stored, indent=2) + "\n", encoding="utf-8")
        tmp.replace(path)
    return snapshot()


def backup_dir() -> Path:
    """The chosen folder even while it is missing (a removed card): backing up
    to the home instead would hide the backups from the next restore."""
    configured = get()["backupDir"]
    if configured:
        return Path(configured)
    from .configs import default_backup_dir
    return default_backup_dir()


def snapshot() -> dict[str, Any]:
    """The settings plus the backup folder they resolve to, for the panel. The
    default folder is made by the first backup, so it is never missing."""
    from .report import display_path
    current = get()
    path = backup_dir()
    return {**current, "backupPath": str(path), "backupLabel": display_path(path),
            "backupMissing": bool(current["backupDir"]) and not path.is_dir()}
