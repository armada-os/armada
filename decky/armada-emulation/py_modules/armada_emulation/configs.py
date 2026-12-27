"""Tar backups of the user's configs, and restoring them."""

from __future__ import annotations

import glob
import shutil
import tarfile
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

from armada_apps.paths import user_home

from . import defs, layers
from .report import ProgressCallback, SetupReport, display_path, timestamp

BACKUP_GLOB = "emu-configs_*.tar.gz"

# Backed up beside every file the layers provide: profiles and folders the user
# may have made (an emulator's own in its backup list), and apps without a def.
EXTRA_BACKUP_GLOBS = [
    ".lexaloffle/pico-8/*.txt",
    ".local/share/shadPS4/*.json",
    "ES-DE/custom_systems/*.xml",
    "ES-DE/settings/es_settings.xml",
]


def backup_globs() -> list[str]:
    return [*EXTRA_BACKUP_GLOBS, *(pattern for emulator in defs.emulators() for pattern in emulator.get("backup") or [])]


def _iter_files(path: Path):
    if path.is_file():
        yield path
    elif path.is_dir():
        yield from (child for child in sorted(path.rglob("*")) if child.is_file())


def _home_backup_dir() -> Path:
    return user_home() / "Emulation" / "backup"


def _documents_backup_dir() -> Path:
    return user_home() / "Documents" / "backup"


def default_backup_dir() -> Path:
    """In the Emulation home once it is set up, else in Documents."""
    from . import home
    return _home_backup_dir() if home.is_set_up() else _documents_backup_dir()


def _backup_dirs(backup_dir: str | None) -> list[Path]:
    # Backups made in another default folder, or in the home before there were
    # defaults, stay listed and restorable.
    dirs = [Path(backup_dir) if backup_dir else default_backup_dir()]
    for folder in (_home_backup_dir(), _documents_backup_dir(), user_home()):
        if folder.resolve() not in {known.resolve() for known in dirs}:
            dirs.append(folder)
    return dirs


def backup_folder(backup_dir: str | None) -> Path:
    """Where a new backup goes. A default folder is made on first use; a chosen
    one that is missing (a removed card) is an error."""
    folder = _backup_dirs(backup_dir)[0]
    if not folder.is_dir():
        if folder == _documents_backup_dir():
            folder.mkdir(parents=True, exist_ok=True)
        elif folder == _home_backup_dir() and folder.parent.is_dir():
            folder.mkdir(exist_ok=True)
        else:
            raise RuntimeError(f"Backup folder not found: {display_path(folder)}")
    return folder


def backup_emulator_configs(*, backup_dir: str | None = None, dry_run: bool = False,
                            progress: ProgressCallback | None = None) -> dict[str, Any]:
    home = user_home()
    stamp = timestamp()
    archive = backup_folder(backup_dir) / f"emu-configs_{stamp}.tar.gz"
    # Everything a reset would overwrite, so a reset can always be undone.
    files = set().union(*(layers.files(emulator) for emulator in defs.emulators()))
    patterns = sorted(map(glob.escape, files)) + backup_globs()

    captured: list[str] = []
    missing: list[str] = []
    for index, pattern in enumerate(patterns, start=1):
        if progress is not None:
            progress(int(index * 30 / len(patterns)), f"Scanning pattern: {pattern}")
        found = False
        for match in home.glob(pattern):
            for path in _iter_files(match):
                found = True
                rel = path.relative_to(home).as_posix()
                if rel not in captured:
                    captured.append(rel)
        if not found:
            missing.append(pattern)

    result = {
        "action": "backup_emulator_configs",
        "archive": display_path(archive),
        "captured": len(captured),
        "missing": len(missing),
        "captured_files": captured,
        "missing_patterns": missing,
    }
    if not captured:
        if progress is not None:
            progress(100, "No config files found")
        return {**result, "status": "empty", "summary": "No config files found"}
    if dry_run:
        if progress is not None:
            progress(100, f"Dry run complete: {len(captured)} file(s) would be captured")
        return {**result, "status": "dry-run", "summary": f"{len(captured)} file(s) would be captured"}

    with tempfile.TemporaryDirectory() as tmp:
        staging = Path(tmp)
        for index, rel in enumerate(captured, start=1):
            destination = staging / rel
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(home / rel, destination)
            if progress is not None:
                progress(30 + int(index * 60 / len(captured)), f"Captured file: {rel}")

        (staging / "status.txt").write_text(
            "Captured emulator config status\n"
            "==============================\n"
            f"Timestamp: {stamp}\n"
            f"Archive: {archive}\n"
            f"Captured: {len(captured)}\n"
            f"Missing: {len(missing)}\n\n"
            "Captured files:\n" + ("\n".join(captured) + "\n") +
            "\nMissing files:\n" + (("\n".join(missing) + "\n") if missing else "(none)\n"),
            encoding="utf-8",
        )
        # Written beside the final name and renamed, so a list never shows a
        # half-written backup.
        partial = archive.with_name("." + archive.name + ".partial")
        with tarfile.open(partial, "w:gz") as tar:
            tar.add(staging, arcname=".")
        partial.rename(archive)

    if progress is not None:
        progress(100, f"Archive created: {display_path(archive)}")
    return {**result, "status": "ok", "summary": f"{len(captured)} file(s) captured, {len(missing)} missing"}


def get_emulator_config_backups(backup_dir: str | None = None) -> list[dict[str, Any]]:
    archives = sorted((path for folder in _backup_dirs(backup_dir) for path in folder.glob(BACKUP_GLOB)
                       if path.is_file() and not path.is_symlink()),
                      key=lambda path: path.name, reverse=True)
    entries = []
    for archive in archives:
        info = archive.stat()
        entries.append({
            "name": archive.name,
            "path": str(archive),
            "modifiedAt": datetime.fromtimestamp(info.st_mtime).isoformat(),
            "size": info.st_size,
        })
    return entries


def _config_backup(archive_path: str, backup_dir: str | None) -> Path:
    archive = Path(archive_path)
    allowed = {folder.resolve() for folder in _backup_dirs(backup_dir)}
    if archive.parent.resolve() not in allowed or not archive.match(BACKUP_GLOB) or archive.is_symlink():
        raise ValueError(f"Not an emulator config backup: {archive_path}")
    if not archive.is_file():
        raise FileNotFoundError(f"Backup archive not found: {archive_path}")
    return archive


def delete_emulator_config_backup(*, archive_path: str, backup_dir: str | None = None) -> dict[str, Any]:
    archive = _config_backup(archive_path, backup_dir)
    archive.unlink()
    return {"status": "ok", "summary": f"Deleted {archive.name}"}


def restore_emulator_configs(*, archive_path: str, backup_dir: str | None = None, dry_run: bool = False,
                             progress: ProgressCallback | None = None) -> dict[str, Any]:
    home = user_home()
    archive = _config_backup(archive_path, backup_dir)

    report = SetupReport("restore_emulator_configs", progress=progress)
    report.add(f"Restoring archive: {archive.name}", percent=10)
    if dry_run:
        report.add("Mode: dry-run")
        report.add("Done", percent=100)
        report.update(summary=f"Dry run: would restore {archive.name}")
        return report.as_dict()

    with tarfile.open(archive, "r:gz") as tar:
        members = [member for member in tar.getmembers() if member.name not in (".", "./status.txt", "status.txt")]
        # All checked before anything is written, so a bad member cannot leave a
        # half-restored home: that includes a path through a link out of it.
        real_home = home.resolve()
        # Configs beside an emulator's data are in the Emulation home, maybe on a card.
        emulation = home / "Emulation"
        roots = [real_home, *([emulation.resolve()] if emulation.is_dir() else [])]
        places = []
        for member in members:
            parts = Path(member.name).parts
            if Path(member.name).is_absolute() or ".." in parts or not (member.isfile() or member.isdir()):
                raise ValueError(f"Unsafe archive member: {member.name}")
            destination = (home / member.name).resolve()
            root = next((root for root in roots if root in (destination, *destination.parents)), None)
            if root is None:
                raise ValueError(f"{member.name} links outside your home folder. Nothing was restored.")
            places.append((member, root, destination.relative_to(root).as_posix()))
        for index, (member, root, relative) in enumerate(places, start=1):
            tar.extract(member.replace(name=relative, deep=False), root, filter="data")
            if progress is not None:
                progress(10 + int(index * 85 / max(1, len(members))), f"Restored: {member.name}")

    report.add("Restored archive", percent=100)
    report.update(summary=f"Restored {archive.name}", archive=display_path(archive))
    return report.as_dict()


def create_backup_folder(parent: str, name: str) -> str:
    """Runs as the user, so the folder is the user's and only where they could make one."""
    name = name.strip() if isinstance(name, str) else ""
    if not name or name in (".", "..") or "/" in name or "\0" in name:
        raise ValueError(f"Not a folder name: {name!r}")
    base = Path(parent) if isinstance(parent, str) else Path()
    if not base.is_absolute() or not base.is_dir():
        raise ValueError(f"Not a folder: {parent}")
    folder = base / name
    if folder.exists() or folder.is_symlink():
        raise ValueError(f"Already exists: {folder}")
    folder.mkdir()
    return str(folder)
