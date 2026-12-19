"""Which emulators are open. Emulators save their configs on exit, so a config
written while one runs is lost."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from armada_apps import catalog

from . import detected

PROC = Path("/proc")


def _flatpak(process: Path) -> str | None:
    try:
        info = (process / "root/.flatpak-info").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    section = ""
    for line in info.splitlines():
        if line.startswith("["):
            section = line
        elif section == "[Application]" and line.startswith("name="):
            return line[len("name="):].strip()
    return None


def _appimage(process: Path) -> str | None:
    try:
        # The AppImage runtime itself, then everything started from it.
        executable = os.readlink(process / "exe")
        if executable.lower().endswith(".appimage"):
            return executable
        environment = (process / "environ").read_bytes()
    except OSError:
        return None
    value = next((entry for entry in environment.split(b"\0") if entry.startswith(b"APPIMAGE=")), None)
    return value[len(b"APPIMAGE="):].decode("utf-8", "replace") if value else None


def _programs() -> tuple[set[str], set[str]]:
    """(Flatpak refs, AppImage paths) with a process."""
    refs, appimages = set(), set()
    for process in PROC.iterdir():
        if not process.name.isdigit():
            continue
        ref = _flatpak(process)
        if ref:
            refs.add(ref)
        else:
            appimages.add(_appimage(process) or "")
    return refs, appimages - {""}


def among(emulators: list[dict[str, Any]]) -> set[str]:
    refs, appimages = _programs()
    # Some Flatpaks keep their config outside .var/app, so the def names no ref.
    offered = {app["id"]: (app.get("install") or {}).get("ref") for app in catalog.bundled_apps()}
    return {emulator["id"] for emulator in emulators
            if refs & {detected.flatpak_ref(emulator), offered.get(emulator["id"])}
            or any(detected.is_appimage_of(emulator, Path(path)) for path in appimages)}


def appimage_open(path: Path) -> bool:
    target = os.path.realpath(path)
    return any(os.path.realpath(found) == target for found in _programs()[1])
