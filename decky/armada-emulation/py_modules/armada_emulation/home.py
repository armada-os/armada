"""The Emulation home: ~/Emulation, either a folder or a link to one on a card,
holding the BIOS and ROM folders and each emulator's data (layout.py)."""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Any, Iterable

from armada_apps.paths import user_home

from . import defs, layout, migrate
from .report import ProgressCallback, SetupReport, display_path, timestamp

TOP_LEVEL = ("bios", "roms", "data")


def default_home() -> Path:
    return user_home() / "Emulation"


def is_set_up() -> bool:
    """Whether the Files tab has set it up: a lone ~/Emulation some emulator
    created does not count, nor a link to a missing card."""
    return all((default_home() / name).is_dir() for name in TOP_LEVEL)


def _ensure_dir(path: Path) -> None:
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        path.unlink(missing_ok=True)
    path.mkdir(parents=True, exist_ok=True)


# Armada mounts cards under /run/media, which /media links to; "armada" is the
# per-user folder udisks keeps beside the card links.
def _media_mounts() -> list[Path]:
    root = Path("/media")
    if not root.is_dir():
        return []
    mounts = [entry for entry in root.iterdir() if entry.is_dir() and entry.name.lower() != "armada"]
    return sorted(mounts, key=lambda path: path.name.lower())


def _targets() -> list[dict[str, Any]]:
    targets: list[dict[str, Any]] = [{"kind": "internal", "label": "Internal storage", "path": str(default_home())}]
    for mount in _media_mounts():
        path = mount / "Emulation"
        targets.append({"kind": "external", "label": f"External storage ({mount.name})", "path": str(path),
                        "existing": path.is_dir()})
    return targets


def _location(path: Path) -> str:
    # A card that is gone still counts as external through its mount path.
    resolved = path.resolve(strict=False)
    roots = {Path("/media"), Path("/run/media"), *(mount.resolve(strict=False) for mount in _media_mounts())}
    return "external" if any(resolved == root or root in resolved.parents for root in roots) else "internal"


def _active_target(current: Path, targets: list[dict[str, Any]]) -> str | None:
    # ~/Emulation resolves to the card when it links there, so only a real
    # folder counts as internal.
    if not current.is_symlink():
        return str(current)
    resolved = current.resolve(strict=False)
    for target in targets:
        if target["kind"] == "external" and Path(target["path"]).resolve(strict=False) == resolved:
            return target["path"]
    return None


def get_emulation_home_state(saves: list[str] | None = None) -> dict[str, Any]:
    """saves: migrate.pending's names, when the caller has them already."""
    if saves is None:
        saves = migrate.pending()
    targets = _targets()
    current = default_home()
    broken = current.is_symlink() and not current.exists()
    # A ~/Emulation some emulator created is still to be set up, and so is a
    # card's Emulation folder until ~/Emulation links to it.
    if not broken and not is_set_up():
        return {
            "state": "setup",
            "currentPath": None,
            "realPath": None,
            "physicalPath": None,
            "location": None,
            "isSymlink": False,
            "isSymlinkValid": True,
            "targets": targets,
            "activeTarget": None,
            "setUp": False,
            "saves": saves,
            "oldLayout": _old_layout(current if current.exists() else None),
        }

    is_symlink = current.is_symlink()
    return {
        "state": "info",
        "currentPath": display_path(current),
        "realPath": display_path(current.resolve(strict=False)) if is_symlink else None,
        "physicalPath": str(current.resolve(strict=False)),
        "location": _location(current),
        "isSymlink": is_symlink,
        "isSymlinkValid": not broken,
        "targets": targets,
        "activeTarget": None if broken else _active_target(current, targets),
        "setUp": not broken,
        "saves": saves,
        "oldLayout": False,
    }


def remove_emulation_home_link(*, dry_run: bool = False, progress: ProgressCallback | None = None) -> dict[str, Any]:
    link = default_home()
    report = SetupReport("remove_emulation_home_link", progress=progress)

    if not link.is_symlink() and not link.is_file():
        report.add("No Emulation symlink to remove")
        report.update(summary="No Emulation symlink to remove")
        return report.as_dict()

    report.add(f"Removing Emulation symlink: {display_path(link)}", percent=50)
    if not dry_run:
        link.unlink(missing_ok=True)
    report.add("Removed Emulation symlink", percent=100)
    report.update(summary="Removed Emulation symlink")
    return report.as_dict()


def _old_layout(current: Path | None) -> bool:
    """The earlier layout (saves and storage), which a new setup moves from."""
    return current is not None and all((current / name).is_dir() for name in ("bios", "roms")) and any(
        (current / name).is_dir() for name in migrate.OLD_ROOTS)


def create_emulation_folder(*, emulation_root: str | None = None, dry_run: bool = False,
                            installed: Iterable[str] = (), progress: ProgressCallback | None = None) -> dict[str, Any]:
    home = user_home()
    default = default_home()
    emu_home = Path(emulation_root) if emulation_root else default
    if emulation_root and emulation_root not in {target["path"] for target in _targets()}:
        raise ValueError("This location is no longer available. Insert its storage and try again.")

    report = SetupReport("create_emulation_folder", progress=progress)
    if dry_run:
        report.add("Mode: dry-run")
        report.add("Done", percent=100)
        report.update(summary=f"Dry run: would prepare {emu_home}")
        return report.as_dict()

    report.add(f"Preparing Emulation root: {emu_home}", percent=10)
    _ensure_dir(emu_home)
    if emu_home != default:
        if default.is_symlink() or default.is_file():
            default.unlink(missing_ok=True)
        elif default.exists():
            # Never delete what the user had: park it beside the new link.
            backup = home / f"Emulation_Backup_{timestamp()}"
            if backup.exists() or backup.is_symlink():
                backup = home / f"Emulation_Backup_{timestamp()}_2"
            shutil.move(str(default), str(backup))
            report.add(f"Moved existing Emulation folder to backup: {display_path(backup)}", percent=15)
            report.update(movedTo=display_path(backup))
        os.symlink(str(emu_home), str(default))

    for child in TOP_LEVEL:
        # roms may link to a folder the user picked.
        if not (emu_home / child).is_dir():
            _ensure_dir(emu_home / child)
    report.add("Created top-level directories", percent=40)

    made = layout.rom_folders(emulator for emulator in defs.emulators() if emulator["id"] in installed)
    report.add(f"Prepared ROM directories ({made})", percent=70)

    report.add("Done", percent=100)

    report.update(summary=f"Emulation folder prepared at {display_path(emu_home)}", path=display_path(emu_home))
    return report.as_dict()
