"""ES-DE's custom systems, find rules and settings: the plugin side. The record
of what Armada wrote is the plugin's; the files are handled in the user worker
(esde_files)."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from armada_apps import records
from armada_apps.paths import apps_dir, state_root

from . import defs, home, prefs, running, useros

APP_ID = "es-de"
STATE_FILE = "es-de.json"
# Systems an earlier version added to an existing es_systems.xml; read once to migrate.
EARLIER_STATE = "es-systems-added.json"

_lock = threading.Lock()
# The emulator list ES-DE was last refreshed for.
_seen: dict[str, Any] = {"emulators": None}


def _load(name: str) -> Any:
    try:
        return json.loads((state_root() / name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _save(record: dict[str, Any]) -> None:
    root = state_root()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    scratch = root / (STATE_FILE + ".tmp")
    scratch.write_text(json.dumps(record) + "\n", encoding="utf-8")
    scratch.replace(root / STATE_FILE)


def appimage() -> Path | None:
    entry = (records.load_state().get("appimages") or {}).get(APP_ID)
    filename = entry.get("filename") if isinstance(entry, dict) else None
    return apps_dir() / filename if filename else None


def _has_settings() -> bool:
    try:
        return bool(json.loads((defs.data_dir() / "es-de" / "es_settings.json").read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return False


def run(*, reset: bool = False, force: bool = True) -> dict[str, Any]:
    """After an install or update, whatever the preference; the settings keys
    only with "Set Up Emulators Automatically" on, and the ROM folder only while
    the Emulation home is in use. reset starts the files over,
    keeping the old ones as .bak. Without force, only when the AppImage, the
    data or the plugin changed since the last run."""
    path = appimage()
    if path is None:
        if reset:
            raise RuntimeError("ES-DE is not installed")
        return {}
    with _lock:
        record = _load(STATE_FILE)
        record = record if isinstance(record, dict) else {}
        earlier = _load(EARLIER_STATE)
        is_open = running.appimage_open(path)
        if reset and is_open:
            raise RuntimeError("Close first: ES-DE")
        wanted = reset or prefs.get()["autoApplyConfigs"]
        # ES-DE rewrites its settings while it runs.
        settings = wanted and not (is_open and _has_settings())
        in_home = home.in_use()
        home_keys = in_home and not is_open
        from . import setup  # setup imports this module
        outcome = useros.call("es_de", {"appimage": str(path), "record": record, "reset": reset, "force": force,
                                        "settings": settings, "home": home_keys, "touched": isinstance(earlier, list) and bool(earlier),
                                        "installed": setup.installed_apps()})
        if outcome.get("record") is None:
            return outcome
        if settings != wanted or home_keys != in_home:
            outcome["record"]["stamp"] = None
        _save(outcome["record"])
        (state_root() / EARLIER_STATE).unlink(missing_ok=True)
        return outcome


def report(outcome: dict[str, Any]) -> None:
    for kind, text in (("changed", "updated"), ("kept", "kept as the user's"), ("skipped", "not in this ES-DE"),
                       ("nodefault", "warning: default command not in this ES-DE, its order kept")):
        if outcome.get(kind):
            print(f"armada-emulation: ES-DE {text}: " + ", ".join(outcome[kind]), flush=True)


def refresh() -> None:
    """After another app comes or goes: defaults that depend on what is
    installed. Nothing runs unless that changed, and a failure never fails the job."""
    try:
        report(run(force=False))
    except (OSError, RuntimeError, ValueError) as error:
        print(f"armada-emulation: ES-DE systems: {error}", flush=True)


def follow_emulators() -> None:
    """Refreshes, in the background, once the emulators change: a folder a user
    added, edited or removed. defs keeps the same list until they do."""
    current = defs.emulators()
    if current is _seen["emulators"]:
        return
    first = _seen["emulators"] is None
    _seen["emulators"] = current
    if not first:
        threading.Thread(target=refresh, daemon=True).start()


def at_start() -> None:
    """Picks up a plugin or data update, and ES-DE files from earlier versions;
    a failure waits for the next start."""
    _seen["emulators"] = defs.emulators()
    try:
        report(run(force=False))
    except (OSError, RuntimeError, ValueError) as error:
        print(f"armada-emulation: ES-DE systems: {error}", flush=True)
