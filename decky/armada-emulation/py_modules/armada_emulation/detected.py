"""Emulators with defs but no download here, listed while the app or its config
is on the device so they can still be configured and added to Steam."""

from __future__ import annotations

import re
import threading
import time
from pathlib import Path
from typing import Any

from armada_apps import catalog
from armada_apps.paths import apps_dir, user_home

from . import defs

KIND = "detected"
CATEGORY = "emulators"
# The panel polls every second and each poll lists every app.
CACHE_SECONDS = 5.0
FLATPAK_DATA = re.compile(r"^\.var/app/([^/]+)/")

# Only what the user installed; there is nothing to install or uninstall here.
removable = False

_lock = threading.Lock()
_cache: dict[str, Any] = {"at": None, "apps": []}


def _squash(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def flatpak_ref(emulator: dict[str, Any]) -> str | None:
    variant = (emulator.get("paths") or {}).get("flatpak")
    for value in (variant or {}).values() if isinstance(variant, dict) else ():
        match = FLATPAK_DATA.match(value) if isinstance(value, str) else None
        if match:
            return match.group(1)
    return None


def is_appimage_of(emulator: dict[str, Any], path: Path) -> bool:
    """Whether an AppImage is named after the emulator."""
    if not isinstance((emulator.get("paths") or {}).get("appimage"), dict) or path.suffix.lower() != ".appimage":
        return False
    names = {_squash(emulator.get("id") or ""), _squash(emulator.get("name") or "")} - {""}
    return any(name in _squash(path.stem) for name in names)


def _appimage(emulator: dict[str, Any]) -> Path | None:
    try:
        files = sorted(apps_dir().iterdir())
    except OSError:
        return None
    return next((path for path in files if path.is_file() and is_appimage_of(emulator, path)), None)


def _offered() -> set[str]:
    """Emulators with an app in the catalog, the user's included."""
    listed = {app["id"] for app in catalog.catalog_apps()}
    return {emulator["id"] for emulator in defs.emulators() if listed & set(defs.app_ids(emulator))}


def _scan() -> list[dict[str, Any]]:
    offered = _offered()
    refs = catalog.flatpak_refs()
    found = []
    for emulator in defs.emulators():
        app_id = emulator.get("id")
        if not isinstance(app_id, str) or app_id in offered:
            continue
        ref = flatpak_ref(emulator)
        appimage = _appimage(emulator)
        install: dict[str, Any] = {"type": KIND}
        flatpak_first = ((emulator.get("paths") or {}).get("appimage") or {}).get("primary") is not True
        if ref and ref in refs and (flatpak_first or appimage is None):
            install["ref"] = ref
        elif appimage is not None:
            install["appimage"] = str(appimage)
        if len(install) == 1 and not defs.config_exists(emulator):
            continue
        found.append({
            "id": app_id,
            "name": emulator.get("name") or app_id,
            "summary": emulator.get("summary") or "",
            "category": CATEGORY,
            "icon": emulator.get("icon") or "",
            "art": emulator.get("art") or {},
            "canInstall": False,
            "install": install,
        })
    return found


def apps() -> list[dict[str, Any]]:
    now = time.monotonic()
    with _lock:
        if _cache["at"] is None or now - _cache["at"] > CACHE_SECONDS:
            _cache.update(at=now, apps=_scan())
        return list(_cache["apps"])


def installed_info(app: dict[str, Any]) -> dict[str, Any]:
    install = app.get("install") or {}
    if install.get("ref"):
        return {"installed": install["ref"] in catalog.flatpak_refs()}
    return {"installed": bool(install.get("appimage")) and Path(install["appimage"]).is_file()}


def launch_command(app: dict[str, Any]) -> dict[str, Any] | None:
    install = app.get("install") or {}
    name = app.get("name") or app.get("id") or "Emulator"
    home = str(user_home())
    if install.get("ref"):
        return {"name": name, "exe": "/usr/bin/flatpak", "startDir": home,
                "launchOptions": catalog.wrap_launch_options("run " + install["ref"])}
    if install.get("appimage"):
        path = Path(install["appimage"])
        return {"name": name, "exe": str(path), "startDir": str(path.parent),
                "launchOptions": catalog.wrap_launch_options("")}
    return None


def install(app: dict[str, Any], cancel: Any, on_download: Any) -> None:
    raise RuntimeError(f"{app.get('name')} is not offered here")


def uninstall(app: dict[str, Any]) -> None:
    raise RuntimeError(f"{app.get('name')} was not installed by Armada Emulation")
