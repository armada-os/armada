"""Backups of the emulators' saves: an archive per emulator,
saves_<name>_<stamp>.tar.gz, with its manifest as the first member. Older
backups are a folder, saves_<stamp>, with an archive per emulator and a
manifest beside them; they stay listed and restorable. What counts as a save
is a saves entry, or what a data entry's saves globs name; save states only
when asked. Archive paths are relative to the layout entry they came from, so
a backup restores wherever the data is now: the Emulation home, the
emulator's own folders, or another device. Runs in the user worker."""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import tarfile
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any, Iterable
from urllib.parse import quote, unquote

from . import configs, defs, fileops, layout
from .report import ProgressCallback, display_path, timestamp

PREFIX = "saves_"
SUFFIX = ".tar.gz"
MANIFEST = "manifest.json"
VERSION = 2
# The archive folder for the entry that is the emulator's whole folder.
WHOLE = "@"
# Read from the front of an archive, so listing never decompresses the saves.
MANIFEST_LIMIT = 64 * 1024
# Syncthing's own files in a shared folder: old versions, its marker and ignores.
SYNCTHING = {".stversions", ".stfolder", ".stignore"}


def _key(item: dict[str, Any]) -> str:
    return WHOLE if item["path"] == "." else item["path"]


def _items(emulator: dict[str, Any]) -> list[tuple[dict[str, Any], layout.Entry]]:
    return list(zip((emulator.get("home") or {}).get("folders") or [], layout.entries(emulator)))


def _location(entry: layout.Entry, own: bool) -> Path:
    """Where the emulator keeps this entry's data now: own is for an emulator
    whose config does not point at the Emulation home. An entry still waiting
    for its data to move is in the own folder either way, or where the user
    linked that to."""
    if entry.own is None:
        return entry.target
    if own or layout.waits(entry):
        return layout.source(entry) or entry.own
    return entry.target


def _regular(path: Path) -> bool:
    return path.is_file() and not path.is_symlink()


def _matches(base: Path, pattern: str) -> Iterable[Path]:
    """Files a sync pattern names under base: a folder it names counts whole."""
    if not pattern:
        found: Iterable[Path] = [base]
    elif base.is_dir() and not base.is_symlink():
        found = base.glob(pattern)
    else:
        found = []
    for path in found:
        if _regular(path):
            yield path
        elif path.is_dir() and not path.is_symlink():
            yield from layout._files(path, ())


def _patterns(item: dict[str, Any], states: bool) -> list[str]:
    """Paths under one layout entry that hold saves, relative to it, "" for all
    of it: its saves globs where it has them."""
    if item["path"] == ".":
        return [*(item.get("saves") or []), *((item.get("states") or []) if states else [])]
    if item["holds"] == "states":
        return [""] if states else []
    if item.get("saves"):
        return list(item["saves"])
    if item["holds"] == "saves":
        return list(item["sync"]) if isinstance(item.get("sync"), list) else [""]
    return []


def collect(emulator: dict[str, Any], own: bool, states: bool) -> list[tuple[str, Path]]:
    """(archive name, file) for each save the emulator has."""
    found: dict[str, Path] = {}
    for item, entry in _items(emulator):
        base = _location(entry, own)
        folder = quote(_key(item), safe="")
        for pattern in _patterns(item, states):
            for path in _matches(base, pattern):
                relative = "" if path == base else path.relative_to(base).as_posix()
                if SYNCTHING.intersection(relative.split("/")):
                    continue
                found.setdefault(f"{folder}/{relative}" if relative else folder, path)
    return sorted(found.items())


def folders(emulator: dict[str, Any], own: bool) -> list[Path]:
    """Where collect looks for the emulator's saves, a folder each."""
    return list(dict.fromkeys(_location(entry, own) for item, entry in _items(emulator) if _patterns(item, False)))


def _chosen(emulators: list[str]) -> list[dict[str, Any]]:
    return [emulator for emulator in defs.emulators() if not emulators or emulator["id"] in emulators]


def sizes(emulators: list[str], own: list[str]) -> dict[str, dict[str, int]]:
    """Per emulator: how many saves it has, and their size."""
    found = {}
    for emulator in _chosen(emulators):
        files = collect(emulator, emulator["id"] in own, False)
        found[emulator["id"]] = {
            "saves": len(files),
            "savesBytes": sum(path.stat().st_size for _, path in files),
        }
    return found


def _file_name(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "-", name).strip("-")


def _archive_path(parent: Path, emulator: dict[str, Any], stamp: str) -> Path:
    base = f"{PREFIX}{_file_name(emulator.get('name') or '') or emulator['id']}_{stamp}"
    # A restore backs up first, often within the same second as the backup it restores.
    for number in range(1, 100):
        path = parent / f"{base}{'' if number == 1 else f'_{number}'}{SUFFIX}"
        if not path.exists() and not path.is_symlink():
            return path
    raise RuntimeError(f"Too many backups named {base}")


def backup(*, emulators: list[str], own: list[str], states: bool = False, backup_dir: str | None = None,
           progress: ProgressCallback | None = None) -> dict[str, Any]:
    """Every emulator with saves when none are named."""
    parent = configs.backup_folder(backup_dir)
    if progress:
        progress(0, "Finding saves")
    plan = [(emulator, files) for emulator in _chosen(emulators)
            if (files := collect(emulator, emulator["id"] in own, states))]
    if not plan:
        return {"status": "empty", "summary": "No saves found", "emulators": []}
    total = sum(path.stat().st_size for _, files in plan for _, path in files)
    if total > shutil.disk_usage(parent).free:
        raise RuntimeError(f"Not enough space in {display_path(parent)}")
    stamp = timestamp()
    created = datetime.now().isoformat(timespec="seconds")
    count = done = 0
    listed = []
    written: list[Path] = []
    try:
        for emulator, files in plan:
            name = emulator.get("name") or emulator["id"]
            entry = {"id": emulator["id"], "name": name, "files": len(files),
                     "bytes": sum(path.stat().st_size for _, path in files)}
            manifest = json.dumps({"version": VERSION, "created": created, "states": states, "emulators": [entry]},
                                  indent=2).encode("utf-8") + b"\n"
            final = _archive_path(parent, emulator, stamp)
            # Written beside the final name and renamed, so a list never shows a half-written backup.
            partial = final.with_name(f".{final.name}.partial")
            try:
                with tarfile.open(partial, "w:gz") as tar:
                    info = tarfile.TarInfo(MANIFEST)
                    info.size = len(manifest)
                    info.mtime = int(datetime.now().timestamp())
                    tar.addfile(info, io.BytesIO(manifest))
                    for arcname, path in files:
                        tar.add(str(path), arcname=arcname, recursive=False)
                        done += path.stat().st_size
                        if progress:
                            progress(int(done * 100 / max(total, 1)), f"Backing up {name}")
                partial.rename(final)
            finally:
                partial.unlink(missing_ok=True)
            written.append(final)
            count += len(files)
            listed.append(entry)
    except BaseException:
        for path in written:
            path.unlink(missing_ok=True)
        raise
    if progress:
        progress(100, f"Backup created in {display_path(parent)}")
    return {"status": "ok", "path": display_path(parent), "paths": [display_path(path) for path in written],
            "emulators": [entry["name"] for entry in listed], "files": count, "bytes": total,
            "summary": f"{count} file(s) from {len(listed)} emulator(s)"}


def _checked(manifest: Any) -> dict[str, Any] | None:
    return manifest if isinstance(manifest, dict) and isinstance(manifest.get("emulators"), list) else None


def _folder_manifest(folder: Path) -> dict[str, Any] | None:
    try:
        return _checked(json.loads((folder / MANIFEST).read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return None


def _archive_manifest(archive: Path) -> dict[str, Any] | None:
    try:
        with tarfile.open(archive, "r:gz") as tar:
            member = tar.next()
            if member is None or member.name != MANIFEST or not member.isfile() or member.size > MANIFEST_LIMIT:
                return None
            source = tar.extractfile(member)
            if source is None:
                return None
            with source:
                return _checked(json.loads(source.read()))
    except (OSError, tarfile.TarError, ValueError, EOFError):
        return None


def _manifest(path: Path) -> dict[str, Any] | None:
    """A backup's manifest: path is a folder backup or an archive one."""
    if path.is_symlink() or not path.name.startswith(PREFIX):
        return None
    if path.is_dir():
        return _folder_manifest(path)
    if path.is_file() and path.name.endswith(SUFFIX):
        return _archive_manifest(path)
    return None


def backups(backup_dir: str | None = None) -> list[dict[str, Any]]:
    found = []
    for parent in configs._backup_dirs(backup_dir):
        for path in parent.glob(f"{PREFIX}*"):
            manifest = _manifest(path)
            if not manifest:
                continue
            emulators = [entry for entry in manifest["emulators"] if isinstance(entry, dict) and isinstance(entry.get("id"), str)]
            found.append({"name": path.name, "path": str(path), "created": manifest.get("created") or "",
                          "states": bool(manifest.get("states")), "emulators": emulators,
                          "bytes": sum(int(entry.get("bytes") or 0) for entry in emulators)})
    return sorted(found, key=lambda entry: (entry["created"], entry["name"]), reverse=True)


def _backup(path: str, backup_dir: str | None) -> tuple[Path, dict[str, Any]]:
    backup_path = Path(path)
    allowed = {parent.resolve() for parent in configs._backup_dirs(backup_dir)}
    if backup_path.parent.resolve() not in allowed or not backup_path.name.startswith(PREFIX) or backup_path.is_symlink():
        raise ValueError(f"Not a save backup: {path}")
    manifest = _manifest(backup_path)
    if manifest is None:
        raise FileNotFoundError(f"Save backup not found: {path}")
    return backup_path, manifest


def delete(*, backup_path: str, backup_dir: str | None = None) -> dict[str, Any]:
    path, _ = _backup(backup_path, backup_dir)
    if path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink()
    return {"status": "ok", "summary": f"Deleted {path.name}"}


def _members(tar: tarfile.TarFile, items: dict[str, tuple[dict[str, Any], layout.Entry]]) -> list[tuple[tarfile.TarInfo, str, str]]:
    """(member, entry key, path under the entry), all checked before anything is written."""
    found = []
    for index, member in enumerate(tar.getmembers()):
        if member.isdir() or index == 0 and member.name == MANIFEST:
            continue
        parts = PurePosixPath(member.name).parts
        if not member.isfile() or not parts or member.name.startswith("/") or ".." in parts:
            raise ValueError(f"Unsafe path in save backup: {member.name}")
        key = unquote(parts[0])
        if key not in items:
            raise ValueError(f"Save backup has a folder this emulator does not: {key}")
        found.append((member, key, "/".join(parts[1:])))
    return found


def restore(*, backup_path: str, emulators: list[str], own: list[str], replace: bool = False,
            backup_dir: str | None = None, progress: ProgressCallback | None = None) -> dict[str, Any]:
    """Saves the backup has overwrite the current ones; with replace, the
    current ones it lacks go too. The current saves are backed up first."""
    path, manifest = _backup(backup_path, backup_dir)
    states = bool(manifest.get("states"))
    listed = {entry.get("id") for entry in manifest.get("emulators") or [] if isinstance(entry, dict)}
    chosen = [emulator for emulator in defs.emulators() if emulator["id"] in emulators and emulator["id"] in listed]
    if not chosen:
        raise ValueError("Nothing to restore: the backup has none of these emulators")
    plans = []
    for emulator in chosen:
        archive = path / f"{emulator['id']}{SUFFIX}" if path.is_dir() else path
        if not _regular(archive):
            raise FileNotFoundError(f"Save backup is missing {archive.name}")
        items = {_key(item): (item, entry) for item, entry in _items(emulator)}
        with tarfile.open(archive, "r:gz") as tar:
            plans.append((emulator, archive, items, _members(tar, items)))
    if progress:
        progress(5, "Backing up the current saves")
    safety = backup(emulators=[emulator["id"] for emulator in chosen], own=own, states=states, backup_dir=backup_dir)
    restored = 0
    for index, (emulator, archive, items, members) in enumerate(plans):
        on_own = emulator["id"] in own
        # Worked out before anything changes: _location follows where the data is.
        bases = {key: _location(entry, on_own) for key, (_, entry) in items.items()}
        current = [found for _, found in collect(emulator, on_own, states)] if replace else []
        written = []
        with tarfile.open(archive, "r:gz") as tar:
            for member, key, relative in members:
                base = bases[key]
                target = base / relative if relative else base
                target.parent.mkdir(parents=True, exist_ok=True)
                source = tar.extractfile(member)
                if source is None:
                    continue
                scratch = target.with_name(f".{target.name}.restoring")
                try:
                    with source, open(scratch, "wb") as out:
                        shutil.copyfileobj(source, out)
                    os.utime(scratch, (member.mtime, member.mtime))
                    scratch.replace(target)
                finally:
                    scratch.unlink(missing_ok=True)
                written.append(target)
                restored += 1
        fileops.sync(written)
        # A card's file system may not tell names apart by case.
        names = {str(target).casefold() for target in written}
        for found in current:
            if str(found).casefold() not in names:
                found.unlink(missing_ok=True)
        if progress:
            progress(10 + int((index + 1) * 90 / len(plans)), f"Restored {emulator.get('name') or emulator['id']}")
    names = [emulator.get("name") or emulator["id"] for emulator in chosen]
    return {"status": "ok", "emulators": names, "files": restored, "before": safety.get("paths") or [],
            "summary": f"{restored} file(s) restored"}
