"""The Emulation home's data folder: ~/Emulation/data/<folder>, one per emulator,
laid out like the emulator's own data folder (layers/layout.json in its folder). The
home layer's settings, or links from the own folder, point the emulator there.

An entry whose own folder still holds data that is not in the Emulation home
waits for the migration: pointing the emulator away would hide that data."""

from __future__ import annotations

import filecmp
import os
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable

from armada_apps.paths import user_home

from . import defs, memcards

DATA = "data"
# Not in the catalog, so without a def; its own folder links in like any other.
PICO8 = {"id": "pico-8", "name": "PICO-8", "paths": {"native": {"primary": True, "data": ".lexaloffle/pico-8"}},
         "home": {"folders": [{"path": ".", "by": "link", "holds": "data", "saves": ["cdata/**/*"], "sync": ["carts", "cdata"]}]}}


def emulation() -> Path:
    return user_home() / "Emulation"


def folder(emulator: dict[str, Any]) -> str:
    return (emulator.get("home") or {}).get("folder") or emulator["id"]


def roms(emulator: dict[str, Any]) -> list[str]:
    """Its ROM folders; RetroArch's come from its cores."""
    found = set((emulator.get("home") or {}).get("roms") or [])
    for core in emulator.get("cores") or []:
        found.update(core.get("roms") or [])
    return sorted(found)


@dataclass(frozen=True)
class Entry:
    path: str
    by: str
    holds: str
    own: Path | None
    target: Path
    file: bool
    files: tuple[str, ...]

    @property
    def relative(self) -> str:
        """Under the Emulation home."""
        return self.target.relative_to(emulation()).as_posix()


def entries(emulator: dict[str, Any]) -> list[Entry]:
    root = defs.emulator_variant(emulator)[1].get("data")
    base = emulation() / DATA / folder(emulator)
    found = []
    for item in (emulator.get("home") or {}).get("folders") or []:
        source = item.get("from", item["path"])
        own = defs.user_path(root) / source if root and source is not None else None
        target = base if item["path"] == "." else base / item["path"]
        # The whole own folder holds more than its data: only what its globs name counts.
        globs = item.get("files") or []
        if item["path"] == "." and not globs:
            globs = [*(item.get("saves") or []), *(item.get("states") or [])]
        found.append(Entry(item["path"], item["by"], item["holds"], own, target, item.get("file") is True, tuple(globs)))
    return found


def _regular(path: Path) -> bool:
    return path.is_file() and not path.is_symlink()


def _files(path: Path, globs: Iterable[str]) -> Iterable[Path]:
    """A new memory card's empty superblock is not data."""
    if path.is_symlink() or not path.is_dir():
        return ()
    return (found for pattern in (tuple(globs) or ("**/*",)) for found in path.glob(pattern)
            if _regular(found) and not (found.name == memcards.SUPERBLOCK and found.stat().st_size == 0))


def has_data(path: Path | None, entry: Entry) -> bool:
    if path is None:
        return False
    if entry.file:
        return _regular(path)
    return any(True for _ in _files(path, entry.files))


def waiting(emulator: dict[str, Any], kept: bool = False) -> set[str]:
    """Entries the home layer leaves alone, under the Emulation home: all of
    them for an emulator the user kept on its own folders, otherwise those
    whose data is still only in the own folder."""
    if kept:
        return {f"{DATA}/{folder(emulator)}"}
    return {entry.relative for entry in entries(emulator)
            if entry.own is not None and has_data(entry.own, entry) and not has_data(entry.target, entry)}


def prepare(emulator: dict[str, Any], skip: set[str]) -> None:
    """Some emulators ignore a configured folder that does not exist yet."""
    for entry in entries(emulator):
        if entry.relative not in skip:
            (entry.target.parent if entry.file else entry.target).mkdir(parents=True, exist_ok=True)


def _clashes(own: Path, target: Path) -> list[str]:
    """Files in both that differ, or a file where the other has a folder."""
    found = []
    for path in sorted(own.rglob("*")):
        there = target / path.relative_to(own)
        if path.is_symlink() or not (there.exists() or there.is_symlink()):
            continue
        if path.is_dir() != there.is_dir() or (_regular(path) and not (_regular(there) and filecmp.cmp(path, there, shallow=False))):
            found.append(path.relative_to(own).as_posix())
    return found


def _merge(own: Path, target: Path) -> None:
    """Moves what target lacks, drops what it has the same of, then own."""
    for path in sorted(own.iterdir()):
        there = target / path.name
        if path.is_dir() and not path.is_symlink() and there.is_dir():
            _merge(path, there)
        elif there.exists() or there.is_symlink():
            path.unlink()
        else:
            shutil.move(str(path), str(there))
    own.rmdir()


def link(emulator: dict[str, Any], skip: set[str]) -> tuple[int, list[str]]:
    """Own folders into the Emulation home, for entries no setting can move.
    What the own folder holds that is not data (a config) moves along. Returns
    the links made and what had to be left alone."""
    made, left = 0, []
    for entry in entries(emulator):
        own = entry.own
        if entry.by != "link" or own is None or entry.relative in skip:
            continue
        if own.is_symlink():
            if os.readlink(own) != str(entry.target):
                left.append(f"{own} links elsewhere")
            continue
        if own.is_dir():
            clash = _clashes(own, entry.target)
            if clash:
                left.append(f"{own}: also in {entry.target}: {', '.join(clash[:5])}")
                continue
            _merge(own, entry.target)
        elif own.exists():
            left.append(f"{own} is not a folder")
            continue
        own.parent.mkdir(parents=True, exist_ok=True)
        os.symlink(str(entry.target), str(own))
        made += 1
    return made, left


def linked(emulator: dict[str, Any]) -> list[Entry]:
    return [entry for entry in entries(emulator)
            if entry.by == "link" and entry.own is not None and entry.own.is_symlink() and os.readlink(entry.own) == str(entry.target)]


def unlink(emulator: dict[str, Any]) -> list[str]:
    """Back to the own folders: the data stays in the Emulation home, and what
    is not data (a config beside it) moves back. Returns where the data is."""
    found = []
    for entry in linked(emulator):
        entry.own.unlink()
        entry.own.mkdir()
        if entry.files:
            data = set(_files(entry.target, entry.files))
            for path in sorted(entry.target.rglob("*")):
                if _regular(path) and path not in data:
                    back = entry.own / path.relative_to(entry.target)
                    back.parent.mkdir(parents=True, exist_ok=True)
                    shutil.move(str(path), str(back))
        found.append(str(entry.target))
    return found


def rom_folders(emulators: Iterable[dict[str, Any]]) -> int:
    """Those of these emulators' systems; ones already there are left alone."""
    made = 0
    for name in sorted({name for emulator in emulators for name in roms(emulator)}):
        path = emulation() / "roms" / name
        if not path.is_dir():
            path.mkdir(parents=True, exist_ok=True)
            made += 1
    return made
